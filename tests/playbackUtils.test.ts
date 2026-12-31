import { describe, expect, it } from 'vitest';
import {
  buildFfmpegTranscodeArgs,
  buildHlsConfig,
  isDirectNonHttpStreamUrl,
  isHlsStreamUrl,
  LIVE_STALL_TIMEOUT_MS,
  nextHlsFatalRecoveryAction,
  shouldTriggerStallReconnect
} from '../core/playbackUtils';

describe('playbackUtils', () => {
  it('uses safe non-LL-HLS sync counts so live streams do not starve and loop', () => {
    const instant = buildHlsConfig(true, 'instant');
    const balanced = buildHlsConfig(true, 'balanced');
    const max = buildHlsConfig(true, 'anti_buffer');

    expect(instant.lowLatencyMode).toBe(false);
    expect(instant.liveSyncDurationCount).toBeGreaterThanOrEqual(2);
    expect(balanced.liveSyncDurationCount).toBe(3);
    expect(max.liveSyncDurationCount).toBe(4);
    expect(instant.fragLoadingMaxRetry).toBeGreaterThanOrEqual(6);
  });

  it('only triggers live stall reconnect after sustained lack of progress', () => {
    expect(
      shouldTriggerStallReconnect({
        isLive: true,
        paused: false,
        ended: false,
        readyState: 2,
        msSinceLastProgress: 6_500
      })
    ).toBe(false);

    expect(
      shouldTriggerStallReconnect({
        isLive: true,
        paused: false,
        ended: false,
        readyState: 4,
        msSinceLastProgress: 8_000
      })
    ).toBe(false);

    expect(
      shouldTriggerStallReconnect({
        isLive: true,
        paused: true,
        ended: false,
        readyState: 1,
        msSinceLastProgress: LIVE_STALL_TIMEOUT_MS + 5_000
      })
    ).toBe(false);

    expect(
      shouldTriggerStallReconnect({
        isLive: false,
        paused: false,
        ended: false,
        readyState: 1,
        msSinceLastProgress: LIVE_STALL_TIMEOUT_MS + 5_000
      })
    ).toBe(false);

    expect(
      shouldTriggerStallReconnect({
        isLive: true,
        paused: false,
        ended: false,
        readyState: 2,
        msSinceLastProgress: LIVE_STALL_TIMEOUT_MS
      })
    ).toBe(true);
  });

  it('recovers HLS network and media errors in-place before falling back to FFmpeg', () => {
    expect(nextHlsFatalRecoveryAction('networkError', 0, 0)).toBe('startLoad');
    expect(nextHlsFatalRecoveryAction('networkError', 1, 0)).toBe('startLoad');
    expect(nextHlsFatalRecoveryAction('networkError', 2, 0)).toBe('fallback');

    expect(nextHlsFatalRecoveryAction('mediaError', 0, 0)).toBe('recoverMediaError');
    expect(nextHlsFatalRecoveryAction('mediaError', 0, 1)).toBe('recoverMediaError');
    expect(nextHlsFatalRecoveryAction('mediaError', 0, 2)).toBe('fallback');

    expect(nextHlsFatalRecoveryAction('otherError', 0, 0)).toBe('fallback');
  });

  it('detects HLS playlist URLs accurately for proxy/transcode options', () => {
    expect(isHlsStreamUrl('http://cdn.example.com/live/ch1.m3u8?token=abc')).toBe(true);
    expect(isHlsStreamUrl('http://cdn.example.com/play?id=5&output=m3u8')).toBe(true);
    expect(isHlsStreamUrl('http://cdn.example.com/live/ch1.ts')).toBe(false);
    expect(isDirectNonHttpStreamUrl('rtsp://cam.example.com/live')).toBe(true);
    expect(isDirectNonHttpStreamUrl('https://cdn.example.com/live.ts')).toBe(false);
  });

  it('builds safe FFmpeg transcode args without duplicate User-Agent or invalid flags', () => {
    const httpArgs = buildFfmpegTranscodeArgs('http://cdn.example.com/movie.mkv', {
      'User-Agent': 'VLC/3.0',
      Referer: 'http://cdn.example.com/'
    });
    expect(httpArgs).toContain('-reconnect_streamed');
    expect(httpArgs).toContain('-user_agent');
    expect(httpArgs).toContain('-sn');
    expect(httpArgs).toContain('-dn');
    expect(httpArgs).toContain('0:a:0?');
    const headersArgIdx = httpArgs.indexOf('-headers');
    expect(headersArgIdx).toBeGreaterThan(-1);
    expect(httpArgs[headersArgIdx + 1]).not.toMatch(/User-Agent:/i);

    const localArgs = buildFfmpegTranscodeArgs('C:\\Videos\\sample.mkv', { 'User-Agent': 'VLC/3.0' });
    expect(localArgs).not.toContain('-reconnect');
    expect(localArgs).not.toContain('-reconnect_streamed');

    const rtspArgs = buildFfmpegTranscodeArgs('rtsp://cam.example.com/live', {});
    expect(rtspArgs).toContain('-rtsp_transport');
    expect(rtspArgs).not.toContain('-reconnect');
  });
});
