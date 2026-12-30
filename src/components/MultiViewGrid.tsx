import React, { useState } from 'react';
import { Columns2, Grid2x2, Plus, Volume2, VolumeX, X } from 'lucide-react';
import type { MediaItem, MpvVideoSettings, ResolvedStream } from '../../core/types';
import { VideoSurface } from './VideoSurface';

interface MultiViewSlot {
  slotId: number;
  stream: ResolvedStream | null;
}

interface MultiViewGridProps {
  liveChannels: MediaItem[];
  videoTuning: MpvVideoSettings;
  onResolveChannel: (item: MediaItem) => Promise<ResolvedStream>;
}

export const MultiViewGrid: React.FC<MultiViewGridProps> = ({
  liveChannels,
  videoTuning,
  onResolveChannel
}) => {
  const [slotCount, setSlotCount] = useState<2 | 4>(4);
  const [slots, setSlots] = useState<MultiViewSlot[]>([
    { slotId: 0, stream: null },
    { slotId: 1, stream: null },
    { slotId: 2, stream: null },
    { slotId: 3, stream: null }
  ]);
  const [activeAudioSlot, setActiveAudioSlot] = useState<number>(0);
  const [pickingSlot, setPickingSlot] = useState<number | null>(null);
  const [search, setSearch] = useState('');

  const assignChannel = async (slotId: number, item: MediaItem) => {
    setPickingSlot(null);
    const resolved = await onResolveChannel(item);
    setSlots((prev) => prev.map((s) => (s.slotId === slotId ? { ...s, stream: resolved } : s)));
  };

  const clearSlot = (slotId: number) => {
    setSlots((prev) => prev.map((s) => (s.slotId === slotId ? { ...s, stream: null } : s)));
  };

  return (
    <div className="view-pad">
      <div className="view-header">
        <div>
          <h2>Multi-View Live Wall</h2>
          <p className="muted small">Watch 2 or 4 live channels simultaneously; click Speaker to solo audio.</p>
        </div>
        <div className="row-gap">
          <button className={`btn btn-sm ${slotCount === 2 ? 'btn-primary' : ''}`} onClick={() => setSlotCount(2)}>
            <Columns2 size={14} /> 2 Panes
          </button>
          <button className={`btn btn-sm ${slotCount === 4 ? 'btn-primary' : ''}`} onClick={() => setSlotCount(4)}>
            <Grid2x2 size={14} /> 4 Panes
          </button>
        </div>
      </div>

      <div className={`multiview-grid cols-${slotCount === 2 ? '2' : '2x2'}`}>
        {slots.slice(0, slotCount).map((slot) => (
          <div key={slot.slotId} className={`mv-tile ${activeAudioSlot === slot.slotId ? 'mv-audio-active' : ''}`}>
            {slot.stream ? (
              <>
                <VideoSurface
                  src={slot.stream.proxyUrl}
                  transcodeUrl={slot.stream.transcodeUrl}
                  rawUrl={slot.stream.url}
                  isLive
                  muted={activeAudioSlot !== slot.slotId}
                  videoTuning={videoTuning}
                />
                <div className="mv-overlay-bar">
                  <span className="truncate">{slot.stream.title}</span>
                  <div className="row-gap">
                    <button
                      className="icon-btn"
                      onClick={() => setActiveAudioSlot(slot.slotId)}
                      title="Solo Audio"
                    >
                      {activeAudioSlot === slot.slotId ? <Volume2 size={14} /> : <VolumeX size={14} />}
                    </button>
                    <button className="icon-btn" onClick={() => setPickingSlot(slot.slotId)} title="Change Channel">
                      <Plus size={14} />
                    </button>
                    <button className="icon-btn" onClick={() => clearSlot(slot.slotId)} title="Remove">
                      <X size={14} />
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <button className="mv-empty-btn" onClick={() => setPickingSlot(slot.slotId)}>
                <Plus size={26} />
                <span>Assign Live Channel #{slot.slotId + 1}</span>
              </button>
            )}
          </div>
        ))}
      </div>

      {pickingSlot !== null && (
        <div className="modal-backdrop" onClick={() => setPickingSlot(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <strong>Select Channel for Pane #{pickingSlot + 1}</strong>
              <button className="icon-btn" onClick={() => setPickingSlot(null)}>
                <X size={16} />
              </button>
            </div>
            <input
              placeholder="Search live channels..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              autoFocus
            />
            <div className="modal-list">
              {liveChannels
                .filter((c) => !search.trim() || c.title.toLowerCase().includes(search.toLowerCase()))
                .slice(0, 80)
                .map((ch) => (
                  <button
                    key={`${ch.playlistId}-${ch.id}`}
                    className="modal-list-row"
                    onClick={() => void assignChannel(pickingSlot, ch)}
                  >
                    <span>{ch.title}</span>
                    <span className="muted small">{ch.categoryName}</span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
