import * as crypto from 'node:crypto';
import { isAdultLabel } from './adultFilter';
import type {
  ContentKind,
  EpgProgram,
  MediaCategory,
  MediaItem,
  PlaylistProfile,
  SeriesEpisode
} from './types';

const DEFAULT_MAG_UA =
  'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3';

export function buildStalkerCandidates(rawPortalUrl: string): string[] {
  let u = rawPortalUrl.trim();
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  u = u.replace(/\/+$/, '');
  if (/\.php$/i.test(u)) return [u];
  if (/\/c$/i.test(u)) {
    const base = u.slice(0, -2);
    return [`${base}/server/load.php`, `${u}/server/load.php`, `${base}/portal.php`];
  }
  if (/\/stalker_portal/i.test(u)) {
    const base = u.split(/\/stalker_portal/i)[0];
    return Array.from(
      new Set([`${base}/stalker_portal/server/load.php`, `${u}/server/load.php`, `${base}/server/load.php`])
    );
  }
  return [
    `${u}/stalker_portal/server/load.php`,
    `${u}/server/load.php`,
    `${u}/c/server/load.php`,
    `${u}/portal.php`
  ];
}

export function cleanStalkerCmd(raw: string): string {
  return raw.trim().replace(/^(ffmpeg|ffrt\d*)\s+/i, '').trim();
}

export class StalkerSession {
  private endpoint = '';
  private referer = '';
  private token = '';
  private cookies = '';
  private readonly ua: string;
  private readonly mac: string;
  private readonly serial: string;

  constructor(private readonly profile: PlaylistProfile) {
    this.ua = profile.userAgent.trim() || DEFAULT_MAG_UA;
    this.mac = (profile.macAddress.trim() || '00:1A:79:00:00:01').toUpperCase().replace(/-/g, ':');
    this.serial =
      profile.serialNumber.trim() ||
      crypto.createHash('md5').update(this.mac).digest('hex').toUpperCase().slice(0, 13);
  }

  private baseCookie(): string {
    const macCookie = `mac=${encodeURIComponent(this.mac.toLowerCase())}; stb_lang=en; timezone=UTC`;
    return this.cookies ? `${macCookie}; ${this.cookies}` : macCookie;
  }

  async connect(force = false): Promise<void> {
    if (!force && this.token && this.endpoint) return;
    const candidates = buildStalkerCandidates(this.profile.serverUrl);
    let lastErr: Error | null = null;

    for (const ep of candidates) {
      try {
        this.endpoint = ep;
        const parsed = new URL(ep);
        this.referer = `${parsed.origin}/c/`;
        const hs = await this.rawCall(
          { type: 'stb', action: 'handshake', token: '', JsHttpRequest: '1-xml' },
          false
        );
        const js = hs.js as { token?: string } | undefined;
        if (!js?.token) throw new Error('Empty token from handshake');
        this.token = js.token;

        await this.rawCall(
          {
            type: 'stb',
            action: 'get_profile',
            hd: '1',
            sn: this.serial,
            stb_type: 'MAG250',
            device_id: this.serial,
            device_id2: this.serial,
            auth_second_step: '1',
            hw_version: '1.7-BD-00',
            client_type: 'STB',
            timestamp: String(Math.floor(Date.now() / 1000)),
            JsHttpRequest: '1-xml'
          },
          true
        ).catch(() => undefined);
        return;
      } catch (err) {
        lastErr = err as Error;
      }
    }
    throw lastErr ?? new Error(`Failed to connect to Stalker portal ${this.profile.serverUrl}`);
  }

  private async rawCall(params: Record<string, string>, withAuth: boolean): Promise<Record<string, unknown>> {
    const url = new URL(this.endpoint);
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, v);
    }

    const headers: Record<string, string> = {
      'User-Agent': this.ua,
      'X-User-Agent': 'Model: MAG250; Link: WiFi',
      Cookie: this.baseCookie(),
      Referer: this.referer,
      Accept: '*/*'
    };
    if (withAuth && this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const res = await fetch(url.toString(), { headers, signal: AbortSignal.timeout(15_000) });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      const pairs = setCookie
        .split(/,\s*(?=[^;]+=)/)
        .map((seg) => seg.split(';')[0].trim())
        .filter(Boolean);
      if (pairs.length) this.cookies = pairs.join('; ');
    }

    if (res.status === 401 || res.status === 403) {
      throw new Error(`AUTH_EXPIRED:${res.status}`);
    }
    if (!res.ok) {
      throw new Error(`Stalker HTTP ${res.status}`);
    }
    const text = (await res.text()).trim();
    if (!text) throw new Error('Empty Stalker response');
    const json = JSON.parse(text) as Record<string, unknown>;
    if (typeof json.text === 'string' && /authorization failed/i.test(json.text)) {
      throw new Error('AUTH_EXPIRED:text');
    }
    return json;
  }

  async call(params: Record<string, string>): Promise<Record<string, unknown>> {
    await this.connect();
    try {
      return await this.rawCall(params, true);
    } catch (err) {
      if ((err as Error).message.startsWith('AUTH_EXPIRED')) {
        await this.connect(true);
        return await this.rawCall(params, true);
      }
      throw err;
    }
  }

  private resolveUrl(raw: string): string {
    const clean = raw.trim();
    if (!clean) return '';
    if (/^(https?|rtsp|rtmp|udp):\/\//i.test(clean)) return clean;
    try {
      return new URL(clean, this.endpoint).toString();
    } catch {
      return clean;
    }
  }

  getStreamHeaders(): Record<string, string> {
    return {
      'User-Agent': this.ua,
      'X-User-Agent': 'Model: MAG250; Link: WiFi',
      Referer: this.referer,
      Cookie: this.baseCookie()
    };
  }

  async syncCatalog(): Promise<{ categories: MediaCategory[]; items: MediaItem[]; epgPrograms: EpgProgram[] }> {
    await this.connect(true);
    const categories: MediaCategory[] = [];
    const items: MediaItem[] = [];

    const loadKind = async (kind: ContentKind, stalkerType: string, catAction: string, maxPages: number) => {
      const catJson = await this.call({ type: stalkerType, action: catAction, JsHttpRequest: '1-xml' }).catch(() => ({
        js: []
      }));
      const catRows = (Array.isArray(catJson.js) ? catJson.js : []) as Array<Record<string, unknown>>;
      const catNameById = new Map<string, string>();
      for (const c of catRows) {
        const id = String(c.id ?? '').trim();
        const title = String(c.title ?? `Group ${id}`).trim();
        if (!id || id === '*') continue;
        catNameById.set(id, title);
        categories.push({
          id,
          playlistId: this.profile.id,
          title,
          kind,
          isAdult: Number(c.censored ?? 0) === 1 || isAdultLabel(title)
        });
      }

      const seenIds = new Set<string>();
      for (let page = 1; page <= maxPages; page++) {
        const params: Record<string, string> = {
          type: stalkerType,
          action: 'get_ordered_list',
          p: String(page),
          JsHttpRequest: '1-xml',
          ...(kind === 'live' ? { genre: '*', sortby: 'number' } : { category: '*', sortby: 'added' })
        };
        const listJson = await this.call(params).catch(() => null);
        const js = (listJson?.js ?? {}) as { data?: Array<Record<string, unknown>>; total_items?: number; max_page_items?: number };
        const data = Array.isArray(js.data) ? js.data : [];
        if (data.length === 0) break;

        for (const row of data) {
          const id = String(row.id ?? '').trim();
          if (!id || seenIds.has(id)) continue;
          seenIds.add(id);
          const title = String(row.name ?? row.title ?? `Item ${id}`).trim();
          const catId = String(row.tv_genre_id ?? row.category_id ?? '*');
          const catName = catNameById.get(catId) || kind.toUpperCase();
          const isAdult = Number(row.censored ?? 0) === 1 || isAdultLabel(title) || isAdultLabel(catName);
          items.push({
            id,
            playlistId: this.profile.id,
            title,
            categoryId: catId,
            categoryName: catName,
            kind,
            number: String(row.number ?? ''),
            cmd: String(row.cmd ?? ''),
            streamUrl: '',
            logoUrl: this.resolveUrl(String(row.logo ?? row.screenshot_uri ?? '')),
            epgChannelId: id,
            containerExtension: '',
            description: String(row.description ?? ''),
            rating: String(row.rating_imdb ?? ''),
            year: String(row.year ?? ''),
            releaseDate: String(row.added ?? row.year ?? '').trim(),
            catchupAvailable: Number(row.enable_tv_archive ?? 0) === 1,
            catchupDays: Number(row.tv_archive_duration ?? 0) || 0,
            isAdult,
            isSeriesContainer: kind === 'series' || Number(row.is_series ?? 0) === 1,
            headers: this.getStreamHeaders()
          });
        }

        const total = Number(js.total_items ?? 0);
        const perPage = Number(js.max_page_items ?? 14) || 14;
        if (page * perPage >= total) break;
      }
    };

    await loadKind('live', 'itv', 'get_genres', 25);
    await loadKind('vod', 'vod', 'get_categories', 15);
    await loadKind('series', 'series', 'get_categories', 10);

    // Fetch Stalker EPG block (period = 12h)
    const epgPrograms: EpgProgram[] = [];
    const epgJson = await this.call({ type: 'itv', action: 'get_epg_info', period: '12', JsHttpRequest: '1-xml' }).catch(
      () => null
    );
    const epgData = (epgJson?.js as { data?: Record<string, Array<Record<string, unknown>>> } | undefined)?.data;
    if (epgData && typeof epgData === 'object') {
      for (const [channelId, rows] of Object.entries(epgData)) {
        for (const p of rows || []) {
          const startTs = Number(p.start_timestamp ?? 0);
          const endTs = Number(p.stop_timestamp ?? 0);
          if (!startTs || !endTs) continue;
          epgPrograms.push({
            id: `${this.profile.id}-${channelId}-${startTs}`,
            playlistId: this.profile.id,
            channelId,
            title: String(p.name ?? 'Program'),
            description: String(p.descr ?? ''),
            startTs,
            endTs
          });
        }
      }
    }

    return { categories, items, epgPrograms };
  }

  async createPlayableLink(item: MediaItem, episode?: SeriesEpisode): Promise<{ url: string; headers: Record<string, string> }> {
    const rawCmd = (episode?.cmd || item.cmd).trim();
    const type = episode ? (item.kind === 'series' ? 'series' : 'vod') : item.kind === 'live' ? 'itv' : item.kind;
    let resolved = rawCmd;

    if (rawCmd) {
      const params: Record<string, string> = {
        type,
        action: 'create_link',
        cmd: rawCmd,
        JsHttpRequest: '1-xml'
      };
      if (episode) params.series = String(episode.episodeNumber);
      const res = await this.call(params).catch(() => null);
      const candidate = String((res?.js as { cmd?: string } | undefined)?.cmd ?? '').trim();
      if (candidate) resolved = candidate;
    }

    const cleaned = cleanStalkerCmd(resolved || item.streamUrl);
    if (!cleaned) {
      throw new Error(`No stream URL returned for "${item.title}"`);
    }
    return {
      url: this.resolveUrl(cleaned),
      headers: this.getStreamHeaders()
    };
  }

  async fetchSeriesEpisodes(item: MediaItem): Promise<SeriesEpisode[]> {
    const type = item.kind === 'series' ? 'series' : 'vod';
    const res = await this.call({
      type,
      action: 'get_ordered_list',
      movie_id: item.id,
      p: '1',
      JsHttpRequest: '1-xml'
    });
    const rows = ((res.js as { data?: Array<Record<string, unknown>> } | undefined)?.data ?? []);
    const episodes: SeriesEpisode[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const seriesNums = Array.isArray(row.series) ? (row.series as number[]) : null;
      if (seriesNums && seriesNums.length > 0 && row.cmd) {
        const sNum = Number(row.season_number ?? i + 1) || i + 1;
        for (const epNum of seriesNums) {
          episodes.push({
            id: `${row.id}_${epNum}`,
            seasonNumber: sNum,
            episodeNumber: Number(epNum),
            title: `S${String(sNum).padStart(2, '0')}E${String(epNum).padStart(2, '0')}`,
            cmd: String(row.cmd),
            containerExtension: 'mkv'
          });
        }
      } else {
        const sNum = Number(row.season_number ?? 1) || 1;
        const epNum = Number(row.series_number ?? i + 1) || i + 1;
        episodes.push({
          id: String(row.id ?? i + 1),
          seasonNumber: sNum,
          episodeNumber: epNum,
          title: String(row.name ?? `Episode ${epNum}`),
          cmd: String(row.cmd ?? ''),
          containerExtension: 'mkv'
        });
      }
    }
    return episodes;
  }
}
