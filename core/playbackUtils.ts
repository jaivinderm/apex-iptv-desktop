import type { BufferProfile } from './types';

export const LIVE_STALL_TIMEOUT_MS = 18_000;
export const RECOVERY_RESET_HEALTHY_MS = 15_000;

export function isHlsStreamUrl(url: string): boolean {
  return /\.m3u8(\?|$)/i.test(url) || /[?&](?:output|type)=m3u8(?:&|$)/i.test(url);
}

export function isDirectNonHttpStreamUrl(url: string): boolean {
  return /^(?:rtsp|rtmp|udp|mms):\/\//i.test(url.trim());
}

export function buildFfmpegTranscodeArgs(
  targetUrl: string,
  headers: Record<string, string> = {}
): string[] {
  const isHttp = /^https?:\/\//i.test(targetUrl);
  const isRtsp = /^rtsp:\/\//i.test(targetUrl);

  const uaEntry = Object.entries(headers).find(([k]) => k.toLowerCase() === 'user-agent');
  const userAgent = uaEntry?.[1]?.trim() || '';
  const extraHeaderLines = Object.entries(headers)
    .filter(([k, v]) => k.toLowerCase() !== 'user-agent' && Boolean(v?.trim()))
    .map(([k, v]) => `${k}: ${v.replace(/[\r\n]+/g, ' ').trim()}`)
    .join('\r\n');

  const inputFlags: string[] = [];
  if (isHttp) {
    inputFlags.push('-reconnect', '1');
    if (!isHlsStreamUrl(targetUrl)) {
      inputFlags.push('-reconnect_streamed', '1');
    }
    inputFlags.push('-reconnect_delay_max', '5');
    if (userAgent) inputFlags.push('-user_agent', userAgent);
    if (extraHeaderLines) inputFlags.push('-headers', `${extraHeaderLines}\r\n`);
  } else if (isRtsp) {
    inputFlags.push('-rtsp_transport', 'tcp');
  }

  return [
    '-loglevel',
    'error',
    '-fflags',
    '+genpts+discardcorrupt',
    ...inputFlags,
    '-i',
    targetUrl,
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    '-sn',
    '-dn',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-tune',
    'zerolatency',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-ac',
    '2',
    '-b:a',
    '160k',
    '-f',
    'mp4',
    '-movflags',
    'frag_keyframe+empty_moov+default_base_moof',
    'pipe:1'
  ];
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
