import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  Disc,
  ExternalLink,
  Film,
  Filter,
  FolderOpen,
  Grid2x2,
  Heart,
  ListMusic,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SkipBack,
  SkipForward,
  Square,
  Tv,
  Video,
  Volume2,
  VolumeX,
  Wrench,
  X
} from 'lucide-react';
import {
  categoryFilterKey,
  filterCategoriesByQuery,
  filterCategoriesBySelection,
  filterItemsByQuery,
  filterItemsBySelection,
  groupFilterKindLabel,
  itemFilterKey,
  itemFilterScopeKey,
  sortMediaItems,
  type GroupFilterMode
} from '../core/mediaUtils';
import type { CatalogSummary, CategorySummary } from '../core/storage';
import type {
  AppSettings,
  BufferProfile,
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
  SeriesEpisode,
  ThemeName
} from '../core/types';
import type { ZeroDesktopApi } from '../electron/preload';
import { EpgGuideView } from './components/EpgGuideView';
import { MultiViewGrid } from './components/MultiViewGrid';
import { PlaylistsView } from './components/PlaylistsView';
import { IPZ_THEMES, SettingsView } from './components/SettingsView';
import { VideoSurface } from './components/VideoSurface';

declare global {
  interface Window {
    zeroApi: ZeroDesktopApi;
  }
}

type TopTab = 'live' | 'epg' | 'vod' | 'series' | 'multiscreen' | 'recordings' | 'local' | 'playlists' | 'settings';

export const App: React.FC = () => {
  const [tab, setTab] = useState<TopTab>('live');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [playlists, setPlaylists] = useState<PlaylistProfile[]>([]);
  const [activePlaylistId, setActivePlaylistId] = useState('');
  const [syncingId, setSyncingId] = useState('');

  const [summary, setSummary] = useState<CatalogSummary>({
    counts: { live: 0, vod: 0, series: 0, epg: 0 },
    categories: []
  });

  // Paginated active browse slice
  const [selectedCategory, setSelectedCategory] = useState<{ id: string; playlistId?: string }>({ id: '*' });
  const [specialFilter, setSpecialFilter] = useState<'none' | 'favorites' | 'recent' | 'continue'>('none');
  const [browseSearch, setBrowseSearch] = useState('');
  const [browseResult, setBrowseResult] = useState<{ total: number; items: MediaItem[] }>({ total: 0, items: [] });
  const [browseLimit, setBrowseLimit] = useState(250);
  const [sortOrderByKind, setSortOrderByKind] = useState<Record<'vod' | 'series', MediaSortOrder>>({
    vod: 'default',
    series: 'default'
  });

  // Selectable Group Filters per tab (saved locally)
  const [groupFilterByKind, setGroupFilterByKind] = useState<
    Record<ContentKind, { mode: GroupFilterMode; keys: string[] }>
  >(() => {
    try {
      const raw = localStorage.getItem('zero_desktop_group_filters');
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore malformed saved filter
    }
    return {
      live: { mode: 'include', keys: [] },
      vod: { mode: 'include', keys: [] },
      series: { mode: 'include', keys: [] }
    };
  });
  const [filterModalKind, setFilterModalKind] = useState<ContentKind | null>(null);
  const [filterModalSearch, setFilterModalSearch] = useState('');
  const [draftFilterKeys, setDraftFilterKeys] = useState<Set<string>>(new Set());
  const [draftFilterMode, setDraftFilterMode] = useState<GroupFilterMode>('include');

  // Selectable Channel / Media Item Filters per group (saved locally)
  const [itemFilterByScope, setItemFilterByScope] = useState<
    Record<string, { mode: GroupFilterMode; keys: string[] }>
  >(() => {
    try {
      const raw = localStorage.getItem('zero_desktop_item_filters_v2');
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore malformed saved filter
    }
    return {};
  });
  const [itemFilterModalKind, setItemFilterModalKind] = useState<ContentKind | null>(null);
  const [itemFilterModalScope, setItemFilterModalScope] = useState<string>('');
  const [itemFilterModalSearch, setItemFilterModalSearch] = useState('');
  const [itemFilterModalPool, setItemFilterModalPool] = useState<MediaItem[]>([]);
  const [draftItemFilterKeys, setDraftItemFilterKeys] = useState<Set<string>>(new Set());
  const [draftItemFilterMode, setDraftItemFilterMode] = useState<GroupFilterMode>('include');

  const [epgPrograms, setEpgPrograms] = useState<EpgProgram[]>([]);
  const [favorites, setFavorites] = useState<MediaItem[]>([]);
  const [continueWatching, setContinueWatching] = useState<ContinueWatchingEntry[]>([]);
  const [recentlyWatched, setRecentlyWatched] = useState<MediaItem[]>([]);

  // Inline / Theatre Video Player State
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [currentStream, setCurrentStream] = useState<ResolvedStream | null>(null);
  const [playerExpanded, setPlayerExpanded] = useState(false);
  const [osdVisible, setOsdVisible] = useState(true);
  const osdTimerRef = useRef<number | null>(null);
  const [forceCompat, setForceCompat] = useState(false);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.95);
  const [playerStatusNote, setPlayerStatusNote] = useState('Select a channel to play');
  const [posSec, setPosSec] = useState(0);
  const [durSec, setDurSec] = useState(0);
  const [resumePosSec, setResumePosSec] = useState(0);
  const [activeRecording, setActiveRecording] = useState<RecordingEntry | null>(null);

  // Series Drawer
  const [openSeriesItem, setOpenSeriesItem] = useState<MediaItem | null>(null);
  const [episodes, setEpisodes] = useState<SeriesEpisode[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);

  // Local Library & Recordings
  const [localFiles, setLocalFiles] = useState<LocalVideoFile[]>([]);
  const [recordings, setRecordings] = useState<RecordingEntry[]>([]);

  // Global search
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [toastMsg, setToastMsg] = useState('');
  const notify = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((prev) => (prev === msg ? '' : prev)), 4500);
  };

  const applyDocumentTheme = (theme: ThemeName) => {
    document.documentElement.classList.add('dark');
    document.documentElement.setAttribute('data-theme', theme);
  };

  const refreshSummaryAndEpg = useCallback(async () => {
    const sum = await window.zeroApi.getCatalogSummary();
    setSummary(sum);
    const now = Math.floor(Date.now() / 1000);
    const epg = await window.zeroApi.getEpgWindow([], now - 3600, now + 4 * 3600);
    setEpgPrograms(epg);
  }, []);

  useEffect(() => {
    void (async () => {
      const boot = await window.zeroApi.getBootstrap();
      setSettings(boot.settings);
      applyDocumentTheme(boot.settings.theme);
      setPlaylists(boot.playlists);
      setActivePlaylistId(boot.activePlaylistId);
      setFavorites(boot.favorites);
      setContinueWatching(boot.continueWatching);
      setRecentlyWatched(boot.recentlyWatched);
      await refreshSummaryAndEpg();
      if (boot.playlists.length === 0) setTab('playlists');
    })();
  }, [refreshSummaryAndEpg]);

  useEffect(() => {
    if (settings) applyDocumentTheme(settings.theme);
  }, [settings?.theme]);

  useEffect(() => {
    try {
      localStorage.setItem('zero_desktop_group_filters', JSON.stringify(groupFilterByKind));
    } catch {
      // ignore storage quota errors
    }
  }, [groupFilterByKind]);

  useEffect(() => {
    try {
      localStorage.setItem('zero_desktop_item_filters_v2', JSON.stringify(itemFilterByScope));
    } catch {
      // ignore storage quota errors
    }
  }, [itemFilterByScope]);

  const wakeOsd = useCallback(() => {
    setOsdVisible(true);
    if (osdTimerRef.current !== null) {
      window.clearTimeout(osdTimerRef.current);
      osdTimerRef.current = null;
    }
    if (playerExpanded) {
      osdTimerRef.current = window.setTimeout(() => {
        setOsdVisible(false);
      }, 5000);
    }
  }, [playerExpanded]);

  useEffect(() => {
    wakeOsd();
    return () => {
      if (osdTimerRef.current !== null) {
        window.clearTimeout(osdTimerRef.current);
        osdTimerRef.current = null;
      }
    };
  }, [playerExpanded, currentStream?.url, wakeOsd]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (playerExpanded && currentStream) {
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          zapChannel(-1);
          wakeOsd();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          zapChannel(+1);
          wakeOsd();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setPlayerExpanded(false);
        } else {
          wakeOsd();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchHits([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearchHits(await window.zeroApi.globalSearch(searchQuery));
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Query paginated slice whenever tab/category/search/summary changes
  useEffect(() => {
    if (tab !== 'live' && tab !== 'vod' && tab !== 'series' && tab !== 'epg' && tab !== 'multiscreen') return;
    const hideAdult = settings?.hideAdultContent ?? true;
    const q = browseSearch.trim().toLowerCase();

    const kind: ContentKind = tab === 'vod' ? 'vod' : tab === 'series' ? 'series' : 'live';
    const scopeKey = itemFilterScopeKey(kind, selectedCategory, specialFilter);
    const activeItemCfg = itemFilterByScope[scopeKey] || { mode: 'include' as GroupFilterMode, keys: [] };

    if (specialFilter !== 'none') {
      const source =
        specialFilter === 'favorites'
          ? favorites
          : specialFilter === 'recent'
            ? recentlyWatched
            : continueWatching.map((c) => c.item);
      const baseFiltered = source.filter(
        (i) => (!hideAdult || !i.isAdult) && (!q || i.title.toLowerCase().includes(q))
      );
      const filtered = filterItemsBySelection(
        baseFiltered,
        new Set(activeItemCfg.keys),
        activeItemCfg.mode
      );
      const sortBy = tab === 'vod' || tab === 'series' ? sortOrderByKind[tab] : 'default';
      setBrowseResult({ total: filtered.length, items: sortMediaItems(filtered, sortBy) });
      return;
    }

    const sortBy: MediaSortOrder = tab === 'vod' || tab === 'series' ? sortOrderByKind[tab] : 'default';
    void window.zeroApi
      .queryItems({
        kind,
        categoryId: selectedCategory.id,
        categoryPlaylistId: selectedCategory.playlistId,
        search: browseSearch,
        sortBy,
        itemFilterMode: activeItemCfg.mode,
        itemFilterKeys: activeItemCfg.keys,
        offset: 0,
        limit: browseLimit
      })
      .then(setBrowseResult);
  }, [tab, selectedCategory, specialFilter, browseSearch, browseLimit, sortOrderByKind, itemFilterByScope, summary, favorites, recentlyWatched, continueWatching, settings?.hideAdultContent]);

  useEffect(() => {
    if (tab === 'recordings') {
      void window.zeroApi.listRecordings().then(setRecordings);
    } else if (tab === 'local' && settings?.localLibraryFolders.length) {
      void window.zeroApi.scanLocalLibrary(settings.localLibraryFolders).then(setLocalFiles);
    }
  }, [tab, settings]);

  const activeKind: ContentKind = tab === 'vod' ? 'vod' : tab === 'series' ? 'series' : 'live';
  const activeCategories = useMemo<CategorySummary[]>(() => {
    return summary.categories.filter((c) => c.kind === activeKind);
  }, [summary.categories, activeKind]);

  const activeFilterConfig = groupFilterByKind[activeKind];
  const activeItemScopeKey = itemFilterScopeKey(activeKind, selectedCategory, specialFilter);
  const activeItemFilterConfig = itemFilterByScope[activeItemScopeKey] || { mode: 'include' as GroupFilterMode, keys: [] };
  const visibleCategories = useMemo<CategorySummary[]>(() => {
    return filterCategoriesBySelection(
      activeCategories,
      new Set(activeFilterConfig.keys),
      activeFilterConfig.mode
    );
  }, [activeCategories, activeFilterConfig]);

  const openGroupFilterModal = (kind: ContentKind) => {
    const cfg = groupFilterByKind[kind];
    setFilterModalSearch('');
    setDraftFilterKeys(new Set(cfg.keys));
    setDraftFilterMode(cfg.mode);
    setFilterModalKind(kind);
  };

  const openItemFilterModal = async (kind: ContentKind) => {
    const scopeKey = itemFilterScopeKey(kind, selectedCategory, specialFilter);
    const cfg = itemFilterByScope[scopeKey] || { mode: 'include' as GroupFilterMode, keys: [] };
    setItemFilterModalSearch('');
    setItemFilterModalScope(scopeKey);
    setDraftItemFilterKeys(new Set(cfg.keys));
    setDraftItemFilterMode(cfg.mode);
    if (specialFilter !== 'none') {
      const source =
        specialFilter === 'favorites'
          ? favorites
          : specialFilter === 'recent'
            ? recentlyWatched
            : continueWatching.map((c) => c.item);
      setItemFilterModalPool(source);
      setItemFilterModalKind(kind);
      return;
    }
    const res = await window.zeroApi.queryItems({
      kind,
      categoryId: selectedCategory.id,
      categoryPlaylistId: selectedCategory.playlistId,
      search: browseSearch,
      sortBy: kind === 'vod' || kind === 'series' ? sortOrderByKind[kind] : 'default',
      offset: 0,
      limit: 2000
    });
    setItemFilterModalPool(res.items);
    setItemFilterModalKind(kind);
  };

  const nowSec = Math.floor(Date.now() / 1000);
  const currentProgramByChannel = useMemo(() => {
    const map = new Map<string, EpgProgram>();
    for (const p of epgPrograms) {
      if (p.startTs <= nowSec && p.endTs >= nowSec) map.set(p.channelId, p);
    }
    return map;
  }, [epgPrograms, nowSec]);

  const playResolved = async (item: MediaItem, episode?: SeriesEpisode, startSec = 0) => {
    try {
      setPlayerStatusNote(`Tuning ${item.title}...`);
      const resolved = await window.zeroApi.resolveStream(item, episode);
      setRecentlyWatched(await window.zeroApi.recordRecentlyWatched(item));

      if (settings?.engine === 'mpv') {
        await window.zeroApi.launchMpv(resolved);
        notify(`Launched in MPV: ${resolved.title}`);
        return;
      }

      setForceCompat(false);
      setPaused(false);
      setResumePosSec(startSec);
      setCurrentStream(resolved);
    } catch (err) {
      const msg = (err as Error).message;
      setPlayerStatusNote(`Playback error: ${msg}`);
      notify(`Playback error: ${msg}`);
    }
  };

  const handleOpenItem = async (item: MediaItem) => {
    if (item.kind === 'series' || item.isSeriesContainer) {
      setOpenSeriesItem(item);
      setLoadingEpisodes(true);
      try {
        setEpisodes(await window.zeroApi.getSeriesEpisodes(item));
      } finally {
        setLoadingEpisodes(false);
      }
      return;
    }
    if (item.kind === 'vod') {
      setPlayerExpanded(true);
    }
    await playResolved(item);
  };

  const zapChannel = (delta: number) => {
    if (!currentStream || browseResult.items.length === 0) return;
    const idx = browseResult.items.findIndex(
      (c) => c.playlistId === currentStream.item.playlistId && c.id === currentStream.item.id
    );
    const nextIdx =
      idx === -1 ? 0 : (idx + delta + browseResult.items.length) % browseResult.items.length;
    void playResolved(browseResult.items[nextIdx]);
  };

  const isFav = (item: MediaItem) =>
    favorites.some((f) => f.playlistId === item.playlistId && f.id === item.id && f.kind === item.kind);

  const handleSyncPlaylist = async (id: string) => {
    setSyncingId(id);
    try {
      const stats = await window.zeroApi.syncPlaylist(id);
      const boot = await window.zeroApi.getBootstrap();
      setPlaylists(boot.playlists);
      setActivePlaylistId(boot.activePlaylistId);
      await refreshSummaryAndEpg();
      notify(`Synced ${stats.itemsCount.toLocaleString()} channels/VOD (${stats.epgCount.toLocaleString()} EPG)`);
    } catch (err) {
      notify(`Sync failed: ${(err as Error).message}`);
    } finally {
      setSyncingId('');
    }
  };

  const togglePlayPause = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play();
      setPaused(false);
    } else {
      v.pause();
      setPaused(true);
    }
  };

  const fmtTime = (sec: number) => {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const focusedLiveProgram = currentStream
    ? currentProgramByChannel.get(currentStream.item.epgChannelId || currentStream.item.id) ||
      currentProgramByChannel.get(currentStream.item.id)
    : undefined;

  return (
    <div className="ipz-shell">
      {/* Top Bar Chrome matching IPTV Player Zero */}
      <header className="ipz-topbar">
        <div className="ipz-brand-group">
          <div className="ipz-logo-badge">
            <Tv size={16} />
          </div>
          <span className="ipz-brand-title">Apex</span>
          <span className="ipz-brand-pill">IPTV</span>
          <select
            className="ipz-playlist-select"
            value={activePlaylistId}
            onChange={async (e) => {
              const id = e.target.value;
              setActivePlaylistId(id);
              await window.zeroApi.setActivePlaylist(id);
              setSelectedCategory({ id: '*' });
              setSpecialFilter('none');
              await refreshSummaryAndEpg();
            }}
          >
            {playlists.length === 0 && <option value="">No playlist</option>}
            {playlists.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <nav className="ipz-top-tabs">
          {(
            [
              ['live', `Live`, summary.counts.live, Tv],
              ['epg', `Guide`, summary.counts.epg, Calendar],
              ['vod', `Movies`, summary.counts.vod, Film],
              ['series', `Series`, summary.counts.series, Video],
              ['multiscreen', `Multi-Screen`, null, Grid2x2],
              ['recordings', `Recordings`, null, Disc],
              ['local', `Library`, null, FolderOpen]
            ] as const
          ).map(([id, label, count, Icon]) => (
            <button
              key={id}
              className={`ipz-tab ${tab === id ? 'active' : ''}`}
              onClick={() => {
                setTab(id);
                setSelectedCategory({ id: '*' });
                setSpecialFilter('none');
                setBrowseSearch('');
                setBrowseLimit(250);
              }}
            >
              <Icon size={14} />
              <span>{label}</span>
              {typeof count === 'number' && count > 0 && <span className="ipz-tab-count">{count}</span>}
            </button>
          ))}
        </nav>

        <div className="ipz-top-actions">
          <div className="ipz-global-search">
            <Search size={14} className="muted" />
            <input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search... (Ctrl+K)"
            />
            {searchHits.length > 0 && (
              <div className="search-dropdown">
                {searchHits.map((hit, idx) => (
                  <button
                    key={`${hit.playlistId}-${idx}`}
                    className="search-hit-row"
                    onClick={() => {
                      setSearchQuery('');
                      setSearchHits([]);
                      if (hit.item) void handleOpenItem(hit.item);
                    }}
                  >
                    <strong>{hit.title}</strong>
                    <span className="muted small">{hit.subtitle}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {settings && (
            <select
              className="ipz-theme-select"
              value={settings.theme}
              title="Switch Theme"
              onChange={async (e) => {
                const next = await window.zeroApi.saveSettings({
                  ...settings,
                  theme: e.target.value as ThemeName
                });
                setSettings(next);
              }}
            >
              {IPZ_THEMES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label.split(' ')[0]}
                </option>
              ))}
            </select>
          )}

          <button
            className={`btn btn-sm ${tab === 'playlists' ? 'btn-primary' : ''}`}
            onClick={() => setTab('playlists')}
          >
            <ListMusic size={13} /> Playlists
          </button>

          {activePlaylistId && (
            <button
              className="icon-btn"
              disabled={syncingId === activePlaylistId}
              onClick={() => void handleSyncPlaylist(activePlaylistId)}
              title="Sync Active Playlist"
            >
              <RefreshCw size={15} className={syncingId === activePlaylistId ? 'spin' : ''} />
            </button>
          )}

          <button
            className={`icon-btn ${tab === 'settings' ? 'active-icon' : ''}`}
            onClick={() => setTab('settings')}
            title="Settings"
          >
            <Settings size={16} />
          </button>
        </div>
      </header>

      {toastMsg && <div className="toast-pill">{toastMsg}</div>}

      {/* Main Content Area */}
      <div className="ipz-main">
        {/* REAL IPTV PLAYER ZERO 3-PANE LIVE GUIDE + INLINE STAGE */}
        {tab === 'live' && (
          <div className="ipz-guide-layout">
            {/* Pane 1: Categories Sidebar */}
            <aside className="ipz-pane-cats">
              <div className="ipz-pane-header">
                <span>Groups ({visibleCategories.length})</span>
                <button
                  className={`btn btn-xs ${activeFilterConfig.keys.length > 0 ? 'btn-primary' : ''}`}
                  onClick={() => openGroupFilterModal('live')}
                  title="Select which groups to show"
                >
                  <Filter size={11} /> {activeFilterConfig.keys.length > 0 ? `Filter (${activeFilterConfig.keys.length})` : 'Filter'}
                </button>
              </div>
              <div className="ipz-scroll">
                {(activeFilterConfig.keys.length === 0 || activeFilterConfig.mode === 'exclude') && (
                  <button
                    className={`ipz-cat-item ${specialFilter === 'none' && selectedCategory.id === '*' ? 'active' : ''}`}
                    onClick={() => {
                      setSpecialFilter('none');
                      setSelectedCategory({ id: '*' });
                    }}
                  >
                    <span className="truncate">All Channels</span>
                    <span className="ipz-count">{summary.counts.live}</span>
                  </button>
                )}
                <button
                  className={`ipz-cat-item ${specialFilter === 'favorites' ? 'active' : ''}`}
                  onClick={() => setSpecialFilter('favorites')}
                >
                  <span className="truncate">Favorites</span>
                  <span className="ipz-count">{favorites.length}</span>
                </button>
                <button
                  className={`ipz-cat-item ${specialFilter === 'recent' ? 'active' : ''}`}
                  onClick={() => setSpecialFilter('recent')}
                >
                  <span className="truncate">Recently Watched</span>
                  <span className="ipz-count">{recentlyWatched.length}</span>
                </button>

                <div className="ipz-cat-sep" />

                {visibleCategories.map((c) => {
                  const active = specialFilter === 'none' && selectedCategory.id === c.id && selectedCategory.playlistId === c.playlistId;
                  return (
                    <button
                      key={`${c.playlistId}:${c.id}`}
                      className={`ipz-cat-item ${active ? 'active' : ''}`}
                      onClick={() => {
                        setSpecialFilter('none');
                        setSelectedCategory({ id: c.id, playlistId: c.playlistId });
                        setBrowseLimit(250);
                      }}
                    >
                      <span className="truncate">{c.title}</span>
                      <span className="ipz-count">{c.count}</span>
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* Pane 2: Channels List */}
            <section className="ipz-pane-channels">
              <div className="ipz-pane-header">
                <span>Channels ({browseResult.total.toLocaleString()})</span>
                <button
                  className={`btn btn-xs ${activeItemFilterConfig.keys.length > 0 ? 'btn-primary' : ''}`}
                  onClick={() => void openItemFilterModal('live')}
                  title="Select which channels to show"
                >
                  <Filter size={11} />{' '}
                  {activeItemFilterConfig.keys.length > 0
                    ? `Filter (${activeItemFilterConfig.keys.length})`
                    : 'Filter'}
                </button>
              </div>
              <div className="ipz-ch-search-bar">
                <Search size={13} className="muted" />
                <input
                  value={browseSearch}
                  onChange={(e) => setBrowseSearch(e.target.value)}
                  placeholder={`Search (${browseResult.total.toLocaleString()})...`}
                />
              </div>

              <div className="ipz-scroll">
                {browseResult.items.length === 0 && (
                  <div className="empty-pane-note">
                    {playlists.length === 0
                      ? 'Add a playlist in the Playlists tab to load channels.'
                      : 'No channels match this category or search filter.'}
                  </div>
                )}

                {browseResult.items.map((item) => {
                  const isPlayingThis =
                    currentStream?.item.playlistId === item.playlistId && currentStream?.item.id === item.id;
                  const prog = currentProgramByChannel.get(item.epgChannelId || item.id) || currentProgramByChannel.get(item.id);
                  const fav = isFav(item);
                  const pct =
                    prog && prog.endTs > prog.startTs
                      ? Math.min(100, Math.max(0, ((nowSec - prog.startTs) / (prog.endTs - prog.startTs)) * 100))
                      : 0;

                  return (
                    <div
                      key={`${item.playlistId}-${item.kind}-${item.id}`}
                      className={`ipz-ch-row ${isPlayingThis ? 'playing' : ''}`}
                      onClick={() => void handleOpenItem(item)}
                    >
                      <div className="ipz-ch-logo">
                        {item.logoUrl ? (
                          <img src={item.logoUrl} alt="" loading="lazy" />
                        ) : (
                          <span>{item.number || item.title.slice(0, 2).toUpperCase()}</span>
                        )}
                      </div>
                      <div className="ipz-ch-info">
                        <div className="ipz-ch-name">{item.title}</div>
                        <div className="ipz-ch-prog truncate">
                          {prog ? prog.title : item.categoryName}
                        </div>
                        {prog && (
                          <div className="ipz-mini-prog">
                            <div style={{ width: `${pct}%` }} />
                          </div>
                        )}
                      </div>
                      <button
                        className={`icon-btn ${fav ? 'fav-on' : ''}`}
                        onClick={async (e) => {
                          e.stopPropagation();
                          setFavorites(await window.zeroApi.toggleFavorite(item));
                        }}
                      >
                        <Heart size={14} fill={fav ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  );
                })}

                {browseResult.total > browseResult.items.length && (
                  <button
                    className="btn btn-sm load-more-btn"
                    onClick={() => setBrowseLimit((n) => n + 250)}
                  >
                    Load more ({browseResult.items.length} of {browseResult.total.toLocaleString()})
                  </button>
                )}
              </div>
            </section>

            {/* Pane 3: Inline Video Stage + Now/Next EPG Panel */}
            <section className="ipz-pane-stage">
              <div
                className={playerExpanded ? 'ipz-player-fullscreen' : 'ipz-player-box'}
                onMouseMove={playerExpanded ? wakeOsd : undefined}
              >
                {currentStream ? (
                  <VideoSurface
                    src={currentStream.proxyUrl}
                    transcodeUrl={currentStream.transcodeUrl}
                    rawUrl={currentStream.url}
                    isLive={currentStream.isLive}
                    muted={muted}
                    volume={volume}
                    forceCompat={forceCompat}
                    bufferProfile={settings?.bufferProfile || 'instant'}
                    aspect={settings?.mpvVideo.aspect}
                    videoTuning={settings?.mpvVideo}
                    startPositionSec={resumePosSec}
                    videoRefExternal={videoRef}
                    onStatusChange={(st) => setPlayerStatusNote(st.note)}
                    onStallRetry={() => {
                      if (currentStream) void playResolved(currentStream.item, currentStream.episode, posSec);
                    }}
                    onProgress={(p, d) => {
                      setPosSec(p);
                      setDurSec(d);
                    }}
                  />
                ) : (
                  <div className="ipz-player-idle">
                    <Tv size={42} className="accent" />
                    <div>Select any channel on the left to watch live</div>
                    <span className="muted small">
                      Direct HLS/MPEG-TS with automatic FFmpeg codec fallback & external MPV PiP
                    </span>
                  </div>
                )}

                {currentStream && (
                  <div className={`ipz-stage-controls ${playerExpanded && !osdVisible ? 'osd-hidden' : ''}`}>
                    <button className="icon-btn" onClick={() => zapChannel(-1)} title="Previous Channel">
                      <SkipBack size={15} />
                    </button>
                    <button className="icon-btn primary-pill" onClick={togglePlayPause}>
                      {paused ? <Play size={15} /> : <Pause size={15} />}
                    </button>
                    <button className="icon-btn" onClick={() => zapChannel(+1)} title="Next Channel">
                      <SkipForward size={15} />
                    </button>
                    <button
                      className={`icon-btn ${isFav(currentStream.item) ? 'fav-on' : ''}`}
                      onClick={async () => {
                        setFavorites(await window.zeroApi.toggleFavorite(currentStream.item));
                      }}
                      title={isFav(currentStream.item) ? 'Remove from Favorites' : 'Add to Favorites'}
                    >
                      <Heart size={15} fill={isFav(currentStream.item) ? 'currentColor' : 'none'} />
                    </button>

                    <button className="icon-btn" onClick={() => setMuted((m) => !m)}>
                      {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={muted ? 0 : volume}
                      onChange={(e) => {
                        setMuted(false);
                        setVolume(Number(e.target.value));
                      }}
                      className="vol-slider"
                    />

                    <div className="stage-title-wrap">
                      <strong className="truncate">{currentStream.title}</strong>
                      <span className="muted tiny truncate">
                        {playerStatusNote}
                        {!currentStream.isLive && durSec > 0 ? ` • ${fmtTime(posSec)} / ${fmtTime(durSec)}` : ''}
                      </span>
                    </div>

                    <button
                      className="btn btn-sm"
                      onClick={async () => {
                        if (!settings) return;
                        const order: BufferProfile[] = ['instant', 'balanced', 'anti_buffer'];
                        const cur = settings.bufferProfile || 'instant';
                        const nextBuf = order[(order.indexOf(cur) + 1) % order.length];
                        const updated = await window.zeroApi.saveSettings({ ...settings, bufferProfile: nextBuf });
                        setSettings(updated);
                        notify(`Buffer preset: ${nextBuf === 'instant' ? 'Instant Zap' : nextBuf === 'balanced' ? 'Balanced' : 'Anti-Buffer Max'}`);
                      }}
                      title="Cycle Stream Buffer Preset"
                    >
                      Buf: {(settings?.bufferProfile || 'instant') === 'instant' ? 'Instant' : settings?.bufferProfile === 'balanced' ? 'Balanced' : 'Max'}
                    </button>

                    <button
                      className={`btn btn-sm ${forceCompat ? 'btn-primary' : ''}`}
                      onClick={() => setForceCompat((c) => !c)}
                      title="Toggle FFmpeg Compatibility Transcode (fixes AC3/HEVC audio/video)"
                    >
                      <Wrench size={12} /> {forceCompat ? 'Compat: ON' : 'Compat'}
                    </button>

                    <button
                      className={`btn btn-sm ${activeRecording ? 'btn-danger' : ''}`}
                      onClick={async () => {
                        try {
                          if (activeRecording) {
                            await window.zeroApi.stopRecording(activeRecording.id);
                            setActiveRecording(null);
                            notify('Recording saved.');
                          } else {
                            const rec = await window.zeroApi.startRecording(
                              currentStream.title,
                              currentStream.url,
                              currentStream.headers
                            );
                            setActiveRecording(rec);
                            notify(`Recording to ${rec.filePath}`);
                          }
                        } catch (err) {
                          notify((err as Error).message);
                        }
                      }}
                    >
                      {activeRecording ? <Square size={12} /> : <Disc size={12} />} {activeRecording ? 'Stop' : 'Rec'}
                    </button>

                    <button
                      className="btn btn-sm"
                      onClick={async () => {
                        try {
                          await window.zeroApi.launchMpv(currentStream);
                        } catch (err) {
                          notify((err as Error).message);
                        }
                      }}
                      title="Pop out in Native MPV PiP"
                    >
                      <ExternalLink size={12} /> MPV
                    </button>

                    <button className="icon-btn" onClick={() => setPlayerExpanded((x) => !x)} title="Toggle Fullscreen">
                      {playerExpanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                    </button>
                  </div>
                )}
              </div>

              {/* Lower Half: Program Details / Guide Schedule / Continue Watching */}
              <div className="ipz-stage-details">
                {currentStream ? (
                  <div className="ipz-now-panel">
                    <div className="ipz-now-header">
                      <div>
                        <h3>{focusedLiveProgram?.title || currentStream.title}</h3>
                        <div className="muted small">
                          {focusedLiveProgram
                            ? `${new Date(focusedLiveProgram.startTs * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} – ${new Date(focusedLiveProgram.endTs * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                            : `${currentStream.subtitle} • Live Stream`}
                        </div>
                      </div>
                      <button
                        className="btn btn-sm"
                        onClick={() => setCurrentStream(null)}
                        title="Stop Player"
                      >
                        <X size={13} /> Stop
                      </button>
                    </div>
                    <p className="muted small">
                      {focusedLiveProgram?.description ||
                        currentStream.item.description ||
                        'Playing inside Zero inline player. If a channel has no audio (AC3/EAC3) or fails in Direct mode, it automatically switches to FFmpeg Compatibility mode, or click MPV for native hardware playback.'}
                    </p>
                  </div>
                ) : (
                  <div className="ipz-home-strips">
                    {continueWatching.length > 0 && (
                      <div>
                        <h4>Continue Watching</h4>
                        <div className="card-strip">
                          {continueWatching.slice(0, 6).map((cw) => (
                            <div
                              key={cw.key}
                              className="media-tile"
                              onClick={() => void playResolved(cw.item, cw.episode, cw.positionSec)}
                            >
                              <div className="truncate"><strong>{cw.item.title}</strong></div>
                              <div className="muted tiny">{cw.episode?.title || 'Resume playback'}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    <div>
                      <h4>Recent & Favorites ({favorites.length} favs • {recentlyWatched.length} recent)</h4>
                      <div className="card-strip">
                        {(recentlyWatched.length > 0 ? recentlyWatched : favorites).slice(0, 8).map((item) => (
                          <div
                            key={`quick-${item.playlistId}-${item.id}`}
                            className="media-tile"
                            onClick={() => void handleOpenItem(item)}
                          >
                            <div className="truncate"><strong>{item.title}</strong></div>
                            <div className="muted tiny">{item.categoryName}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {/* MOVIES & SERIES CATALOG LAYOUT */}
        {(tab === 'vod' || tab === 'series') && (
          <div className="ipz-guide-layout">
            <aside className="ipz-pane-cats">
              <div className="ipz-pane-header">
                <span>{tab === 'vod' ? 'Movie Groups' : 'Series Groups'} ({visibleCategories.length})</span>
                <button
                  className={`btn btn-xs ${activeFilterConfig.keys.length > 0 ? 'btn-primary' : ''}`}
                  onClick={() => openGroupFilterModal(tab)}
                  title="Select which groups to show"
                >
                  <Filter size={11} /> {activeFilterConfig.keys.length > 0 ? `Filter (${activeFilterConfig.keys.length})` : 'Filter'}
                </button>
              </div>
              <div className="ipz-scroll">
                {(activeFilterConfig.keys.length === 0 || activeFilterConfig.mode === 'exclude') && (
                  <button
                    className={`ipz-cat-item ${selectedCategory.id === '*' ? 'active' : ''}`}
                    onClick={() => setSelectedCategory({ id: '*' })}
                  >
                    <span className="truncate">All {tab === 'vod' ? 'Movies' : 'Series'}</span>
                    <span className="ipz-count">{tab === 'vod' ? summary.counts.vod : summary.counts.series}</span>
                  </button>
                )}
                {visibleCategories.map((c) => {
                  const active = selectedCategory.id === c.id && selectedCategory.playlistId === c.playlistId;
                  return (
                    <button
                      key={`${c.playlistId}:${c.id}`}
                      className={`ipz-cat-item ${active ? 'active' : ''}`}
                      onClick={() => {
                        setSelectedCategory({ id: c.id, playlistId: c.playlistId });
                        setBrowseLimit(250);
                      }}
                    >
                      <span className="truncate">{c.title}</span>
                      <span className="ipz-count">{c.count}</span>
                    </button>
                  );
                })}
              </div>
            </aside>

            <section className="ipz-vod-main">
              <div className="ipz-vod-toolbar">
                <div className="row-gap">
                  <input
                    className="search-box-sm"
                    value={browseSearch}
                    onChange={(e) => setBrowseSearch(e.target.value)}
                    placeholder={`Search ${tab === 'vod' ? 'movies' : 'series'} (${browseResult.total.toLocaleString()})...`}
                  />
                  <select
                    className="ipz-sort-select"
                    value={sortOrderByKind[tab]}
                    onChange={(e) =>
                      setSortOrderByKind((prev) => ({
                        ...prev,
                        [tab]: e.target.value as MediaSortOrder
                      }))
                    }
                    title="Sort movies and series"
                  >
                    <option value="default">Sort: Default</option>
                    <option value="latest">Latest Release</option>
                    <option value="rating">Best Rating</option>
                    <option value="title">Title (A-Z)</option>
                  </select>
                  <button
                    className={`btn btn-xs ${activeItemFilterConfig.keys.length > 0 ? 'btn-primary' : ''}`}
                    onClick={() => void openItemFilterModal(tab)}
                    title={`Select which ${tab === 'vod' ? 'movies' : 'series'} to show`}
                  >
                    <Filter size={11} />{' '}
                    {activeItemFilterConfig.keys.length > 0
                      ? `Filter (${activeItemFilterConfig.keys.length})`
                      : 'Filter'}
                  </button>
                </div>
                {currentStream && (
                  <button className="btn btn-sm btn-primary" onClick={() => setPlayerExpanded(true)}>
                    <Play size={12} /> Now Playing: {currentStream.title}
                  </button>
                )}
              </div>
              <div className="vod-grid-scroll">
                <div className="vod-grid">
                  {browseResult.items.map((item) => {
                    const fav = isFav(item);
                    return (
                      <div key={`${item.playlistId}-${item.id}`} className="vod-card" onClick={() => void handleOpenItem(item)}>
                        <div className="vod-poster">
                          {item.logoUrl ? (
                            <img src={item.logoUrl} alt={item.title} loading="lazy" />
                          ) : (
                            <Film size={28} className="muted" />
                          )}
                          <button
                            className={`vod-fav-btn ${fav ? 'fav-on' : ''}`}
                            onClick={async (e) => {
                              e.stopPropagation();
                              setFavorites(await window.zeroApi.toggleFavorite(item));
                            }}
                          >
                            <Heart size={13} fill={fav ? 'currentColor' : 'none'} />
                          </button>
                        </div>
                        <div className="vod-meta">
                          <div className="vod-title">{item.title}</div>
                          <div className="muted tiny">{[item.year, item.rating ? `★ ${item.rating}` : ''].filter(Boolean).join(' • ') || item.categoryName}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {browseResult.total > browseResult.items.length && (
                  <button className="btn btn-sm load-more-btn" onClick={() => setBrowseLimit((n) => n + 250)}>
                    Load more ({browseResult.items.length} of {browseResult.total.toLocaleString()})
                  </button>
                )}
              </div>
            </section>
          </div>
        )}

        {tab === 'epg' && (
          <EpgGuideView
            channels={browseResult.items}
            programs={epgPrograms}
            windowHours={settings?.epgWindowHours || 3}
            onPlayChannel={(ch) => {
              setTab('live');
              void handleOpenItem(ch);
            }}
          />
        )}

        {tab === 'multiscreen' && settings && (
          <MultiViewGrid
            liveChannels={browseResult.items}
            videoTuning={settings.mpvVideo}
            onResolveChannel={(ch) => window.zeroApi.resolveStream(ch)}
          />
        )}

        {tab === 'local' && (
          <div className="view-pad">
            <div className="view-header">
              <div>
                <h2>Local Library</h2>
                <p className="muted small">{settings?.localLibraryFolders.join(' | ') || 'No folders added'}</p>
              </div>
              <button
                className="btn btn-primary btn-sm"
                onClick={async () => {
                  if (!settings) return;
                  const folder = await window.zeroApi.pickFolder();
                  if (!folder) return;
                  const folders = Array.from(new Set([...settings.localLibraryFolders, folder]));
                  const updated = await window.zeroApi.saveSettings({ ...settings, localLibraryFolders: folders });
                  setSettings(updated);
                  setLocalFiles(await window.zeroApi.scanLocalLibrary(folders));
                }}
              >
                <Plus size={14} /> Add Folder
              </button>
            </div>
            <div className="list-stack">
              {localFiles.map((f) => (
                <div
                  key={f.id}
                  className="pl-card"
                  onClick={() => {
                    setTab('live');
                    void playResolved({
                      id: f.id,
                      playlistId: 'local',
                      title: f.title,
                      categoryId: f.folder,
                      categoryName: 'Local Library',
                      kind: 'vod',
                      number: '',
                      cmd: '',
                      streamUrl: f.filePath,
                      logoUrl: '',
                      epgChannelId: '',
                      containerExtension: f.ext,
                      description: f.filePath,
                      rating: '',
                      year: '',
                      catchupAvailable: false,
                      catchupDays: 0,
                      isAdult: false,
                      isSeriesContainer: false,
                      headers: {}
                    });
                  }}
                >
                  <div>
                    <strong>{f.title}</strong>
                    <div className="muted small">{f.filePath} ({f.sizeMb} MB)</div>
                  </div>
                  <Play size={15} />
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'recordings' && (
          <div className="view-pad">
            <div className="view-header">
              <div>
                <h2>Recordings</h2>
                <p className="muted small">Saved in: {settings?.recordingsDir}</p>
              </div>
              <button className="btn btn-sm" onClick={() => void window.zeroApi.listRecordings().then(setRecordings)}>
                <RefreshCw size={13} /> Refresh
              </button>
            </div>
            <div className="list-stack">
              {recordings.length === 0 && <p className="muted">No recordings saved yet.</p>}
              {recordings.map((r) => (
                <div key={r.id} className="pl-card">
                  <div>
                    <strong>{r.title}</strong> {r.active && <span className="pill pill-accent">REC</span>}
                    <div className="muted small">{r.filePath} • {r.sizeMb} MB</div>
                  </div>
                  <div className="row-gap">
                    {r.active && (
                      <button
                        className="btn btn-sm btn-danger"
                        onClick={async () => {
                          await window.zeroApi.stopRecording(r.id);
                          setActiveRecording(null);
                          setRecordings(await window.zeroApi.listRecordings());
                        }}
                      >
                        Stop
                      </button>
                    )}
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        setTab('live');
                        void playResolved({
                          id: r.id,
                          playlistId: 'local',
                          title: r.title,
                          categoryId: 'recordings',
                          categoryName: 'Recordings',
                          kind: 'vod',
                          number: '',
                          cmd: '',
                          streamUrl: r.filePath,
                          logoUrl: '',
                          epgChannelId: '',
                          containerExtension: 'ts',
                          description: '',
                          rating: '',
                          year: '',
                          catchupAvailable: false,
                          catchupDays: 0,
                          isAdult: false,
                          isSeriesContainer: false,
                          headers: {}
                        });
                      }}
                    >
                      <Play size={13} /> Play
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'playlists' && (
          <PlaylistsView
            playlists={playlists}
            activePlaylistId={activePlaylistId}
            combinedView={settings?.combinedPlaylistsView ?? false}
            syncingId={syncingId}
            onToggleCombined={async (enabled) => {
              if (!settings) return;
              const next = await window.zeroApi.saveSettings({ ...settings, combinedPlaylistsView: enabled });
              setSettings(next);
              await refreshSummaryAndEpg();
            }}
            onSelectActive={async (id) => {
              setActivePlaylistId(id);
              await window.zeroApi.setActivePlaylist(id);
              await refreshSummaryAndEpg();
            }}
            onSavePlaylist={async (p) => {
              const updated = await window.zeroApi.savePlaylist(p);
              setPlaylists(updated);
              setActivePlaylistId(p.id);
              await window.zeroApi.setActivePlaylist(p.id);
              await handleSyncPlaylist(p.id);
            }}
            onDeletePlaylist={async (id) => {
              const updated = await window.zeroApi.deletePlaylist(id);
              setPlaylists(updated);
              await refreshSummaryAndEpg();
            }}
            onSyncPlaylist={handleSyncPlaylist}
            onImportXmltv={async (playlistId) => {
              const filePath = await window.zeroApi.pickFile([{ name: 'XMLTV Guide', extensions: ['xml'] }]);
              if (!filePath) return;
              const count = await window.zeroApi.importXmltvFile(playlistId, filePath);
              await refreshSummaryAndEpg();
              notify(`Imported ${count} XMLTV programs.`);
            }}
          />
        )}

        {tab === 'settings' && settings && (
          <SettingsView
            settings={settings}
            onUpdate={async (next) => {
              const saved = await window.zeroApi.saveSettings(next);
              setSettings(saved);
              await refreshSummaryAndEpg();
            }}
          />
        )}
      </div>

      {/* VOD Player Fullscreen Modal if user played Movie/Series outside Live tab */}
      {tab !== 'live' && currentStream && playerExpanded && (
        <div className="ipz-player-fullscreen" onMouseMove={wakeOsd}>
          <VideoSurface
            src={currentStream.proxyUrl}
            transcodeUrl={currentStream.transcodeUrl}
            rawUrl={currentStream.url}
            isLive={currentStream.isLive}
            muted={muted}
            volume={volume}
            forceCompat={forceCompat}
            bufferProfile={settings?.bufferProfile || 'instant'}
            aspect={settings?.mpvVideo.aspect}
            videoTuning={settings?.mpvVideo}
            startPositionSec={resumePosSec}
            videoRefExternal={videoRef}
            onStatusChange={(st) => setPlayerStatusNote(st.note)}
            onProgress={(p, d) => {
              setPosSec(p);
              setDurSec(d);
            }}
          />
          <div className={`ipz-stage-controls ${!osdVisible ? 'osd-hidden' : ''}`}>
            <button className="icon-btn primary-pill" onClick={togglePlayPause}>
              {paused ? <Play size={15} /> : <Pause size={15} />}
            </button>
            <button
              className={`icon-btn ${isFav(currentStream.item) ? 'fav-on' : ''}`}
              onClick={async () => {
                setFavorites(await window.zeroApi.toggleFavorite(currentStream.item));
              }}
              title={isFav(currentStream.item) ? 'Remove from Favorites' : 'Add to Favorites'}
            >
              <Heart size={15} fill={isFav(currentStream.item) ? 'currentColor' : 'none'} />
            </button>
            <div className="stage-title-wrap">
              <strong>{currentStream.title}</strong>
              <span className="muted tiny">{playerStatusNote}</span>
            </div>
            <button className="btn btn-sm" onClick={() => setForceCompat((c) => !c)}>
              <Wrench size={12} /> {forceCompat ? 'Compat: ON' : 'Compat'}
            </button>
            <button
              className="btn btn-sm"
              onClick={() => {
                setPlayerExpanded(false);
                setCurrentStream(null);
              }}
            >
              <X size={13} /> Stop
            </button>
            <button className="btn btn-sm" onClick={() => setPlayerExpanded(false)}>
              <Minimize2 size={13} /> Close Preview
            </button>
          </div>
        </div>
      )}

      {filterModalKind && (() => {
        const kindCats = summary.categories.filter((c) => c.kind === filterModalKind);
        const visibleModalCats = filterCategoriesByQuery(kindCats, filterModalSearch);
        const isSearching = filterModalSearch.trim().length > 0;
        return (
        <div className="modal-backdrop" onClick={() => setFilterModalKind(null)}>
          <div className="modal-card modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <strong>Filter {groupFilterKindLabel(filterModalKind)} Groups</strong>
                <div className="muted small">
                  Showing {visibleModalCats.length} of {kindCats.length} • {draftFilterKeys.size} checked
                </div>
              </div>
              <button className="btn btn-sm" onClick={() => setFilterModalKind(null)}>
                Close
              </button>
            </div>
            <div className="filter-modal-search">
              <Search size={14} className="muted" />
              <input
                value={filterModalSearch}
                onChange={(e) => setFilterModalSearch(e.target.value)}
                placeholder="Type to search groups..."
                autoFocus
              />
              {isSearching && (
                <button
                  className="icon-btn"
                  onClick={() => setFilterModalSearch('')}
                  title="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <div className="filter-modal-toolbar">
              <div className="row-gap">
                <button
                  className={`btn btn-xs ${draftFilterMode === 'include' ? 'btn-primary' : ''}`}
                  onClick={() => setDraftFilterMode('include')}
                >
                  Only Show Checked
                </button>
                <button
                  className={`btn btn-xs ${draftFilterMode === 'exclude' ? 'btn-primary' : ''}`}
                  onClick={() => setDraftFilterMode('exclude')}
                >
                  Hide Checked
                </button>
              </div>
              <div className="row-gap">
                <button
                  className="btn btn-xs"
                  onClick={() => {
                    setDraftFilterKeys((prev) => {
                      const next = new Set(prev);
                      for (const cat of visibleModalCats) next.add(categoryFilterKey(cat));
                      return next;
                    });
                  }}
                >
                  {isSearching ? `Select Shown (${visibleModalCats.length})` : 'Select All'}
                </button>
                <button
                  className="btn btn-xs"
                  onClick={() => {
                    if (!isSearching) {
                      setDraftFilterKeys(new Set());
                      return;
                    }
                    setDraftFilterKeys((prev) => {
                      const next = new Set(prev);
                      for (const cat of visibleModalCats) next.delete(categoryFilterKey(cat));
                      return next;
                    });
                  }}
                >
                  {isSearching ? 'Clear Shown' : 'Clear Checked'}
                </button>
              </div>
            </div>
            <div className="modal-list">
              {visibleModalCats.length === 0 && (
                <div className="empty-pane-note">No groups match "{filterModalSearch.trim()}".</div>
              )}
              {visibleModalCats.map((cat) => {
                const key = categoryFilterKey(cat);
                const checked = draftFilterKeys.has(key);
                return (
                  <button
                    key={key}
                    className={`modal-list-row ${checked ? 'selected-row' : ''}`}
                    onClick={() => {
                      setDraftFilterKeys((prev) => {
                        const next = new Set(prev);
                        if (next.has(key)) next.delete(key);
                        else next.add(key);
                        return next;
                      });
                    }}
                  >
                    <span className="row-gap">
                      <span className={`check-box-pill ${checked ? 'checked' : ''}`}>
                        {checked && <Check size={12} />}
                      </span>
                      <span>{cat.title}</span>
                    </span>
                    <span className="muted small">{cat.count}</span>
                  </button>
                );
              })}
            </div>
            <div className="filter-modal-footer">
              <button
                className="btn btn-sm"
                onClick={() => {
                  setGroupFilterByKind((prev) => ({
                    ...prev,
                    [filterModalKind]: { mode: 'include', keys: [] }
                  }));
                  setFilterModalKind(null);
                }}
              >
                Show All
              </button>
              <button
                className="btn btn-sm btn-primary"
                onClick={() => {
                  const keysArr = Array.from(draftFilterKeys);
                  setGroupFilterByKind((prev) => ({
                    ...prev,
                    [filterModalKind]: { mode: draftFilterMode, keys: keysArr }
                  }));
                  const firstMatch = summary.categories.find(
                    (c) =>
                      c.kind === filterModalKind &&
                      (draftFilterMode === 'include'
                        ? keysArr.length === 0 || draftFilterKeys.has(categoryFilterKey(c))
                        : !draftFilterKeys.has(categoryFilterKey(c)))
                  );
                  if (draftFilterMode === 'include' && keysArr.length > 0 && firstMatch) {
                    setSelectedCategory({ id: firstMatch.id, playlistId: firstMatch.playlistId });
                  }
                  setFilterModalKind(null);
                }}
              >
                Apply Filter
              </button>
            </div>
          </div>
        </div>
        );
      })()}

      {itemFilterModalKind && (() => {
        const visibleModalItems = filterItemsByQuery(itemFilterModalPool, itemFilterModalSearch);
        const isSearchingItems = itemFilterModalSearch.trim().length > 0;
        const itemLabel = itemFilterModalKind === 'vod' ? 'Movies' : itemFilterModalKind === 'series' ? 'Series' : 'Channels';
        return (
        <div className="modal-backdrop" onClick={() => setItemFilterModalKind(null)}>
          <div className="modal-card modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <strong>Filter {itemLabel}</strong>
                <div className="muted small">
                  Showing {visibleModalItems.length} of {itemFilterModalPool.length} • {draftItemFilterKeys.size} checked
                </div>
              </div>
              <button className="btn btn-sm" onClick={() => setItemFilterModalKind(null)}>
                Close
              </button>
            </div>
            <div className="filter-modal-search">
              <Search size={14} className="muted" />
              <input
                value={itemFilterModalSearch}
                onChange={(e) => setItemFilterModalSearch(e.target.value)}
                placeholder={`Type to search ${itemLabel.toLowerCase()}...`}
                autoFocus
              />
              {isSearchingItems && (
                <button
                  className="icon-btn"
                  onClick={() => setItemFilterModalSearch('')}
                  title="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <div className="filter-modal-toolbar">
              <div className="row-gap">
                <button
                  className={`btn btn-xs ${draftItemFilterMode === 'include' ? 'btn-primary' : ''}`}
                  onClick={() => setDraftItemFilterMode('include')}
                >
                  Only Show Checked
                </button>
                <button
                  className={`btn btn-xs ${draftItemFilterMode === 'exclude' ? 'btn-primary' : ''}`}
                  onClick={() => setDraftItemFilterMode('exclude')}
                >
                  Hide Checked
                </button>
              </div>
              <div className="row-gap">
                <button
                  className="btn btn-xs"
                  onClick={() => {
                    setDraftItemFilterKeys((prev) => {
                      const next = new Set(prev);
                      for (const item of visibleModalItems) next.add(itemFilterKey(item));
                      return next;
                    });
                  }}
                >
                  {isSearchingItems ? `Select Shown (${visibleModalItems.length})` : 'Select All'}
                </button>
                <button
                  className="btn btn-xs"
                  onClick={() => {
                    if (!isSearchingItems) {
                      setDraftItemFilterKeys(new Set());
                      return;
                    }
                    setDraftItemFilterKeys((prev) => {
                      const next = new Set(prev);
                      for (const item of visibleModalItems) next.delete(itemFilterKey(item));
                      return next;
                    });
                  }}
                >
                  {isSearchingItems ? 'Clear Shown' : 'Clear Checked'}
                </button>
              </div>
            </div>
            <div className="modal-list">
              {visibleModalItems.length === 0 && (
                <div className="empty-pane-note">No {itemLabel.toLowerCase()} match "{itemFilterModalSearch.trim()}".</div>
              )}
              {visibleModalItems.map((item) => {
                const key = itemFilterKey(item);
                const checked = draftItemFilterKeys.has(key);
                return (
                  <button
                    key={key}
                    className={`modal-list-row ${checked ? 'selected-row' : ''}`}
                    onClick={() => {
                      setDraftItemFilterKeys((prev) => {
                        const next = new Set(prev);
                        if (next.has(key)) next.delete(key);
                        else next.add(key);
                        return next;
                      });
                    }}
                  >
                    <span className="row-gap">
                      <span className={`check-box-pill ${checked ? 'checked' : ''}`}>
                        {checked && <Check size={12} />}
                      </span>
                      <span>{item.title}</span>
                    </span>
                    <span className="muted small">{item.categoryName}</span>
                  </button>
                );
              })}
            </div>
            <div className="filter-modal-footer">
              <button
                className="btn btn-sm"
                onClick={() => {
                  setItemFilterByScope((prev) => ({
                    ...prev,
                    [itemFilterModalScope]: { mode: 'include', keys: [] }
                  }));
                  setItemFilterModalKind(null);
                }}
              >
                Show All
              </button>
              <button
                className="btn btn-sm btn-primary"
                onClick={() => {
                  setItemFilterByScope((prev) => ({
                    ...prev,
                    [itemFilterModalScope]: {
                      mode: draftItemFilterMode,
                      keys: Array.from(draftItemFilterKeys)
                    }
                  }));
                  setItemFilterModalKind(null);
                }}
              >
                Apply Filter
              </button>
            </div>
          </div>
        </div>
        );
      })()}

      {openSeriesItem && (
        <div className="modal-backdrop" onClick={() => setOpenSeriesItem(null)}>
          <div className="modal-card modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <strong>{openSeriesItem.title}</strong>
                <div className="muted small">{openSeriesItem.description.slice(0, 140)}</div>
              </div>
              <button className="btn btn-sm" onClick={() => setOpenSeriesItem(null)}>
                Close
              </button>
            </div>
            {loadingEpisodes ? (
              <p className="muted">Loading seasons & episodes...</p>
            ) : (
              <div className="modal-list">
                {episodes.map((ep) => (
                  <button
                    key={ep.id}
                    className="modal-list-row"
                    onClick={() => {
                      const target = openSeriesItem;
                      setOpenSeriesItem(null);
                      setPlayerExpanded(true);
                      void playResolved(target, ep);
                    }}
                  >
                    <span>
                      S{String(ep.seasonNumber).padStart(2, '0')}E{String(ep.episodeNumber).padStart(2, '0')} — {ep.title}
                    </span>
                    <span className="muted small">{ep.duration || ep.containerExtension.toUpperCase()}</span>
                  </button>
                ))}
                {episodes.length === 0 && <p className="muted">No episodes returned for this series.</p>}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
