import type { EpgProgram } from './types';

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export function parseXmltvTimestamp(raw: string): number {
  const m = raw.trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-]\d{4}))?/);
  if (!m) return 0;
  const [, y, mo, d, h, mi, s, tz] = m;
  const isoTz = tz ? `${tz.slice(0, 3)}:${tz.slice(3)}` : 'Z';
  const parsed = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}${isoTz}`);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0;
}

export function parseXmltv(playlistId: string, xmlText: string, maxPrograms = 60_000): EpgProgram[] {
  const programs: EpgProgram[] = [];
  const progRegex = /<programme\s+([^>]+)>([\s\S]*?)<\/programme>/gi;
  const attrChannel = /channel="([^"]+)"/i;
  const attrStart = /start="([^"]+)"/i;
  const attrStop = /stop="([^"]+)"/i;
  const titleRegex = /<title[^>]*>([\s\S]*?)<\/title>/i;
  const descRegex = /<desc[^>]*>([\s\S]*?)<\/desc>/i;

  let count = 0;
  for (const m of xmlText.matchAll(progRegex)) {
    if (count >= maxPrograms) break;
    const attrs = m[1];
    const body = m[2];
    const channelId = attrChannel.exec(attrs)?.[1]?.trim();
    const startRaw = attrStart.exec(attrs)?.[1];
    const stopRaw = attrStop.exec(attrs)?.[1];
    if (!channelId || !startRaw || !stopRaw) continue;

    const startTs = parseXmltvTimestamp(startRaw);
    const endTs = parseXmltvTimestamp(stopRaw);
    if (!startTs || !endTs || endTs <= startTs) continue;

    const title = decodeXmlEntities((titleRegex.exec(body)?.[1] || 'Program').trim());
    const description = decodeXmlEntities((descRegex.exec(body)?.[1] || '').trim());

    count += 1;
    programs.push({
      id: `${playlistId}-${channelId}-${startTs}-${count}`,
      playlistId,
      channelId,
      title,
      description,
      startTs,
      endTs
    });
  }

  return programs;
}
