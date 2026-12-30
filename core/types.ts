export type PlaylistType = 'stalker' | 'xtream' | 'm3u' | 'direct';
export type ContentKind = 'live' | 'vod' | 'series';
export type BufferProfile = 'instant' | 'balanced' | 'anti_buffer';
export type ThemeName =
  | 'apex_cyan'
  | 'luna'
  | 'dark'
  | 'onyx'
  | 'sky_blue'
  | 'zone'
  | 'flix'
  | 'mary'
  | 'hula'
  | 'frost'
  | 'ember'
  | 'jade'
  | 'dusk'
  | 'mesa';
export type PlaybackEngine = 'auto' | 'inapp' | 'mpv';
export type MediaSortOrder = 'default' | 'latest' | 'rating' | 'title';

export interface PlaylistProfile {
  id: string;
  name: string;
  type: PlaylistType;
  serverUrl: string;
  backupUrls: string[];
  macAddress: string;
  serialNumber: string;
  username: string;
  password: string;
  xtreamOutput: 'm3u8' | 'ts';
  epgUrl: string;
  userAgent: string;
  enabled: boolean;
  lastSyncedAt?: number;
}

export interface MediaCategory {
  id: string;
  playlistId: string;
  title: string;
  kind: ContentKind;
  isAdult: boolean;
}

export interface MediaItem {
  id: string;
  playlistId: string;
  title: string;
  categoryId: string;
  categoryName: string;
  kind: ContentKind;
  number: string;
  cmd: string;
  streamUrl: string;
  logoUrl: string;
  epgChannelId: string;
  containerExtension: string;
  description: string;
  rating: string;
  year: string;
  releaseDate?: string;
  addedEpoch?: number;
  catchupAvailable: boolean;
  catchupDays: number;
  isAdult: boolean;
  isSeriesContainer: boolean;
  headers: Record<string, string>;
}

export interface SeriesEpisode {
  id: string;
  seasonNumber: number;
  episodeNumber: number;
  title: string;
  cmd: string;
  containerExtension: string;
  duration?: string;
  plot?: string;
}

export interface EpgProgram {
  id: string;
  playlistId: string;
  channelId: string;
  title: string;
  description: string;
  startTs: number;
  endTs: number;
}

export interface ContinueWatchingEntry {
  key: string;
  item: MediaItem;
  episode?: SeriesEpisode;
  positionSec: number;
  durationSec: number;
  updatedAt: number;
}

export interface MpvVideoSettings {
  hwdec: 'auto-safe' | 'auto' | 'no';
  deinterlace: boolean;
  brightness: number;
  contrast: number;
  saturation: number;
  gamma: number;
  aspect: 'auto' | '16:9' | '4:3' | '21:9';
  alwaysOnTopPiP: boolean;
}

export interface AppSettings {
  theme: ThemeName;
  engine: PlaybackEngine;
  bufferProfile: BufferProfile;
  combinedPlaylistsView: boolean;
  hideAdultContent: boolean;
  parentalPin: string;
  epgWindowHours: number;
  xtreamOutput: 'm3u8' | 'ts';
  mpvPath: string;
  ffmpegPath: string;
  recordingsDir: string;
  localLibraryFolders: string[];
  preferredAudioLang: string;
  preferredSubtitleLang: string;
  subtitleFontSize: number;
  subtitleColor: string;
  tmdbApiKey: string;
  mpvVideo: MpvVideoSettings;
}

export interface LocalVideoFile {
  id: string;
  title: string;
  filePath: string;
  folder: string;
  sizeMb: number;
  ext: string;
}

export interface RecordingEntry {
  id: string;
  title: string;
  filePath: string;
  startedAt: number;
  active: boolean;
  sizeMb: number;
}

export interface ResolvedStream {
  url: string;
  proxyUrl: string;
  transcodeUrl: string;
  title: string;
  subtitle: string;
  isLive: boolean;
  headers: Record<string, string>;
  item: MediaItem;
  episode?: SeriesEpisode;
}

export interface SearchHit {
  kind: ContentKind | 'epg';
  playlistId: string;
  title: string;
  subtitle: string;
  item?: MediaItem;
  program?: EpgProgram;
}
