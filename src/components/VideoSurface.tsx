import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import React, { useEffect, useRef, useState } from 'react';
import {
  buildHlsConfig,
  isDirectNonHttpStreamUrl,
  isHlsStreamUrl,
  LIVE_STALL_TIMEOUT_MS,
  nextHlsFatalRecoveryAction,
  RECOVERY_RESET_HEALTHY_MS,
  shouldTriggerStallReconnect
} from '../../core/playbackUtils';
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

  // Keep latest callbacks & resume position across re-renders without tearing down playback.
  const onProgressRef = useRef(onProgress);
  const onStatusChangeRef = useRef(onStatusChange);
  const onStallRetryRef = useRef(onStallRetry);
  const onFatalErrorRef = useRef(onFatalError);
  const resumePositionRef = useRef(startPositionSec);

  onProgressRef.current = onProgress;
  onStatusChangeRef.current = onStatusChange;
  onStallRetryRef.current = onStallRetry;
  onFatalErrorRef.current = onFatalError;

  useEffect(() => {
    resumePositionRef.current = startPositionSec;
  }, [src, rawUrl, startPositionSec]);

  useEffect(() => {
    setCompatFallback(false);
    setErrorBanner('');
  }, [src, rawUrl, forceCompat]);

  const directNonHttp = isDirectNonHttpStreamUrl(rawUrl);
  const useCompat = (forceCompat || compatFallback || directNonHttp) && Boolean(transcodeUrl);
  const activeUrl = useCompat ? transcodeUrl! : src;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeUrl) return;

    let hls: Hls | null = null;
    let mpegtsPlayer: mpegts.Player | null = null;
    let disposed = false;
    let stallTimer: number | null = null;
    let lastObservedTime = -1;
    let lastProgressAt = Date.now();
    let healthySinceAt = 0;
    let hlsNetworkRecoveries = 0;
    let hlsMediaRecoveries = 0;
    let hlsStallLoads = 0;
    const probeController = new AbortController();

    const clearStallTimer = () => {
      if (stallTimer !== null) {
        window.clearTimeout(stallTimer);
        stallTimer = null;
      }
    };

    const recordHealthyProgress = () => {
      const now = Date.now();
      lastProgressAt = now;
      if (healthySinceAt === 0) {
        healthySinceAt = now;
      } else if (now - healthySinceAt >= RECOVERY_RESET_HEALTHY_MS) {
        hlsNetworkRecoveries = 0;
        hlsMediaRecoveries = 0;
        hlsStallLoads = 0;
      }
    };

    const armStallTimer = () => {
      clearStallTimer();
      if (!isLive || !onStallRetryRef.current || video.paused) return;
      stallTimer = window.setTimeout(() => {
        stallTimer = null;
        if (disposed) return;
        const msSinceLastProgress = Date.now() - lastProgressAt;
        if (
          !shouldTriggerStallReconnect({
            isLive,
            paused: video.paused,
            ended: video.ended,
            readyState: video.readyState,
            msSinceLastProgress,
            stallTimeoutMs: LIVE_STALL_TIMEOUT_MS
          })
        ) {
          return;
        }
        if (hls && hlsStallLoads < 1) {
          hlsStallLoads += 1;
          onStatusChangeRef.current?.({
            mode: useCompat ? 'compat' : 'direct',
            note: 'Resyncing HLS buffer...',
            buffering: true
          });
          hls.startLoad();
          armStallTimer();
          return;
        }
        onStatusChangeRef.current?.({
          mode: useCompat ? 'compat' : 'direct',
          note: 'Reconnecting stalled stream...',
          buffering: true
        });
        onStallRetryRef.current?.();
      }, LIVE_STALL_TIMEOUT_MS);
    };

    setErrorBanner('');
    onStatusChangeRef.current?.({
      mode: useCompat ? 'compat' : 'direct',
      note: useCompat ? 'FFmpeg Compat Stream' : 'Direct Stream',
      buffering: true
    });

    const triggerCompatOrFail = (msg: string) => {
      if (disposed) return;
      clearStallTimer();
      if (!useCompat && transcodeUrl && transcodeUrl !== activeUrl) {
        onStatusChangeRef.current?.({
          mode: 'compat',
          note: 'Switching to FFmpeg Compatibility Engine...',
          buffering: true
        });
        setCompatFallback(true);
        return;
      }
      setErrorBanner(msg);
      onStatusChangeRef.current?.({ mode: useCompat ? 'compat' : 'direct', note: msg, buffering: false });
      onFatalErrorRef.current?.(msg);
    };

    const markPlaying = () => {
      if (disposed) return;
      clearStallTimer();
      recordHealthyProgress();
      onStatusChangeRef.current?.({
        mode: useCompat ? 'compat' : 'direct',
        note: useCompat ? 'Playing (FFmpeg Compat)' : 'Playing',
        buffering: false
      });
    };

    const handleTimeUpdate = () => {
      if (disposed) return;
      if (Number.isFinite(video.currentTime)) {
        if (!isLive && video.currentTime > 3) {
          resumePositionRef.current = video.currentTime;
        }
        if (video.currentTime !== lastObservedTime) {
          lastObservedTime = video.currentTime;
          clearStallTimer();
          recordHealthyProgress();
        }
        onProgressRef.current?.(video.currentTime, Number.isFinite(video.duration) ? video.duration : 0);
      }
    };

    video.onplaying = markPlaying;
    video.oncanplay = markPlaying;
    video.onpause = clearStallTimer;
    video.onended = clearStallTimer;
    video.ontimeupdate = handleTimeUpdate;
    video.onwaiting = () => {
      if (!disposed && !video.paused) {
        healthySinceAt = 0;
        armStallTimer();
        onStatusChangeRef.current?.({
          mode: useCompat ? 'compat' : 'direct',
          note: 'Buffering...',
          buffering: true
        });
      }
    };

    const stashKb = bufferProfile === 'anti_buffer' ? 512 : bufferProfile === 'balanced' ? 256 : 128;

    const startPlayback = (detectedKind: 'hls' | 'ts' | 'mp4' | 'unknown') => {
      if (disposed) return;
      const lowerRaw = rawUrl.toLowerCase();
      const hasKnownContainerExt = /\.(m3u8|ts|mp4|mkv|webm|avi|mov)(\?|$)/i.test(lowerRaw);
      const isHls = !useCompat && (isHlsStreamUrl(lowerRaw) || detectedKind === 'hls');
      const isTs =
        !useCompat &&
        !isHls &&
        (detectedKind === 'ts' ||
          /\.ts(\?|$)/i.test(lowerRaw) ||
          (isLive && !hasKnownContainerExt));

      if (isHls && Hls.isSupported()) {
        hls = new Hls(buildHlsConfig(isLive, bufferProfile));
        hls.loadSource(activeUrl);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!isLive && resumePositionRef.current > 3) {
            video.currentTime = resumePositionRef.current;
          }
          void video.play().catch(() => undefined);
        });
        hls.on(Hls.Events.ERROR, (_ev, data) => {
          if (!data.fatal || disposed) return;
          const action = nextHlsFatalRecoveryAction(data.type, hlsNetworkRecoveries, hlsMediaRecoveries);
          if (action === 'startLoad') {
            hlsNetworkRecoveries += 1;
            healthySinceAt = 0;
            onStatusChangeRef.current?.({
              mode: 'direct',
              note: 'Recovering HLS network stream...',
              buffering: true
            });
            hls?.startLoad();
            return;
          }
          if (action === 'recoverMediaError') {
            hlsMediaRecoveries += 1;
            healthySinceAt = 0;
            onStatusChangeRef.current?.({
              mode: 'direct',
              note: 'Recovering HLS media buffer...',
              buffering: true
            });
            hls?.recoverMediaError();
            return;
          }
          triggerCompatOrFail(`HLS error (${data.details})`);
        });
      } else if (isTs && mpegts.isSupported()) {
        mpegtsPlayer = mpegts.createPlayer(
          { type: 'mpegts', isLive, url: activeUrl },
          {
            enableWorker: true,
            enableStashBuffer: true,
            stashInitialSize: stashKb,
            autoCleanupSourceBuffer: true,
            autoCleanupMaxBackwardDuration: 30,
            autoCleanupMinBackwardDuration: 15,
            liveBufferLatencyChasing: false
          }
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
          if (!isLive && !useCompat && resumePositionRef.current > 3) {
            video.currentTime = resumePositionRef.current;
          }
          void video.play().catch(() => undefined);
        };
        video.onerror = () => {
          void (async () => {
            if (useCompat && activeUrl.startsWith('http')) {
              const errProbeController = new AbortController();
              const timer = window.setTimeout(() => errProbeController.abort(), 1500);
              try {
                const probe = await fetch(activeUrl, { method: 'GET', signal: errProbeController.signal });
                if (!probe.ok) {
                  const errText = (await probe.text()).trim();
                  if (errText) {
                    triggerCompatOrFail(`Compat error (${errText.slice(0, 110)}) — try External MPV`);
                    return;
                  }
                } else {
                  errProbeController.abort();
                }
              } catch {
                // fall back to standard message
              } finally {
                window.clearTimeout(timer);
              }
            }
            triggerCompatOrFail('Stream codec/container error — try External MPV');
          })();
        };
        void video.play().catch(() => undefined);
      }
    };

    const lowerRaw = rawUrl.toLowerCase();
    const needsProbe =
      !useCompat &&
      /^http:\/\/127\.0\.0\.1:\d+\/stream\?/i.test(activeUrl) &&
      !isHlsStreamUrl(lowerRaw) &&
      !/\.(ts|mp4|mkv|webm|avi|mov)(\?|$)/i.test(lowerRaw);

    if (needsProbe) {
      const probeUrl = activeUrl.replace('/stream?', '/probe?');
      const timeoutId = window.setTimeout(() => probeController.abort(), 2500);
      fetch(probeUrl, { signal: probeController.signal })
        .then((r) => (r.ok ? (r.json() as Promise<{ kind?: 'hls' | 'ts' | 'mp4' | 'unknown' }>) : null))
        .then((data) => {
          window.clearTimeout(timeoutId);
          startPlayback(data?.kind || 'unknown');
        })
        .catch(() => {
          window.clearTimeout(timeoutId);
          startPlayback('unknown');
        });
    } else {
      startPlayback('unknown');
    }

    return () => {
      disposed = true;
      probeController.abort();
      clearStallTimer();
      video.onplaying = null;
      video.oncanplay = null;
      video.onpause = null;
      video.onended = null;
      video.ontimeupdate = null;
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
  }, [activeUrl, rawUrl, isLive, useCompat, bufferProfile, transcodeUrl]);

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
      />
      {errorBanner && <div className="video-error-pill">{errorBanner}</div>}
    </div>
  );
};
