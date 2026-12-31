import { describe, expect, it } from 'vitest';
import { isAdultLabel } from '../core/adultFilter';
import { filterCategoriesByQuery, filterItemsByQuery, filterItemsBySelection, itemFilterKey, itemFilterScopeKey } from '../core/mediaUtils';
import { parseDirectStreams, parseM3uPlaylist } from '../core/m3uParser';
import { buildStalkerCandidates, cleanStalkerCmd } from '../core/stalkerClient';
import { isBlockedAdHostname } from '../core/streamProxy';
import { normalizeXtreamOrigin, parseProviderInput } from '../core/urlSanitizer';
import { parseXmltv } from '../core/xmltvParser';
import { decodeMaybeBase64 } from '../core/xtreamClient';

describe('zero-iptv parsers and protocol helpers', () => {
  it('parses M3U live, VOD, groups, catchup, and VLC headers cleanly', () => {
    const raw = [
      '#EXTM3U',
      '#EXTINF:-1 tvg-id="espn.us" tvg-chno="12" catchup-days="7" group-title="Sports",ESPN HD',
      '#EXTVLCOPT:http-user-agent=TestAgent/2.0',
      '#EXTVLCOPT:http-referrer=http://portal.test/',
      'http://stream.test/live/12.m3u8',
      '#EXTINF:-1 group-title="VOD",SciFi Movie (2025)',
      'http://stream.test/movie/scifi.mkv',
      '#EXTINF:-1 group-title="XXX Adults",Adult Channel',
      'http://stream.test/live/99.ts'
    ].join('\n');

    const res = parseM3uPlaylist('p1', raw);
    expect(res.items).toHaveLength(3);
    expect(res.items[0].kind).toBe('live');
    expect(res.items[0].epgChannelId).toBe('espn.us');
    expect(res.items[0].catchupAvailable).toBe(true);
    expect(res.items[0].catchupDays).toBe(7);
    expect(res.items[0].headers['User-Agent']).toBe('TestAgent/2.0');
    expect(res.items[1].kind).toBe('vod');
    expect(res.items[1].containerExtension).toBe('mkv');
    expect(res.items[2].isAdult).toBe(true);
  });

  it('parses XMLTV timestamps and program entries', () => {
    const xml = `
      <tv>
        <programme start="20261223120000 +0000" stop="20261223133000 +0000" channel="espn.us">
          <title lang="en">Premier League Live &amp; Postgame</title>
          <desc>Live match coverage</desc>
        </programme>
      </tv>
    `;
    const list = parseXmltv('p1', xml);
    expect(list).toHaveLength(1);
    expect(list[0].channelId).toBe('espn.us');
    expect(list[0].title).toBe('Premier League Live & Postgame');
    expect(list[0].endTs - list[0].startTs).toBe(5400);
  });

  it('normalizes Stalker portal candidates, cleans stream cmds, and decodes Base64 EPG', () => {
    expect(buildStalkerCandidates('http://tv.test:8080/c/')[0]).toBe('http://tv.test:8080/server/load.php');
    expect(cleanStalkerCmd('ffmpeg http://edge.test/live.ts')).toBe('http://edge.test/live.ts');
    expect(decodeMaybeBase64(Buffer.from('Morning Show').toString('base64'))).toBe('Morning Show');
    expect(isAdultLabel('For Adults 18+')).toBe(true);
    expect(isAdultLabel('CNN International')).toBe(false);
  });

  it('extracts clean Xtream host and credentials from pasted M3U provider strings', () => {
    const pasted = 'M3U link: http://example.com:80/get.php?username=alice&password=secret123&type=m3u';
    const parsed = parseProviderInput(pasted);
    expect(parsed.type).toBe('xtream');
    expect(parsed.serverUrl).toBe('http://example.com');
    expect(parsed.username).toBe('alice');
    expect(parsed.password).toBe('secret123');
    expect(normalizeXtreamOrigin(pasted)).toBe('http://example.com');
    expect(normalizeXtreamOrigin('http://example.com:8080/get.php')).toBe('http://example.com:8080');
  });

  it('parses direct stream URLs and blocks ad/tracker hosts', () => {
    const direct = parseDirectStreams(
      'p_dir',
      'News Live|https://edge.example.com/live.m3u8\nCinema|https://vod.example.com/movie.mp4'
    );
    expect(direct.items).toHaveLength(2);
    expect(direct.items[0].kind).toBe('live');
    expect(direct.items[0].title).toBe('News Live');
    expect(direct.items[1].kind).toBe('vod');

    expect(parseProviderInput('rtsp://cam.example.com/stream').type).toBe('direct');
    expect(isBlockedAdHostname('doubleclick.net')).toBe(true);
    expect(isBlockedAdHostname('cdn.example.com')).toBe(false);

    const groups = [
      { id: '1', playlistId: 'p1', title: 'UK Sports', kind: 'live' as const, isAdult: false },
      { id: '2', playlistId: 'p1', title: 'US News', kind: 'live' as const, isAdult: false },
      { id: '3', playlistId: 'p1', title: 'CA Sports', kind: 'live' as const, isAdult: false }
    ];
    expect(filterCategoriesByQuery(groups, '  sports ')).toHaveLength(2);
    expect(filterCategoriesByQuery(groups, '')).toHaveLength(3);

    const channels = [
      { id: '10', playlistId: 'p1', kind: 'live' as const, title: 'BBC One', categoryName: 'UK' },
      { id: '11', playlistId: 'p1', kind: 'live' as const, title: 'Sky Sports', categoryName: 'UK Sports' },
      { id: '12', playlistId: 'p1', kind: 'live' as const, title: 'CNN', categoryName: 'US News' }
    ];
    expect(filterItemsByQuery(channels, 'uk')).toHaveLength(2);
    const chosen = new Set([itemFilterKey(channels[0]), itemFilterKey(channels[2])]);
    expect(filterItemsBySelection(channels, chosen, 'include').map((c) => c.id)).toEqual(['10', '12']);
    expect(filterItemsBySelection(channels, chosen, 'exclude').map((c) => c.id)).toEqual(['11']);
    expect(itemFilterScopeKey('live', { id: 'uk', playlistId: 'p1' })).toBe('p1:live:uk');
    expect(itemFilterScopeKey('live', { id: '*' }, 'favorites')).toBe('special:favorites:live');
  });
});
