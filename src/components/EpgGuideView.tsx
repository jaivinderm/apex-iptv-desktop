import React, { useMemo, useState } from 'react';
import { Play, Tv } from 'lucide-react';
import type { EpgProgram, MediaItem } from '../../core/types';

interface EpgGuideViewProps {
  channels: MediaItem[];
  programs: EpgProgram[];
  windowHours: number;
  onPlayChannel: (item: MediaItem) => void;
}

export const EpgGuideView: React.FC<EpgGuideViewProps> = ({
  channels,
  programs,
  windowHours,
  onPlayChannel
}) => {
  const [filterText, setFilterText] = useState('');
  const nowSec = Math.floor(Date.now() / 1000);
  const windowStart = Math.floor(nowSec / 1800) * 1800;
  const windowSec = Math.max(2, windowHours) * 3600;
  const windowEnd = windowStart + windowSec;

  const programsByChannel = useMemo(() => {
    const map = new Map<string, EpgProgram[]>();
    for (const p of programs) {
      if (p.endTs <= windowStart || p.startTs >= windowEnd) continue;
      const list = map.get(p.channelId) || [];
      list.push(p);
      map.set(p.channelId, list);
    }
    for (const [, list] of map) {
      list.sort((a, b) => a.startTs - b.startTs);
    }
    return map;
  }, [programs, windowStart, windowEnd]);

  const visibleChannels = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return channels
      .filter((ch) => !q || ch.title.toLowerCase().includes(q))
      .slice(0, 120);
  }, [channels, filterText]);

  const timeSlots = useMemo(() => {
    const slots: number[] = [];
    for (let ts = windowStart; ts < windowEnd; ts += 1800) slots.push(ts);
    return slots;
  }, [windowStart, windowEnd]);

  const fmtTime = (ts: number) =>
    new Date(ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="view-pad">
      <div className="view-header">
        <div>
          <h2>TV Guide (EPG Timeline)</h2>
          <p className="muted small">
            {programs.length.toLocaleString()} indexed program(s) • Showing {windowHours}-hour window
          </p>
        </div>
        <input
          className="search-box-sm"
          placeholder="Filter guide channels..."
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
        />
      </div>

      <div className="epg-grid-wrap">
        <div className="epg-header-row">
          <div className="epg-ch-col">Channel</div>
          <div className="epg-timeline-col">
            {timeSlots.map((ts) => (
              <div key={ts} className="epg-slot-label" style={{ width: `${(1800 / windowSec) * 100}%` }}>
                {fmtTime(ts)}
              </div>
            ))}
          </div>
        </div>

        <div className="epg-rows">
          {visibleChannels.map((ch) => {
            const key = ch.epgChannelId || ch.id;
            const progs = programsByChannel.get(key) || programsByChannel.get(ch.id) || [];
            return (
              <div key={`${ch.playlistId}-${ch.id}`} className="epg-row">
                <button className="epg-ch-col epg-ch-btn" onClick={() => onPlayChannel(ch)}>
                  <Tv size={13} />
                  <span className="truncate">{ch.title}</span>
                  <Play size={12} className="muted" />
                </button>
                <div className="epg-timeline-col epg-track">
                  {progs.length === 0 ? (
                    <div className="epg-empty-bar" onClick={() => onPlayChannel(ch)}>
                      No guide data — click to watch {ch.title}
                    </div>
                  ) : (
                    progs.map((p) => {
                      const s = Math.max(windowStart, p.startTs);
                      const e = Math.min(windowEnd, p.endTs);
                      const leftPct = ((s - windowStart) / windowSec) * 100;
                      const widthPct = Math.max(4, ((e - s) / windowSec) * 100);
                      const liveNow = p.startTs <= nowSec && p.endTs >= nowSec;
                      return (
                        <div
                          key={p.id}
                          className={`epg-prog-block ${liveNow ? 'is-live' : ''}`}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          title={`${p.title} (${fmtTime(p.startTs)} - ${fmtTime(p.endTs)})\n${p.description}`}
                          onClick={() => onPlayChannel(ch)}
                        >
                          <div className="truncate">{p.title}</div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
