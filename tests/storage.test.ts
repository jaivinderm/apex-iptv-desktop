import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { filterCategoriesBySelection } from '../core/mediaUtils';
import { ZeroStorage } from '../core/storage';
import type { MediaItem } from '../core/types';

describe('core/storage ZeroStorage', () => {
  let tmpDir: string;
  let storage: ZeroStorage;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zero-storage-'));
    storage = new ZeroStorage(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('merges combined playlist catalogs, toggles favorites, and searches safely with adult filter', () => {
    const ch1: MediaItem = {
      id: '10',
      playlistId: 'p1',
      title: 'BBC World News',
      categoryId: 'news',
      categoryName: 'News',
      kind: 'live',
      number: '1',
      cmd: '',
      streamUrl: 'http://example/10.m3u8',
      logoUrl: '',
      epgChannelId: 'bbc',
      containerExtension: 'm3u8',
      description: '',
      rating: '',
      year: '',
      catchupAvailable: false,
      catchupDays: 0,
      isAdult: false,
      isSeriesContainer: false,
      headers: {}
    };

    const chAdult: MediaItem = {
      ...ch1,
      id: '11',
      playlistId: 'p2',
      title: 'XXX Late Show',
      categoryId: 'xxx',
      categoryName: 'Adult 18+',
      isAdult: true
    };

    storage.saveCatalog('p1', {
      categories: [{ id: 'news', playlistId: 'p1', title: 'News', kind: 'live', isAdult: false }],
      items: [ch1],
      epgPrograms: [
        {
          id: 'ep1',
          playlistId: 'p1',
          channelId: 'bbc',
          title: 'Global News Bulletin',
          description: 'World headlines',
          startTs: 1000,
          endTs: 2000
        }
      ]
    });
    storage.saveCatalog('p2', {
      categories: [{ id: 'xxx', playlistId: 'p2', title: 'Adult 18+', kind: 'live', isAdult: true }],
      items: [chAdult],
      epgPrograms: []
    });

    const combined = storage.getCombinedCatalog(['p1', 'p2']);
    expect(combined.items).toHaveLength(2);

    const hitsFiltered = storage.globalSearch(['p1', 'p2'], 'Show', true);
    expect(hitsFiltered).toHaveLength(0);

    const epgHits = storage.globalSearch(['p1', 'p2'], 'Bulletin', true);
    expect(epgHits).toHaveLength(1);
    expect(epgHits[0].kind).toBe('epg');

    expect(storage.toggleFavorite(ch1)).toHaveLength(1);
    expect(storage.toggleFavorite(ch1)).toHaveLength(0);

    const sum = storage.getCatalogSummary(['p1', 'p2'], true);
    expect(sum.counts.live).toBe(1);
    expect(sum.categories).toHaveLength(1);

    const qRes = storage.queryItems(['p1', 'p2'], { kind: 'live', hideAdult: true, limit: 10 });
    expect(qRes.total).toBe(1);
    expect(qRes.items[0].title).toBe('BBC World News');

    const vodClassic: MediaItem = { ...ch1, id: 'm1', kind: 'vod', title: 'Old Hit', year: '1999', rating: '9.1', categoryId: 'c1' };
    const vodLatest: MediaItem = { ...ch1, id: 'm2', kind: 'vod', title: 'Fresh Film', releaseDate: '2026-06-15', rating: '7.2', categoryId: 'c1' };
    storage.saveCatalog('p1', {
      categories: [
        { id: 'c1', playlistId: 'p1', title: 'Action', kind: 'vod', isAdult: false },
        { id: 'c2', playlistId: 'p1', title: 'Drama', kind: 'vod', isAdult: false }
      ],
      items: [vodClassic, vodLatest],
      epgPrograms: []
    });
    const byLatest = storage.queryItems(['p1'], { kind: 'vod', sortBy: 'latest', hideAdult: true });
    expect(byLatest.items.map((x) => x.id)).toEqual(['m2', 'm1']);
    const byRating = storage.queryItems(['p1'], { kind: 'vod', sortBy: 'rating', hideAdult: true });
    expect(byRating.items.map((x) => x.id)).toEqual(['m1', 'm2']);

    const picked = filterCategoriesBySelection(
      [
        { id: 'c1', playlistId: 'p1', title: 'Action', kind: 'vod', isAdult: false },
        { id: 'c2', playlistId: 'p1', title: 'Drama', kind: 'vod', isAdult: false }
      ],
      new Set(['p1:c2']),
      'include'
    );
    expect(picked.map((c) => c.title)).toEqual(['Drama']);
  });
});
