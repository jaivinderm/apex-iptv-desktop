import type { PlaylistType } from './types';

export interface ParsedProviderInput {
  type?: PlaylistType;
  serverUrl: string;
  username?: string;
  password?: string;
  xtreamOutput?: 'm3u8' | 'ts';
}

/**
 * Extracts a clean URL from messy provider copy-pastes like
 * "M3U link: http://host:80/get.php?username=USER&password=PASS&type=m3u"
 * and extracts Xtream credentials if present.
 */
export function parseProviderInput(rawInput: string): ParsedProviderInput {
  const trimmed = rawInput.trim();
  const urlMatch = trimmed.match(/(?:https?|rtsp|rtmp):\/\/[^\s"'<>]+/i);
  let candidate = urlMatch ? urlMatch[0] : trimmed.replace(/^[^:]{1,24}:\s+/i, '').trim();

  if (candidate && !/^(?:https?|rtsp|rtmp):\/\//i.test(candidate) && !/^[a-z]:\\/i.test(candidate)) {
    candidate = `http://${candidate}`;
  }

  try {
    const u = new URL(candidate);
    if (u.protocol === 'rtsp:' || u.protocol === 'rtmp:') {
      return { type: 'direct', serverUrl: u.toString() };
    }
    const uname = u.searchParams.get('username')?.trim() || '';
    const pwd = u.searchParams.get('password')?.trim() || '';
    const output = u.searchParams.get('output')?.toLowerCase();

    if (uname && pwd && (/\/get\.php$/i.test(u.pathname) || /\/player_api\.php$/i.test(u.pathname))) {
      return {
        type: 'xtream',
        serverUrl: u.origin,
        username: uname,
        password: pwd,
        xtreamOutput: output === 'ts' || output === 'mpegts' ? 'ts' : 'm3u8'
      };
    }

    if (/\/get\.php/i.test(u.pathname) || /\.m3u8?(\?|$)/i.test(u.pathname + u.search)) {
      return { type: 'm3u', serverUrl: u.toString() };
    }

    if (/\/stalker_portal|\/c\/?$/i.test(u.pathname)) {
      return { type: 'stalker', serverUrl: u.toString() };
    }

    if (/\.(mp4|mkv|ts|mpd)(\?|$)/i.test(u.pathname)) {
      return { type: 'direct', serverUrl: u.toString() };
    }

    return { serverUrl: candidate.replace(/\/+$/, '') };
  } catch {
    return { serverUrl: candidate };
  }
}

export function normalizeXtreamOrigin(rawUrl: string): string {
  const parsed = parseProviderInput(rawUrl);
  try {
    return new URL(parsed.serverUrl).origin;
  } catch {
    let clean = parsed.serverUrl.trim();
    if (!/^https?:\/\//i.test(clean)) clean = `http://${clean}`;
    return clean.replace(/\/+$/, '');
  }
}
