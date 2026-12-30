import { isAdultLabel } from './adultFilter';
import type { ContentKind, MediaCategory, MediaItem } from './types';

export interface ParsedM3uResult {
  categories: MediaCategory[];
  items: MediaItem[];
}

const ATTR_REGEX = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
const VOD_EXT_REGEX = /\.(mp4|mkv|avi|mov|wmv|flv|webm)(\?.*)?$/i;

export function parseM3uPlaylist(
  playlistId: string,
  rawText: string,
  defaultUserAgent = ''
): ParsedM3uResult {
  const categoriesMap = new Map<string, MediaCategory>();
  const items: MediaItem[] = [];

  let pendingTitle = '';
  let pendingGroup = 'General';
  let pendingLogo = '';
  let pendingTvgId = '';
  let pendingNumber = '';
  let pendingCatchupDays = 0;
  let pendingHeaders: Record<string, string> = defaultUserAgent ? { 'User-Agent': defaultUserAgent } : {};

  let idx = 0;
  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF:')) {
      const attrs: Record<string, string> = {};
      for (const m of line.matchAll(ATTR_REGEX)) {
        attrs[m[1].toLowerCase()] = m[2];
      }
      pendingTitle = line.includes(',') ? line.slice(line.lastIndexOf(',') + 1).trim() : '';
      pendingGroup = attrs['group-title']?.trim() || 'General';
      pendingLogo = attrs['tvg-logo']?.trim() || '';
      pendingTvgId = attrs['tvg-id']?.trim() || attrs['tvg-name']?.trim() || '';
      pendingNumber = attrs['tvg-chno']?.trim() || '';
      pendingCatchupDays = Number(attrs['catchup-days'] || attrs['tvg-rec'] || 0) || 0;
      continue;
    }

    if (line.startsWith('#EXTVLCOPT:http-user-agent=')) {
      pendingHeaders['User-Agent'] = line.slice('#EXTVLCOPT:http-user-agent='.length).trim();
      continue;
    }
    if (line.startsWith('#EXTVLCOPT:http-referrer=')) {
      pendingHeaders.Referer = line.slice('#EXTVLCOPT:http-referrer='.length).trim();
      continue;
    }
    if (line.startsWith('#')) {
      continue;
    }

    idx += 1;
    const isVod = VOD_EXT_REGEX.test(line) || /\/movie\//i.test(line);
    const kind: ContentKind = isVod ? 'vod' : 'live';
    const title = pendingTitle || `Channel ${idx}`;
    const catKey = `${kind}:${pendingGroup}`;
    const isAdult = isAdultLabel(pendingGroup) || isAdultLabel(title);

    if (!categoriesMap.has(catKey)) {
      categoriesMap.set(catKey, {
        id: pendingGroup,
        playlistId,
        title: pendingGroup,
        kind,
        isAdult: isAdultLabel(pendingGroup)
      });
    }

    const extMatch = line.match(VOD_EXT_REGEX);
    items.push({
      id: `${playlistId}-m3u-${idx}`,
      playlistId,
      title,
      categoryId: pendingGroup,
      categoryName: pendingGroup,
      kind,
      number: pendingNumber || String(idx),
      cmd: '',
      streamUrl: line,
      logoUrl: pendingLogo,
      epgChannelId: pendingTvgId,
      containerExtension: extMatch ? extMatch[1].toLowerCase() : '',
      description: '',
      rating: '',
      year: '',
      catchupAvailable: pendingCatchupDays > 0,
      catchupDays: pendingCatchupDays,
      isAdult,
      isSeriesContainer: false,
      headers: { ...pendingHeaders }
    });

    pendingTitle = '';
    pendingLogo = '';
    pendingTvgId = '';
    pendingNumber = '';
    pendingCatchupDays = 0;
    pendingHeaders = defaultUserAgent ? { 'User-Agent': defaultUserAgent } : {};
  }

  return {
    categories: Array.from(categoriesMap.values()),
    items
  };
}

export function parseDirectStreams(
  playlistId: string,
  rawText: string,
  defaultUserAgent = ''
): ParsedM3uResult {
  const categoriesMap = new Map<string, MediaCategory>();
  const items: MediaItem[] = [];
  const baseHeaders: Record<string, string> = defaultUserAgent ? { 'User-Agent': defaultUserAgent } : {};
  let idx = 0;

  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    idx += 1;
    const pipeIdx = line.indexOf('|');
    let title = `Stream ${idx}`;
    let url = line;
    if (pipeIdx > 0 && /:\/\/|^\//.test(line.slice(pipeIdx + 1).trim())) {
      title = line.slice(0, pipeIdx).trim() || title;
      url = line.slice(pipeIdx + 1).trim();
    }
    if (isAdultLabel(title)) continue;
    const isVod = VOD_EXT_REGEX.test(url);
    const kind: ContentKind = isVod ? 'vod' : 'live';
    const catKey = `${kind}:Direct Streams`;
    if (!categoriesMap.has(catKey)) {
      categoriesMap.set(catKey, {
        id: 'Direct Streams',
        playlistId,
        title: 'Direct Streams',
        kind,
        isAdult: false
      });
    }
    const extMatch = url.match(VOD_EXT_REGEX);
    items.push({
      id: `${playlistId}-direct-${idx}`,
      playlistId,
      title,
      categoryId: 'Direct Streams',
      categoryName: 'Direct Streams',
      kind,
      number: String(idx),
      cmd: '',
      streamUrl: url,
      logoUrl: '',
      epgChannelId: '',
      containerExtension: extMatch ? extMatch[1].toLowerCase() : '',
      description: '',
      rating: '',
      year: '',
      catchupAvailable: false,
      catchupDays: 0,
      isAdult: false,
      isSeriesContainer: false,
      headers: { ...baseHeaders }
    });
  }

  return {
    categories: Array.from(categoriesMap.values()),
    items
  };
}
