import type { ContentKind, MediaCategory, MediaItem, MediaSortOrder } from './types';

export type GroupFilterMode = 'include' | 'exclude';

const YEAR_REGEX = /\b(19\d{2}|20\d{2})\b/;
const DATE_YMD_REGEX = /(19\d{2}|20\d{2})[-/](\d{1,2})(?:[-/](\d{1,2}))?/;
const NUMBER_REGEX = /\d+(?:[.,]\d+)?/;

export function categoryFilterKey(cat: Pick<MediaCategory, 'playlistId' | 'id'>): string {
  return `${cat.playlistId}:${cat.id}`;
}

export function filterCategoriesBySelection<T extends MediaCategory>(
  categories: T[],
  selectedKeys: Set<string>,
  mode: GroupFilterMode
): T[] {
  if (selectedKeys.size === 0) return categories;
  return categories.filter((cat) => {
    const key = categoryFilterKey(cat);
    const matches = selectedKeys.has(key) || selectedKeys.has(cat.id);
    if (mode === 'include') {
      return cat.id !== '*' && matches;
    }
    return !matches;
  });
}

export function ratingSortKey(item: Pick<MediaItem, 'rating'>): number {
  const clean = (item.rating || '').trim().replace(',', '.');
  if (!clean) return -1;
  const match = NUMBER_REGEX.exec(clean);
  if (!match) return -1;
  const num = Number(match[0]);
  return Number.isFinite(num) && num > 0 ? num : -1;
}

export function releaseSortKey(item: Pick<MediaItem, 'releaseDate' | 'year' | 'title' | 'addedEpoch'>): number {
  const dateStr = (item.releaseDate || '').trim();
  if (dateStr) {
    const ymd = DATE_YMD_REGEX.exec(dateStr);
    if (ymd) {
      const y = Number(ymd[1]);
      const m = Math.min(12, Math.max(1, Number(ymd[2]) || 1));
      const d = Math.min(31, Math.max(1, Number(ymd[3]) || 1));
      return y * 10000 + m * 100 + d;
    }
    const yOnly = YEAR_REGEX.exec(dateStr);
    if (yOnly) return Number(yOnly[1]) * 10000;
  }

  const yr = YEAR_REGEX.exec((item.year || '').trim()) || YEAR_REGEX.exec(item.title || '');
  if (yr) return Number(yr[1]) * 10000;

  if (item.addedEpoch && item.addedEpoch > 0) {
    const dt = new Date(item.addedEpoch * 1000);
    return dt.getUTCFullYear() * 10000 + (dt.getUTCMonth() + 1) * 100 + dt.getUTCDate();
  }
  return 0;
}

export function sortMediaItems(items: MediaItem[], order: MediaSortOrder): MediaItem[] {
  if (order === 'default') return items;
  const copy = [...items];
  if (order === 'latest') {
    copy.sort((a, b) => {
      const diff = releaseSortKey(b) - releaseSortKey(a);
      if (diff !== 0) return diff;
      const addedDiff = (b.addedEpoch || 0) - (a.addedEpoch || 0);
      if (addedDiff !== 0) return addedDiff;
      return a.title.localeCompare(b.title);
    });
  } else if (order === 'rating') {
    copy.sort((a, b) => {
      const diff = ratingSortKey(b) - ratingSortKey(a);
      if (diff !== 0) return diff;
      const relDiff = releaseSortKey(b) - releaseSortKey(a);
      if (relDiff !== 0) return relDiff;
      return a.title.localeCompare(b.title);
    });
  } else if (order === 'title') {
    copy.sort((a, b) => a.title.localeCompare(b.title));
  }
  return copy;
}

export function filterCategoriesByQuery<T extends Pick<MediaCategory, 'title'>>(
  categories: T[],
  query: string
): T[] {
  const clean = query.trim().toLowerCase();
  if (!clean) return categories;
  return categories.filter((c) => c.title.toLowerCase().includes(clean));
}

export function itemFilterScopeKey(
  kind: ContentKind,
  category: { id: string; playlistId?: string },
  specialFilter: 'none' | 'favorites' | 'recent' | 'continue' = 'none'
): string {
  if (specialFilter !== 'none') return `special:${specialFilter}:${kind}`;
  return `${category.playlistId || '*'}:${kind}:${category.id || '*'}`;
}

export function itemFilterKey(item: Pick<MediaItem, 'playlistId' | 'kind' | 'id'>): string {
  return `${item.playlistId}:${item.kind}:${item.id}`;
}

export function filterItemsByQuery<T extends Pick<MediaItem, 'title' | 'categoryName'>>(
  items: T[],
  query: string
): T[] {
  const clean = query.trim().toLowerCase();
  if (!clean) return items;
  return items.filter(
    (item) =>
      item.title.toLowerCase().includes(clean) ||
      (item.categoryName || '').toLowerCase().includes(clean)
  );
}

export function filterItemsBySelection<T extends Pick<MediaItem, 'playlistId' | 'kind' | 'id'>>(
  items: T[],
  selectedKeys: Set<string>,
  mode: GroupFilterMode
): T[] {
  if (selectedKeys.size === 0) return items;
  return items.filter((item) => {
    const matches = selectedKeys.has(itemFilterKey(item));
    return mode === 'include' ? matches : !matches;
  });
}

export function groupFilterKindLabel(kind: ContentKind): string {
  if (kind === 'vod') return 'Movies';
  if (kind === 'series') return 'Series';
  return 'Live TV';
}
