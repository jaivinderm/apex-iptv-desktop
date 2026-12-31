import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, session } from 'electron';
import { parseDirectStreams, parseM3uPlaylist } from '../core/m3uParser';
import { MpvIpcController, StreamRecorderManager } from '../core/mpvBridge';
import { StalkerSession } from '../core/stalkerClient';
import { ZeroStorage } from '../core/storage';
import { isBlockedAdHostname, LocalStreamProxy } from '../core/streamProxy';
import type {
  AppSettings,
  ContentKind,
  ContinueWatchingEntry,
  MediaItem,
  MediaSortOrder,
  PlaylistProfile,
  ResolvedStream,
  SeriesEpisode
} from '../core/types';
import { parseProviderInput } from '../core/urlSanitizer';
import { parseXmltv } from '../core/xmltvParser';
import { fetchXtreamSeriesEpisodes, syncXtreamCatalog } from '../core/xtreamClient';

const storage = new ZeroStorage();
const streamProxy = new LocalStreamProxy();
const mpvController = new MpvIpcController();
const recorder = new StreamRecorderManager();
const stalkerSessions = new Map<string, StalkerSession>();

let mainWindow: BrowserWindow | null = null;

function getTargetPlaylistIds(settings: AppSettings): string[] {
  const playlists = storage.loadPlaylists().filter((p) => p.enabled);
  const activeId = storage.getActivePlaylistId() || playlists[0]?.id || '';
  return settings.combinedPlaylistsView ? playlists.map((p) => p.id) : activeId ? [activeId] : [];
}

function getStalkerSession(profile: PlaylistProfile): StalkerSession {
  let session = stalkerSessions.get(profile.id);
  if (!session) {
    session = new StalkerSession(profile);
    stalkerSessions.set(profile.id, session);
  }
  return session;
}

function createWindow(): void {
  const iconPath = path.join(__dirname, '../../build/icon.png');
  mainWindow = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#070A10',
    title: 'Apex IPTV — Desktop',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  }
}

function registerHandlers(): void {
  ipcMain.handle('zero:bootstrap', () => {
    const settings = storage.loadSettings();
    streamProxy.setFfmpegPath(settings.ffmpegPath);
    return {
      settings,
      playlists: storage.loadPlaylists(),
      activePlaylistId: storage.getActivePlaylistId(),
      favorites: storage.loadFavorites(),
      continueWatching: storage.loadContinueWatching(),
      recentlyWatched: storage.loadRecentlyWatched()
    };
  });

  ipcMain.handle('zero:settings:save', (_ev, next: AppSettings) => {
    storage.saveSettings(next);
    streamProxy.setFfmpegPath(next.ffmpegPath);
    return next;
  });

  ipcMain.handle('zero:dialog:folder', async () => {
    const res = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
    return res.canceled || !res.filePaths.length ? null : res.filePaths[0];
  });

  ipcMain.handle('zero:dialog:file', async (_ev, filters: Array<{ name: string; extensions: string[] }>) => {
    const res = await dialog.showOpenDialog({ properties: ['openFile'], filters });
    return res.canceled || !res.filePaths.length ? null : res.filePaths[0];
  });

  ipcMain.handle('zero:playlist:save', (_ev, rawProfile: PlaylistProfile) => {
    const cleaned = parseProviderInput(rawProfile.serverUrl);
    const profile: PlaylistProfile = {
      ...rawProfile,
      serverUrl: fs.existsSync(rawProfile.serverUrl) ? rawProfile.serverUrl : cleaned.serverUrl,
      username: rawProfile.username.trim() || cleaned.username || '',
      password: rawProfile.password.trim() || cleaned.password || ''
    };
    const list = storage.loadPlaylists();
    const idx = list.findIndex((p) => p.id === profile.id);
    if (idx >= 0) list[idx] = profile;
    else list.push(profile);
    storage.savePlaylists(list);
    stalkerSessions.delete(profile.id);
    if (!storage.getActivePlaylistId()) {
      storage.setActivePlaylistId(profile.id);
    }
    return list;
  });

  ipcMain.handle('zero:playlist:delete', (_ev, id: string) => {
    const list = storage.loadPlaylists().filter((p) => p.id !== id);
    storage.savePlaylists(list);
    storage.deleteCatalog(id);
    stalkerSessions.delete(id);
    if (storage.getActivePlaylistId() === id) {
      storage.setActivePlaylistId(list[0]?.id || '');
    }
    return list;
  });

  ipcMain.handle('zero:playlist:active', (_ev, id: string) => {
    storage.setActivePlaylistId(id);
  });

  ipcMain.handle('zero:playlist:sync', async (_ev, id: string) => {
    const playlists = storage.loadPlaylists();
    const profile = playlists.find((p) => p.id === id);
    if (!profile) throw new Error('Playlist not found');

    let categoriesCount = 0;
    let itemsCount = 0;
    let epgCount = 0;

    if (profile.type === 'xtream') {
      const data = await syncXtreamCatalog(profile);
      storage.saveCatalog(profile.id, data);
      categoriesCount = data.categories.length;
      itemsCount = data.items.length;
      epgCount = data.epgPrograms.length;
    } else if (profile.type === 'stalker') {
      stalkerSessions.delete(profile.id);
      const data = await getStalkerSession(profile).syncCatalog();
      storage.saveCatalog(profile.id, data);
      categoriesCount = data.categories.length;
      itemsCount = data.items.length;
      epgCount = data.epgPrograms.length;
    } else if (profile.type === 'direct') {
      const parsed = parseDirectStreams(profile.id, profile.serverUrl, profile.userAgent);
      let epgPrograms = storage.loadCatalog(profile.id).epgPrograms;
      if (profile.epgUrl.trim()) {
        try {
          const epgRes = await fetch(profile.epgUrl.trim(), { signal: AbortSignal.timeout(25_000) });
          if (epgRes.ok) epgPrograms = parseXmltv(profile.id, await epgRes.text(), 60_000);
        } catch {
          // keep prior EPG if fetch fails
        }
      }
      storage.saveCatalog(profile.id, { ...parsed, epgPrograms });
      categoriesCount = parsed.categories.length;
      itemsCount = parsed.items.length;
      epgCount = epgPrograms.length;
    } else {
      const cleanUrl = fs.existsSync(profile.serverUrl)
        ? profile.serverUrl
        : parseProviderInput(profile.serverUrl).serverUrl;
      let rawText = '';
      if (fs.existsSync(cleanUrl)) {
        rawText = fs.readFileSync(cleanUrl, 'utf8');
      } else {
        const res = await fetch(cleanUrl, {
          headers: { 'User-Agent': profile.userAgent || 'VLC/3.0.20 LibVLC/3.0.20' },
          signal: AbortSignal.timeout(25_000)
        });
        if (!res.ok) throw new Error(`M3U HTTP ${res.status}`);
        rawText = await res.text();
      }
      const parsed = parseM3uPlaylist(profile.id, rawText, profile.userAgent);
      let epgPrograms = storage.loadCatalog(profile.id).epgPrograms;
      if (profile.epgUrl.trim()) {
        try {
          const epgRes = await fetch(profile.epgUrl.trim(), { signal: AbortSignal.timeout(25_000) });
          if (epgRes.ok) epgPrograms = parseXmltv(profile.id, await epgRes.text(), 60_000);
        } catch {
          // keep prior EPG if fetch fails
        }
      }
      storage.saveCatalog(profile.id, { ...parsed, epgPrograms });
      categoriesCount = parsed.categories.length;
      itemsCount = parsed.items.length;
      epgCount = epgPrograms.length;
    }

    const updated = playlists.map((p) => (p.id === id ? { ...p, lastSyncedAt: Date.now() } : p));
    storage.savePlaylists(updated);
    return { categoriesCount, itemsCount, epgCount };
  });

  ipcMain.handle('zero:catalog:summary', () => {
    const settings = storage.loadSettings();
    return storage.getCatalogSummary(getTargetPlaylistIds(settings), settings.hideAdultContent);
  });

  ipcMain.handle(
    'zero:catalog:query',
    (
      _ev,
      opts: {
        kind: ContentKind;
        categoryId?: string;
        categoryPlaylistId?: string;
        search?: string;
        sortBy?: MediaSortOrder;
        itemFilterMode?: 'include' | 'exclude';
        itemFilterKeys?: string[];
        offset?: number;
        limit?: number;
      }
    ) => {
      const settings = storage.loadSettings();
      return storage.queryItems(getTargetPlaylistIds(settings), {
        ...opts,
        hideAdult: settings.hideAdultContent
      });
    }
  );

  ipcMain.handle('zero:epg:window', (_ev, channelIds: string[], startTs: number, endTs: number) => {
    const settings = storage.loadSettings();
    return storage.getEpgWindow(getTargetPlaylistIds(settings), channelIds, startTs, endTs);
  });

  ipcMain.handle('zero:series:episodes', async (_ev, item: MediaItem) => {
    const profile = storage.loadPlaylists().find((p) => p.id === item.playlistId);
    if (!profile) return [];
    if (profile.type === 'xtream') return fetchXtreamSeriesEpisodes(profile, item.id);
    if (profile.type === 'stalker') return getStalkerSession(profile).fetchSeriesEpisodes(item);
    return [];
  });

  ipcMain.handle('zero:stream:resolve', async (_ev, item: MediaItem, episode?: SeriesEpisode): Promise<ResolvedStream> => {
    if (item.playlistId === 'local') {
      const fileUrl = pathToFileURL(item.streamUrl).toString();
      const registered = streamProxy.registerStream(item.streamUrl, {});
      return {
        url: item.streamUrl,
        proxyUrl: fileUrl,
        transcodeUrl: registered.transcodeUrl,
        title: item.title,
        subtitle: 'Local Library',
        isLive: false,
        headers: {},
        item,
        episode
      };
    }

    const profile = storage.loadPlaylists().find((p) => p.id === item.playlistId);
    const settings = storage.loadSettings();
    let targetUrl = episode?.cmd || item.streamUrl;
    let headers: Record<string, string> = { ...(item.headers || {}) };

    if (profile?.type === 'stalker') {
      const link = await getStalkerSession(profile).createPlayableLink(item, episode);
      targetUrl = link.url;
      headers = link.headers;
    } else if (profile?.type === 'xtream' && item.kind === 'live' && !episode) {
      const parsedUrl = parseProviderInput(profile.serverUrl);
      const u = (profile.username || parsedUrl.username || '').trim();
      const p = (profile.password || parsedUrl.password || '').trim();
      const origin = new URL(parsedUrl.serverUrl).origin;
      const ext = settings.xtreamOutput === 'ts' ? 'ts' : 'm3u8';
      targetUrl = `${origin}/live/${u}/${p}/${item.id}.${ext}`;
    }

    const registered = /^(?:https?|rtsp|rtmp|udp|mms):\/\//i.test(targetUrl)
      ? streamProxy.registerStream(targetUrl, headers)
      : { proxyUrl: targetUrl, transcodeUrl: targetUrl };

    return {
      url: targetUrl,
      proxyUrl: registered.proxyUrl,
      transcodeUrl: registered.transcodeUrl,
      title: episode ? `${item.title} — ${episode.title}` : item.title,
      subtitle: profile?.name || item.categoryName,
      isLive: item.kind === 'live',
      headers,
      item,
      episode
    };
  });

  ipcMain.handle('zero:fav:toggle', (_ev, item: MediaItem) => storage.toggleFavorite(item));
  ipcMain.handle('zero:cw:upsert', (_ev, entry: ContinueWatchingEntry) => storage.upsertContinueWatching(entry));
  ipcMain.handle('zero:recent:add', (_ev, item: MediaItem) => storage.recordRecentlyWatched(item));

  ipcMain.handle('zero:search', (_ev, query: string) => {
    const settings = storage.loadSettings();
    return storage.globalSearch(getTargetPlaylistIds(settings), query, settings.hideAdultContent);
  });

  ipcMain.handle('zero:local:scan', (_ev, folders: string[]) => storage.scanLocalLibrary(folders));

  ipcMain.handle('zero:mpv:launch', async (_ev, stream: ResolvedStream) => {
    const s = storage.loadSettings();
    await mpvController.launch(s.mpvPath, stream.url, stream.title, stream.headers, s.mpvVideo);
  });

  ipcMain.handle('zero:mpv:cmd', async (_ev, cmd: unknown[]) => mpvController.sendCommand(cmd));
  ipcMain.handle('zero:mpv:stop', () => mpvController.stop());

  ipcMain.handle('zero:rec:start', (_ev, title: string, url: string, headers: Record<string, string>) => {
    const s = storage.loadSettings();
    return recorder.startRecording(s.ffmpegPath, s.recordingsDir, title, url, headers);
  });

  ipcMain.handle('zero:rec:stop', (_ev, id: string) => recorder.stopRecording(id));

  ipcMain.handle('zero:rec:list', () => {
    const s = storage.loadSettings();
    return recorder.listRecordings(s.recordingsDir);
  });

  ipcMain.handle('zero:epg:xmltvFile', (_ev, playlistId: string, filePath: string) => {
    const xml = fs.readFileSync(filePath, 'utf8');
    const programs = parseXmltv(playlistId, xml, 60_000);
    const existing = storage.loadCatalog(playlistId);
    storage.saveCatalog(playlistId, { ...existing, epgPrograms: programs });
    return programs.length;
  });
}

app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    try {
      const parsed = new URL(details.url);
      if (isBlockedAdHostname(parsed.hostname)) {
        callback({ cancel: true });
        return;
      }
    } catch {
      // ignore malformed URL
    }
    callback({ cancel: false });
  });
  await streamProxy.start();
  registerHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  mpvController.stop();
  streamProxy.stop();
  if (process.platform !== 'darwin') app.quit();
});
