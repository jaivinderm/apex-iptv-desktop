import { isAdultLabel } from './adultFilter';
import { normalizeXtreamOrigin, parseProviderInput } from './urlSanitizer';
import { parseXmltv } from './xmltvParser';
import type {
  ContentKind,
  EpgProgram,
  MediaCategory,
  MediaItem,
  PlaylistProfile,
  SeriesEpisode
} from './types';

export function decodeMaybeBase64(value: string): string {
  if (!value || value.includes(' ') || !/^[A-Za-z0-9+/=]{8,}$/.test(value)) {
    return value;
  }
  try {
    const decoded = Buffer.from(value, 'base64').toString('utf8');
    if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(decoded)) return value;
    return decoded;
  } catch {
    return value;
  }
}

export async function fetchWithFailover<T>(
  urls: string[],
  fn: (baseUrl: string) => Promise<T>
): Promise<{ baseUrl: string; result: T }> {
  let lastErr: Error | null = null;
  for (const candidate of urls) {
    if (!candidate.trim()) continue;
    const base = normalizeXtreamOrigin(candidate);
    try {
      const result = await fn(base);
      return { baseUrl: base, result };
    } catch (err) {
      lastErr = err as Error;
    }
  }
  throw lastErr ?? new Error('All configured playlist servers failed.');
}

async function xtreamGetJson<T>(
  baseUrl: string,
  username: string,
  password: string,
  extra: Record<string, string>,
  userAgent: string
): Promise<T> {
  const url = new URL(`${baseUrl}/player_api.php`);
  url.searchParams.set('username', username);
  url.searchParams.set('password', password);
  for (const [k, v] of Object.entries(extra)) {
    url.searchParams.set(k, v);
  }
  const res = await fetch(url.toString(), {
    headers: {
      'User-Agent': userAgent || 'VLC/3.0.20 LibVLC/3.0.20',
      Accept: 'application/json, */*'
    },
    signal: AbortSignal.timeout(25_000)
  });
  if (!res.ok) {
    throw new Error(`Xtream HTTP ${res.status} from ${baseUrl}`);
  }
  return (await res.json()) as T;
}

export async function syncXtreamCatalog(profile: PlaylistProfile): Promise<{
  categories: MediaCategory[];
  items: MediaItem[];
  epgPrograms: EpgProgram[];
}> {
  const parsedInput = parseProviderInput(profile.serverUrl);
  const urls = [profile.serverUrl, ...(profile.backupUrls || [])];
  const user = (profile.username || parsedInput.username || '').trim();
  const pass = (profile.password || parsedInput.password || '').trim();
  if (!user || !pass) {
    throw new Error('Xtream username and password are required.');
  }
  const ua = profile.userAgent.trim() || 'VLC/3.0.20 LibVLC/3.0.20';

  const { baseUrl } = await fetchWithFailover(urls, async (base) => {
    const auth = await xtreamGetJson<{ user_info?: { auth?: number; status?: string } }>(
      base,
      user,
      pass,
      {},
      ua
    );
    if (!auth.user_info || auth.user_info.auth !== 1) {
      throw new Error(`Xtream auth failed (${auth.user_info?.status || 'invalid credentials'})`);
    }
    return auth;
  });

  const [liveCats, vodCats, seriesCats, liveStreams, vodStreams, seriesList] = await Promise.all([
    xtreamGetJson<Array<{ category_id?: string; category_name?: string }>>(
      baseUrl,
      user,
      pass,
      { action: 'get_live_categories' },
      ua
    ).catch(() => []),
    xtreamGetJson<Array<{ category_id?: string; category_name?: string }>>(
      baseUrl,
      user,
      pass,
      { action: 'get_vod_categories' },
      ua
    ).catch(() => []),
    xtreamGetJson<Array<{ category_id?: string; category_name?: string }>>(
      baseUrl,
      user,
      pass,
      { action: 'get_series_categories' },
      ua
    ).catch(() => []),
    xtreamGetJson<Array<Record<string, unknown>>>(baseUrl, user, pass, { action: 'get_live_streams' }, ua).catch(
      () => []
    ),
    xtreamGetJson<Array<Record<string, unknown>>>(baseUrl, user, pass, { action: 'get_vod_streams' }, ua).catch(
      () => []
    ),
    xtreamGetJson<Array<Record<string, unknown>>>(baseUrl, user, pass, { action: 'get_series' }, ua).catch(
      () => []
    )
  ]);

  const catNameByKey = new Map<string, string>();
  const categories: MediaCategory[] = [];

  const pushCats = (rows: Array<{ category_id?: string; category_name?: string }>, kind: ContentKind) => {
    for (const row of rows) {
      const id = String(row.category_id ?? '').trim();
      const title = String(row.category_name ?? `Category ${id}`).trim();
      if (!id) continue;
      catNameByKey.set(`${kind}:${id}`, title);
      categories.push({
        id,
        playlistId: profile.id,
        title,
        kind,
        isAdult: isAdultLabel(title)
      });
    }
  };
  pushCats(liveCats, 'live');
  pushCats(vodCats, 'vod');
  pushCats(seriesCats, 'series');

  const items: MediaItem[] = [];
  const liveExt = profile.xtreamOutput === 'ts' ? 'ts' : 'm3u8';

  for (const row of liveStreams) {
    const id = String(row.stream_id ?? row.id ?? '').trim();
    if (!id) continue;
    const title = String(row.name ?? `Channel ${id}`).trim();
    const catId = String(row.category_id ?? '');
    const catName = catNameByKey.get(`live:${catId}`) || 'Live';
    const isAdult = Number(row.is_adult ?? 0) === 1 || isAdultLabel(title) || isAdultLabel(catName);
    const direct = String(row.direct_source ?? '').trim();
    items.push({
      id,
      playlistId: profile.id,
      title,
      categoryId: catId,
      categoryName: catName,
      kind: 'live',
      number: String(row.num ?? ''),
      cmd: '',
      streamUrl: direct || `${baseUrl}/live/${user}/${pass}/${id}.${liveExt}`,
      logoUrl: String(row.stream_icon ?? ''),
      epgChannelId: String(row.epg_channel_id ?? ''),
      containerExtension: liveExt,
      description: '',
      rating: '',
      year: '',
      catchupAvailable: Number(row.tv_archive ?? 0) === 1,
      catchupDays: Number(row.tv_archive_duration ?? 0) || 0,
      isAdult,
      isSeriesContainer: false,
      headers: ua ? { 'User-Agent': ua } : {}
    });
  }

  for (const row of vodStreams) {
    const id = String(row.stream_id ?? row.id ?? '').trim();
    if (!id) continue;
    const title = String(row.name ?? `Movie ${id}`).trim();
    const catId = String(row.category_id ?? '');
    const catName = catNameByKey.get(`vod:${catId}`) || 'Movies';
    const ext = String(row.container_extension ?? 'mp4').trim() || 'mp4';
    const isAdult = Number(row.is_adult ?? 0) === 1 || isAdultLabel(title) || isAdultLabel(catName);
    const releaseDate = String(row.releasedate ?? row.releaseDate ?? row.release_date ?? '').trim();
    const addedEpoch = Number(row.added ?? row.last_modified ?? 0) || 0;
    const rating5 = Number(row.rating_5based ?? 0);
    const rating =
      String(row.rating ?? '').trim() ||
      (Number.isFinite(rating5) && rating5 > 0 ? (rating5 * 2).toFixed(1) : '');
    const year =
      String(row.year ?? '').trim() ||
      (releaseDate.match(/\b(19\d{2}|20\d{2})\b/)?.[1] ?? '');
    items.push({
      id,
      playlistId: profile.id,
      title,
      categoryId: catId,
      categoryName: catName,
      kind: 'vod',
      number: String(row.num ?? ''),
      cmd: '',
      streamUrl: `${baseUrl}/movie/${user}/${pass}/${id}.${ext}`,
      logoUrl: String(row.stream_icon ?? ''),
      epgChannelId: '',
      containerExtension: ext,
      description: String(row.plot ?? ''),
      rating,
      year,
      releaseDate,
      addedEpoch,
      catchupAvailable: false,
      catchupDays: 0,
      isAdult,
      isSeriesContainer: false,
      headers: ua ? { 'User-Agent': ua } : {}
    });
  }

  for (const row of seriesList) {
    const id = String(row.series_id ?? row.id ?? '').trim();
    if (!id) continue;
    const title = String(row.name ?? `Series ${id}`).trim();
    const catId = String(row.category_id ?? '');
    const catName = catNameByKey.get(`series:${catId}`) || 'Series';
    const isAdult = Number(row.is_adult ?? 0) === 1 || isAdultLabel(title) || isAdultLabel(catName);
    const releaseDate = String(row.releaseDate ?? row.releasedate ?? row.release_date ?? '').trim();
    const addedEpoch = Number(row.last_modified ?? row.added ?? 0) || 0;
    const rating5 = Number(row.rating_5based ?? 0);
    const rating =
      String(row.rating ?? '').trim() ||
      (Number.isFinite(rating5) && rating5 > 0 ? (rating5 * 2).toFixed(1) : '');
    const year =
      String(row.year ?? '').trim() ||
      (releaseDate.match(/\b(19\d{2}|20\d{2})\b/)?.[1] ?? '');
    items.push({
      id,
      playlistId: profile.id,
      title,
      categoryId: catId,
      categoryName: catName,
      kind: 'series',
      number: String(row.num ?? ''),
      cmd: '',
      streamUrl: '',
      logoUrl: String(row.cover ?? ''),
      epgChannelId: '',
      containerExtension: 'mp4',
      description: String(row.plot ?? ''),
      rating,
      year,
      releaseDate,
      addedEpoch,
      catchupAvailable: false,
      catchupDays: 0,
      isAdult,
      isSeriesContainer: true,
      headers: ua ? { 'User-Agent': ua } : {}
    });
  }

  let epgPrograms: EpgProgram[] = [];
  const xmlUrl =
    profile.epgUrl.trim() ||
    `${baseUrl}/xmltv.php?username=${encodeURIComponent(user)}&password=${encodeURIComponent(pass)}`;
  try {
    const xmlRes = await fetch(xmlUrl, {
      headers: { 'User-Agent': ua },
      signal: AbortSignal.timeout(20_000)
    });
    if (xmlRes.ok) {
      const xmlText = await xmlRes.text();
      if (xmlText.includes('<programme')) {
        epgPrograms = parseXmltv(profile.id, xmlText, 50_000);
      }
    }
  } catch {
    // EPG optional fallback
  }

  return { categories, items, epgPrograms };
}

export async function fetchXtreamSeriesEpisodes(
  profile: PlaylistProfile,
  seriesId: string
): Promise<SeriesEpisode[]> {
  const baseUrl = normalizeXtreamOrigin(profile.serverUrl);
  const json = await xtreamGetJson<{
    episodes?: Record<string, Array<Record<string, unknown>>>;
  }>(
    baseUrl,
    profile.username.trim(),
    profile.password.trim(),
    { action: 'get_series_info', series_id: seriesId },
    profile.userAgent.trim() || 'VLC/3.0.20 LibVLC/3.0.20'
  );

  const eps: SeriesEpisode[] = [];
  for (const [seasonKey, list] of Object.entries(json.episodes || {})) {
    const seasonNumber = Number(seasonKey) || 1;
    for (let i = 0; i < (list?.length ?? 0); i++) {
      const row = list[i];
      const id = String(row.id ?? '').trim();
      if (!id) continue;
      const episodeNumber = Number(row.episode_num ?? i + 1) || i + 1;
      const ext = String(row.container_extension ?? 'mp4').trim() || 'mp4';
      const info = (row.info ?? {}) as Record<string, unknown>;
      eps.push({
        id,
        seasonNumber,
        episodeNumber,
        title: String(
          row.title ?? `S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`
        ),
        cmd: `${baseUrl}/series/${profile.username.trim()}/${profile.password.trim()}/${id}.${ext}`,
        containerExtension: ext,
        duration: String(info.duration ?? ''),
        plot: String(info.plot ?? '')
      });
    }
  }
  return eps.sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber);
}
