import type { BufferProfile } from './types';

export const LIVE_STALL_TIMEOUT_MS = 18_000;
export const RECOVERY_RESET_HEALTHY_MS = 15_000;

export function isHlsStreamUrl(url: string): boolean {
  return /\.m3u8(\?|$)/i.test(url);
}

export function buildHlsConfig(isLive: boolean, bufferProfile: BufferProfile) {
  const maxBufferLength = bufferProfile === 'anti_buffer' ? 45 : bufferProfile === 'balanced' ? 20 : 10;
  // Standard IPTV HLS playlists are not LL-HLS; keeping >=2 segments behind live
  // prevents live-edge starvation, stalls, and constant playlist reloads.
  const liveSyncDurationCount = bufferProfile === 'anti_buffer' ? 4 : bufferProfile === 'balanced' ? 3 : 2;
  return {
    enableWorker: true,
    lowLatencyMode: false,
    maxBufferLength,
    liveSyncDurationCount,
    backBufferLength: 30,
    manifestLoadingMaxRetry: 6,
    levelLoadingMaxRetry: 6,
    fragLoadingMaxRetry: 6,
    ...(isLive ? { liveMaxLatencyDurationCount: liveSyncDurationCount + 4 } : {})
  };
}

export interface StallCheckInput {
  isLive: boolean;
  paused: boolean;
  ended: boolean;
  readyState: number;
  msSinceLastProgress: number;
  stallTimeoutMs?: number;
}

export function shouldTriggerStallReconnect({
  isLive,
  paused,
  ended,
  readyState,
  msSinceLastProgress,
  stallTimeoutMs = LIVE_STALL_TIMEOUT_MS
}: StallCheckInput): boolean {
  if (!isLive || paused || ended) return false;
  if (readyState >= 3 && msSinceLastProgress < stallTimeoutMs) return false;
  return msSinceLastProgress >= stallTimeoutMs;
}

export function nextHlsFatalRecoveryAction(
  errorType: string,
  networkRecoveries: number,
  mediaRecoveries: number
): 'startLoad' | 'recoverMediaError' | 'fallback' {
  if (errorType === 'networkError' && networkRecoveries < 2) {
    return 'startLoad';
  }
  if (errorType === 'mediaError' && mediaRecoveries < 2) {
    return 'recoverMediaError';
  }
  return 'fallback';
}
