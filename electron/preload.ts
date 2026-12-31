import { contextBridge, ipcRenderer } from 'electron';
import type { CatalogSummary } from '../core/storage';
import type {
  AppSettings,
  ContentKind,
  ContinueWatchingEntry,
  EpgProgram,
  LocalVideoFile,
  MediaItem,
  MediaSortOrder,
  PlaylistProfile,
  RecordingEntry,
  ResolvedStream,
  SearchHit,
  SeriesEpisode
} from '../core/types';

export interface ZeroDesktopApi {
  getBootstrap: () => Promise<{
    settings: AppSettings;
    playlists: PlaylistProfile[];
    activePlaylistId: string;
    favorites: MediaItem[];
    continueWatching: ContinueWatchingEntry[];
    recentlyWatched: MediaItem[];
  }>;
  saveSettings: (settings: AppSettings) => Promise<AppSettings>;
  pickFolder: () => Promise<string | null>;
  pickFile: (filters: Array<{ name: string; extensions: string[] }>) => Promise<string | null>;
  savePlaylist: (profile: PlaylistProfile) => Promise<PlaylistProfile[]>;
  deletePlaylist: (id: string) => Promise<PlaylistProfile[]>;
  setActivePlaylist: (id: string) => Promise<void>;
  syncPlaylist: (id: string) => Promise<{ categoriesCount: number; itemsCount: number; epgCount: number }>;
  getCatalogSummary: () => Promise<CatalogSummary>;
  queryItems: (opts: {
    kind: ContentKind;
    categoryId?: string;
    categoryPlaylistId?: string;
    search?: string;
    sortBy?: MediaSortOrder;
    itemFilterMode?: 'include' | 'exclude';
    itemFilterKeys?: string[];
    offset?: number;
    limit?: number;
  }) => Promise<{ total: number; items: MediaItem[] }>;
  getEpgWindow: (channelIds: string[], startTs: number, endTs: number) => Promise<EpgProgram[]>;
  getSeriesEpisodes: (item: MediaItem) => Promise<SeriesEpisode[]>;
  resolveStream: (item: MediaItem, episode?: SeriesEpisode) => Promise<ResolvedStream>;
  toggleFavorite: (item: MediaItem) => Promise<MediaItem[]>;
  upsertContinueWatching: (entry: ContinueWatchingEntry) => Promise<ContinueWatchingEntry[]>;
  recordRecentlyWatched: (item: MediaItem) => Promise<MediaItem[]>;
  globalSearch: (query: string) => Promise<SearchHit[]>;
  scanLocalLibrary: (folders: string[]) => Promise<LocalVideoFile[]>;
  launchMpv: (stream: ResolvedStream) => Promise<void>;
  mpvCommand: (command: unknown[]) => Promise<void>;
  stopMpv: () => Promise<void>;
  startRecording: (title: string, streamUrl: string, headers: Record<string, string>) => Promise<RecordingEntry>;
  stopRecording: (id: string) => Promise<boolean>;
  listRecordings: () => Promise<RecordingEntry[]>;
  importXmltvFile: (playlistId: string, filePath: string) => Promise<number>;
}

contextBridge.exposeInMainWorld('zeroApi', {
  getBootstrap: () => ipcRenderer.invoke('zero:bootstrap'),
  saveSettings: (s) => ipcRenderer.invoke('zero:settings:save', s),
  pickFolder: () => ipcRenderer.invoke('zero:dialog:folder'),
  pickFile: (f) => ipcRenderer.invoke('zero:dialog:file', f),
  savePlaylist: (p) => ipcRenderer.invoke('zero:playlist:save', p),
  deletePlaylist: (id) => ipcRenderer.invoke('zero:playlist:delete', id),
  setActivePlaylist: (id) => ipcRenderer.invoke('zero:playlist:active', id),
  syncPlaylist: (id) => ipcRenderer.invoke('zero:playlist:sync', id),
  getCatalogSummary: () => ipcRenderer.invoke('zero:catalog:summary'),
  queryItems: (opts) => ipcRenderer.invoke('zero:catalog:query', opts),
  getEpgWindow: (channelIds, startTs, endTs) =>
    ipcRenderer.invoke('zero:epg:window', channelIds, startTs, endTs),
  getSeriesEpisodes: (item) => ipcRenderer.invoke('zero:series:episodes', item),
  resolveStream: (item, ep) => ipcRenderer.invoke('zero:stream:resolve', item, ep),
  toggleFavorite: (item) => ipcRenderer.invoke('zero:fav:toggle', item),
  upsertContinueWatching: (entry) => ipcRenderer.invoke('zero:cw:upsert', entry),
  recordRecentlyWatched: (item) => ipcRenderer.invoke('zero:recent:add', item),
  globalSearch: (q) => ipcRenderer.invoke('zero:search', q),
  scanLocalLibrary: (folders) => ipcRenderer.invoke('zero:local:scan', folders),
  launchMpv: (stream) => ipcRenderer.invoke('zero:mpv:launch', stream),
  mpvCommand: (cmd) => ipcRenderer.invoke('zero:mpv:cmd', cmd),
  stopMpv: () => ipcRenderer.invoke('zero:mpv:stop'),
  startRecording: (title, url, headers) => ipcRenderer.invoke('zero:rec:start', title, url, headers),
  stopRecording: (id) => ipcRenderer.invoke('zero:rec:stop', id),
  listRecordings: () => ipcRenderer.invoke('zero:rec:list'),
  importXmltvFile: (pid, fp) => ipcRenderer.invoke('zero:epg:xmltvFile', pid, fp)
} satisfies ZeroDesktopApi);
