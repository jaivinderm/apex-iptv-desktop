import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import React, { useEffect, useRef, useState } from 'react';
import type { BufferProfile, MpvVideoSettings } from '../../core/types';

interface VideoSurfaceProps {
  src: string;
  transcodeUrl?: string;
  rawUrl: string;
  isLive: boolean;
  muted?: boolean;
  volume?: number;
  forceCompat?: boolean;
  bufferProfile?: BufferProfile;
  aspect?: MpvVideoSettings['aspect'];
  videoTuning?: MpvVideoSettings;
  startPositionSec?: number;
  onProgress?: (positionSec: number, durationSec: number) => void;
  onStatusChange?: (status: { mode: 'direct' | 'compat'; note: string; buffering: boolean }) => void;
  onStallRetry?: () => void;
  onFatalError?: (reason: string) => void;
  videoRefExternal?: React.RefObject<HTMLVideoElement | null>;
}

export const VideoSurface: React.FC<VideoSurfaceProps> = ({
  src,
  transcodeUrl,
  rawUrl,
  isLive,
  muted = false,
  volume = 1,
  forceCompat = false,
  bufferProfile = 'instant',
  aspect = 'auto',
  videoTuning,
  startPositionSec = 0,
  onProgress,
  onStatusChange,
  onStallRetry,
  onFatalError,
  videoRefExternal
}) => {
  const internalRef = useRef<HTMLVideoElement | null>(null);
  const videoRef = videoRefExternal || internalRef;
  const [compatFallback, setCompatFallback] = useState(false);
  const [errorBanner, setErrorBanner] = useState('');

  useEffect(() => {
    setCompatFallback(false);
    setErrorBanner('');
  }, [src, rawUrl, forceCompat]);

  const useCompat = (forceCompat || compatFallback) && Boolean(transcodeUrl);
  const activeUrl = useCompat ? transcodeUrl! : src;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeUrl) return;

    let hls: Hls | null = null;
    let mpegtsPlayer: mpegts.Player | null = null;
    let disposed = false;
    let stallTimer: number | null = null;

    const clearStallTimer = () => {
      if (stallTimer !== null) {
        window.clearTimeout(stallTimer);
        stallTimer = null;
      }
    };

    const armStallTimer = () => {
      clearStallTimer();
      if (!isLive || !onStallRetry) return;
      stallTimer = window.setTimeout(() => {
        if (!disposed && video.paused === false) {
          onStatusChange?.({
            mode: useCompat ? 'compat' : 'direct',
            note: 'Reconnecting stalled stream...',
            buffering: true
          });
          onStallRetry();
        }
      }, 6500);
    };

    setErrorBanner('');
    onStatusChange?.({
      mode: useCompat ? 'compat' : 'direct',
      note: useCompat ? 'FFmpeg Compat Stream' : 'Direct Stream',
      buffering: true
    });

    const triggerCompatOrFail = (msg: string) => {
      if (disposed) return;
      if (!useCompat && transcodeUrl) {
        onStatusChange?.({
          mode: 'compat',
          note: 'Switching to FFmpeg Compatibility Engine...',
          buffering: true
        });
        setCompatFallback(true);
        return;
      }
      setErrorBanner(msg);
      onStatusChange?.({ mode: useCompat ? 'compat' : 'direct', note: msg, buffering: false });
      onFatalError?.(msg);
    };

    const lowerRaw = rawUrl.toLowerCase();
    const isHls = !useCompat && /\.m3u8(\?|$)/i.test(lowerRaw);
    const isTs =
      !useCompat &&
      (/\.ts(\?|$)/i.test(lowerRaw) ||
        (isLive && !isHls && !/\.(mp4|mkv|webm|avi|mov)(\?|$)/i.test(lowerRaw)));

    const markPlaying = () => {
      if (disposed) return;
      clearStallTimer();
      onStatusChange?.({
        mode: useCompat ? 'compat' : 'direct',
        note: useCompat ? 'Playing (FFmpeg Compat)' : 'Playing',
        buffering: false
      });
    };

    video.onplaying = markPlaying;
    video.onwaiting = () => {
      if (!disposed) {
        armStallTimer();
        onStatusChange?.({
          mode: useCompat ? 'compat' : 'direct',
          note: 'Buffering...',
          buffering: true
        });
      }
    };

    const maxBufferLength = bufferProfile === 'anti_buffer' ? 45 : bufferProfile === 'balanced' ? 20 : 8;
    const liveSyncCount = bufferProfile === 'anti_buffer' ? 4 : bufferProfile === 'balanced' ? 2 : 1;
    const stashKb = bufferProfile === 'anti_buffer' ? 512 : bufferProfile === 'balanced' ? 256 : 128;

    if (isHls && Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: isLive && bufferProfile === 'instant',
        maxBufferLength,
        liveSyncDurationCount: liveSyncCount,
        backBufferLength: 30,
        manifestLoadingMaxRetry: 4,
        levelLoadingMaxRetry: 4
      });
      hls.loadSource(activeUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (!isLive && startPositionSec > 3) video.currentTime = startPositionSec;
        void video.play().catch(() => undefined);
      });
      hls.on(Hls.Events.ERROR, (_ev, data) => {
        if (data.fatal) {
          triggerCompatOrFail(`HLS error (${data.details})`);
        }
      });
    } else if (isTs && mpegts.isSupported()) {
      mpegtsPlayer = mpegts.createPlayer(
        { type: 'mpegts', isLive, url: activeUrl },
        { enableWorker: true, enableStashBuffer: true, stashInitialSize: stashKb }
      );
      mpegtsPlayer.attachMediaElement(video);
      mpegtsPlayer.load();
      void Promise.resolve(mpegtsPlayer.play()).catch(() => undefined);
      mpegtsPlayer.on(mpegts.Events.ERROR, (errType: string, detail: string) => {
        triggerCompatOrFail(`MPEG-TS error (${errType}: ${detail})`);
      });
    } else {
      video.src = activeUrl;
      video.onloadedmetadata = () => {
        if (!isLive && !useCompat && startPositionSec > 3) video.currentTime = startPositionSec;
        void video.play().catch(() => undefined);
      };
      video.onerror = () => {
        triggerCompatOrFail('Stream codec/container error — try External MPV');
      };
      void video.play().catch(() => undefined);
    }

    return () => {
      disposed = true;
      clearStallTimer();
      video.onplaying = null;
      video.onwaiting = null;
      video.onloadedmetadata = null;
      video.onerror = null;
      hls?.destroy();
      try {
        mpegtsPlayer?.pause();
        mpegtsPlayer?.unload();
        mpegtsPlayer?.detachMediaElement();
        mpegtsPlayer?.destroy();
      } catch {
        // ignore cleanup race
      }
    };
  }, [activeUrl, rawUrl, isLive, useCompat, bufferProfile]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = muted;
    video.volume = volume;
  }, [muted, volume]);

  const objectFit: React.CSSProperties['objectFit'] =
    aspect === '16:9' || aspect === '4:3' || aspect === '21:9' ? 'fill' : 'contain';

  const filterCss = videoTuning
    ? `brightness(${1 + videoTuning.brightness / 100}) contrast(${1 + videoTuning.contrast / 100}) saturate(${1 + videoTuning.saturation / 100})`
    : undefined;

  return (
    <div className="video-surface-wrap">
      <video
        ref={videoRef}
        className="video-el"
        playsInline
        controls={false}
        style={{ objectFit, filter: filterCss }}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          if (onProgress && Number.isFinite(v.currentTime)) {
            onProgress(v.currentTime, Number.isFinite(v.duration) ? v.duration : 0);
          }
        }}
      />
      {errorBanner && <div className="video-error-pill">{errorBanner}</div>}
    </div>
  );
};
