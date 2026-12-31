import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { itemFilterKey, sortMediaItems, type GroupFilterMode } from './mediaUtils';
import { detectMediaBinaries } from './mpvBridge';
import type {
  AppSettings,
  ContentKind,
  ContinueWatchingEntry,
  EpgProgram,
  LocalVideoFile,
  MediaCategory,
  MediaItem,
  MediaSortOrder,
  PlaylistProfile,
  SearchHit
} from './types';

export interface PlaylistCatalogData {
  categories: MediaCategory[];
  items: MediaItem[];
  epgPrograms: EpgProgram[];
}

export interface CategorySummary extends MediaCategory {
  count: number;
}

export interface CatalogSummary {
  counts: { live: number; vod: number; series: number; epg: number };
  categories: CategorySummary[];
}

const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.avi', '.mov', '.webm', '.ts', '.m4v', '.flv']);

export class ZeroStorage {
  private readonly rootDir: string;
  private readonly catalogsDir: string;
  private catalogMemory = new Map<string, PlaylistCatalogData>();

  constructor(baseDir?: string) {
    this.rootDir =
      baseDir ||
      path.join(process.env.APPDATA || os.homedir(), 'ApexIPTVDesktop');
    this.catalogsDir = path.join(this.rootDir, 'catalogs');
    fs.mkdirSync(this.catalogsDir, { recursive: true });
  }

  private readJson<T>(file: string, fallback: T): T {
    try {
      const fp = path.join(this.rootDir, file);
      if (!fs.existsSync(fp)) return fallback;
      return JSON.parse(fs.readFileSync(fp, 'utf8')) as T;
    } catch {
      return fallback;
    }
  }

  private writeJson(file: string, data: unknown): void {
    const fp = path.join(this.rootDir, file);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, JSON.stringify(data, null, 2), 'utf8');
  }

  loadSettings(): AppSettings {
    const detected = detectMediaBinaries();
    const defaults: AppSettings = {
      theme: 'apex_cyan',
      engine: 'auto',
      bufferProfile: 'instant',
      combinedPlaylistsView: false,
      hideAdultContent: true,
      parentalPin: '',
      epgWindowHours: 3,
      xtreamOutput: 'm3u8',
      mpvPath: detected.mpvPath,
      ffmpegPath: detected.ffmpegPath,
      recordingsDir: path.join(os.homedir(), 'Videos', 'ApexIPTVRecordings'),
      localLibraryFolders: [],
      preferredAudioLang: '',
      preferredSubtitleLang: '',
      subtitleFontSize: 100,
      subtitleColor: '#FFFFFF',
      tmdbApiKey: '',
      mpvVideo: {
        hwdec: 'auto-safe',
        deinterlace: false,
        brightness: 0,
        contrast: 0,
        saturation: 0,
        gamma: 0,
        aspect: 'auto',
        alwaysOnTopPiP: false
      }
    };
    const saved = this.readJson<Partial<AppSettings>>('settings.json', {});
    return {
      ...defaults,
      ...saved,
      hideAdultContent: true,
      bufferProfile: saved.bufferProfile || defaults.bufferProfile,
      mpvPath: saved.mpvPath || defaults.mpvPath,
      ffmpegPath: saved.ffmpegPath || defaults.ffmpegPath,
      mpvVideo: { ...defaults.mpvVideo, ...(saved.mpvVideo || {}) }
    };
  }

  saveSettings(settings: AppSettings): void {
    this.writeJson('settings.json', { ...settings, hideAdultContent: true });
  }

  loadPlaylists(): PlaylistProfile[] {
    return this.readJson<PlaylistProfile[]>('playlists.json', []);
  }

  savePlaylists(playlists: PlaylistProfile[]): void {
    this.writeJson('playlists.json', playlists);
  }

  getActivePlaylistId(): string {
    return this.readJson<{ activeId: string }>('active_playlist.json', { activeId: '' }).activeId;
  }

  setActivePlaylistId(activeId: string): void {
    this.writeJson('active_playlist.json', { activeId });
  }

  saveCatalog(playlistId: string, data: PlaylistCatalogData): void {
    this.catalogMemory.set(playlistId, data);
    const fp = path.join(this.catalogsDir, `${playlistId}.json`);
    fs.writeFileSync(fp, JSON.stringify(data), 'utf8');
  }

  loadCatalog(playlistId: string): PlaylistCatalogData {
    const cached = this.catalogMemory.get(playlistId);
    if (cached) return cached;
    const fp = path.join(this.catalogsDir, `${playlistId}.json`);
    if (!fs.existsSync(fp)) {
      return { categories: [], items: [], epgPrograms: [] };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(fp, 'utf8')) as PlaylistCatalogData;
      this.catalogMemory.set(playlistId, parsed);
      return parsed;
    } catch {
      return { categories: [], items: [], epgPrograms: [] };
    }
  }

  deleteCatalog(playlistId: string): void {
    this.catalogMemory.delete(playlistId);
    const fp = path.join(this.catalogsDir, `${playlistId}.json`);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  }

  getCombinedCatalog(playlistIds: string[]): PlaylistCatalogData {
    const categories: MediaCategory[] = [];
    const items: MediaItem[] = [];
    const epgPrograms: EpgProgram[] = [];
    for (const id of playlistIds) {
      const cat = this.loadCatalog(id);
      categories.push(...cat.categories);
      items.push(...cat.items);
      epgPrograms.push(...cat.epgPrograms);
    }
    return { categories, items, epgPrograms };
  }

  getCatalogSummary(playlistIds: string[], hideAdult: boolean): CatalogSummary {
    const counts = { live: 0, vod: 0, series: 0, epg: 0 };
    const catCountMap = new Map<string, number>();
    const allCats: MediaCategory[] = [];

    for (const pid of playlistIds) {
      const data = this.loadCatalog(pid);
      counts.epg += data.epgPrograms.length;
      for (const item of data.items) {
        if (hideAdult && item.isAdult) continue;
        counts[item.kind] += 1;
        const k = `${item.playlistId}:${item.kind}:${item.categoryId}`;
        catCountMap.set(k, (catCountMap.get(k) ?? 0) + 1);
      }
      for (const c of data.categories) {
        if (hideAdult && c.isAdult) continue;
        allCats.push(c);
      }
    }

    const categories: CategorySummary[] = allCats.map((c) => ({
      ...c,
      count: catCountMap.get(`${c.playlistId}:${c.kind}:${c.id}`) ?? 0
    }));

    return { counts, categories };
  }

  queryItems(
    playlistIds: string[],
    opts: {
      kind: ContentKind;
      categoryId?: string;
      categoryPlaylistId?: string;
      search?: string;
      sortBy?: MediaSortOrder;
      itemFilterMode?: GroupFilterMode;
      itemFilterKeys?: string[];
      hideAdult: boolean;
      offset?: number;
      limit?: number;
    }
  ): { total: number; items: MediaItem[] } {
    const q = (opts.search || '').trim().toLowerCase();
    const filterSet = opts.itemFilterKeys?.length ? new Set(opts.itemFilterKeys) : null;
    const filterMode: GroupFilterMode = opts.itemFilterMode === 'exclude' ? 'exclude' : 'include';
    const matched: MediaItem[] = [];

    for (const pid of playlistIds) {
      if (opts.categoryPlaylistId && opts.categoryPlaylistId !== pid) continue;
      const data = this.loadCatalog(pid);
      for (const item of data.items) {
        if (item.kind !== opts.kind) continue;
        if (opts.hideAdult && item.isAdult) continue;
        if (opts.categoryId && opts.categoryId !== '*' && item.categoryId !== opts.categoryId) continue;
        if (filterSet) {
          const matchesKey = filterSet.has(itemFilterKey(item));
          if (filterMode === 'include' ? !matchesKey : matchesKey) continue;
        }
        if (
          q &&
          !item.title.toLowerCase().includes(q) &&
          !item.categoryName.toLowerCase().includes(q)
        ) {
          continue;
        }
        matched.push(item);
      }
    }

    const sorted = opts.sortBy && opts.sortBy !== 'default' ? sortMediaItems(matched, opts.sortBy) : matched;
    const start = Math.max(0, opts.offset ?? 0);
    const lim = Math.min(2000, Math.max(1, opts.limit ?? 250));
    return {
      total: sorted.length,
      items: sorted.slice(start, start + lim)
    };
  }

  getEpgWindow(playlistIds: string[], channelIds: string[], startTs: number, endTs: number): EpgProgram[] {
    const chanSet = new Set(channelIds);
    const result: EpgProgram[] = [];
    for (const pid of playlistIds) {
      const data = this.loadCatalog(pid);
      for (const p of data.epgPrograms) {
        if (p.endTs < startTs || p.startTs > endTs) continue;
        if (chanSet.size === 0 || chanSet.has(p.channelId)) {
          result.push(p);
        }
        if (result.length >= 3000) return result;
      }
    }
    return result;
  }

  loadFavorites(): MediaItem[] {
    return this.readJson<MediaItem[]>('favorites.json', []);
  }

  toggleFavorite(item: MediaItem): MediaItem[] {
    const list = this.loadFavorites();
    const idx = list.findIndex((f) => f.playlistId === item.playlistId && f.id === item.id && f.kind === item.kind);
    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      list.unshift(item);
    }
    this.writeJson('favorites.json', list);
    return list;
  }

  loadContinueWatching(): ContinueWatchingEntry[] {
    return this.readJson<ContinueWatchingEntry[]>('continue_watching.json', []);
  }

  upsertContinueWatching(entry: ContinueWatchingEntry): ContinueWatchingEntry[] {
    const list = this.loadContinueWatching().filter((e) => e.key !== entry.key);
    list.unshift(entry);
    const bounded = list.slice(0, 40);
    this.writeJson('continue_watching.json', bounded);
    return bounded;
  }

  loadRecentlyWatched(): MediaItem[] {
    return this.readJson<MediaItem[]>('recently_watched.json', []);
  }

  recordRecentlyWatched(item: MediaItem): MediaItem[] {
    const list = this.loadRecentlyWatched().filter(
      (i) => !(i.playlistId === item.playlistId && i.id === item.id && i.kind === item.kind)
    );
    list.unshift(item);
    const bounded = list.slice(0, 30);
    this.writeJson('recently_watched.json', bounded);
    return bounded;
  }

  globalSearch(playlistIds: string[], query: string, hideAdult: boolean, limit = 60): SearchHit[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const hits: SearchHit[] = [];

    for (const pid of playlistIds) {
      const data = this.loadCatalog(pid);
      for (const item of data.items) {
        if (hits.length >= limit) return hits;
        if (hideAdult && item.isAdult) continue;
        if (
          item.title.toLowerCase().includes(q) ||
          item.categoryName.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q)
        ) {
          hits.push({
            kind: item.kind,
            playlistId: pid,
            title: item.title,
            subtitle: `${item.kind.toUpperCase()} • ${item.categoryName}`,
            item
          });
        }
      }
      for (const prog of data.epgPrograms) {
        if (hits.length >= limit) return hits;
        if (prog.title.toLowerCase().includes(q) || prog.description.toLowerCase().includes(q)) {
          const matchingCh = data.items.find(
            (i) => i.kind === 'live' && (i.epgChannelId === prog.channelId || i.id === prog.channelId)
          );
          hits.push({
            kind: 'epg',
            playlistId: pid,
            title: prog.title,
            subtitle: matchingCh ? `EPG on ${matchingCh.title}` : `Channel ${prog.channelId}`,
            item: matchingCh,
            program: prog
          });
        }
      }
    }
    return hits;
  }

  scanLocalLibrary(folders: string[]): LocalVideoFile[] {
    const found: LocalVideoFile[] = [];
    const walk = (dir: string, depth: number) => {
      if (depth > 3 || found.length >= 400 || !fs.existsSync(dir)) return;
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (found.length >= 400) break;
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          walk(full, depth + 1);
        } else {
          const ext = path.extname(ent.name).toLowerCase();
          if (!VIDEO_EXTS.has(ext)) continue;
          const stat = fs.statSync(full);
          found.push({
            id: full,
            title: path.basename(ent.name, ext),
            filePath: full,
            folder: dir,
            sizeMb: Math.round((stat.size / (1024 * 1024)) * 10) / 10,
            ext: ext.replace('.', '').toUpperCase()
          });
        }
      }
    };
    for (const f of folders) walk(f, 0);
    return found;
  }
}
