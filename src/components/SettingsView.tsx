import React from 'react';
import { FolderOpen, Shield, Sliders } from 'lucide-react';
import type { AppSettings, BufferProfile, ThemeName } from '../../core/types';

export const IPZ_THEMES: Array<{ id: ThemeName; label: string }> = [
  { id: 'apex_cyan', label: 'Apex Obsidian (Cyan)' },
  { id: 'luna', label: 'Luna (Indigo / Pink)' },
  { id: 'dark', label: 'Midnight Slate' },
  { id: 'onyx', label: 'Onyx (Pitch Black / Blue)' },
  { id: 'sky_blue', label: 'Sky Blue' },
  { id: 'zone', label: 'Zone (Black / Yellow)' },
  { id: 'flix', label: 'Flix (Cinema Red)' },
  { id: 'mary', label: 'Mary (Plum / Rose)' },
  { id: 'hula', label: 'Hula (Deep Teal)' },
  { id: 'frost', label: 'Frost (Ice Blue)' },
  { id: 'ember', label: 'Ember (Warm Copper)' },
  { id: 'jade', label: 'Jade (Emerald / Gold)' },
  { id: 'dusk', label: 'Dusk (Lavender)' },
  { id: 'mesa', label: 'Mesa (Sand / Aqua)' }
];

interface SettingsViewProps {
  settings: AppSettings;
  onUpdate: (next: AppSettings) => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ settings, onUpdate }) => {
  const patch = (partial: Partial<AppSettings>) => {
    void onUpdate({ ...settings, ...partial });
  };

  const patchMpv = (partial: Partial<AppSettings['mpvVideo']>) => {
    void onUpdate({ ...settings, mpvVideo: { ...settings.mpvVideo, ...partial } });
  };

  return (
    <div className="view-pad settings-grid">
      <section className="card">
        <h3>
          <Sliders size={16} /> Appearance & Player Engine
        </h3>
        <div className="form-stack">
          <div className="form-grid-2">
            <label>
              <span>Theme (IPTV Player Zero Palettes)</span>
              <select
                value={settings.theme}
                onChange={(e) => patch({ theme: e.target.value as ThemeName })}
              >
                {IPZ_THEMES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>

            <label>
              <span>Default Playback Engine</span>
              <select
                value={settings.engine}
                onChange={(e) => patch({ engine: e.target.value as AppSettings['engine'] })}
              >
                <option value="auto">Auto (Inline Direct → FFmpeg Compat)</option>
                <option value="inapp">Inline Direct Only (HLS.js / MPEG-TS)</option>
                <option value="mpv">External MPV Window (PiP / Full Codecs)</option>
              </select>
            </label>
          </div>

          <div className="form-grid-2">
            <label>
              <span>Stream Buffer Preset</span>
              <select
                value={settings.bufferProfile || 'instant'}
                onChange={(e) => patch({ bufferProfile: e.target.value as BufferProfile })}
              >
                <option value="instant">Instant Zap (Low Latency)</option>
                <option value="balanced">Balanced</option>
                <option value="anti_buffer">Anti-Buffer Max</option>
              </select>
            </label>

            <label>
              <span>Xtream Live Format</span>
              <select
                value={settings.xtreamOutput}
                onChange={(e) => patch({ xtreamOutput: e.target.value as 'm3u8' | 'ts' })}
              >
                <option value="ts">.ts (Fastest Live)</option>
                <option value="m3u8">.m3u8 (HLS)</option>
              </select>
            </label>

            <label>
              <span>TV Guide Timeline Hours</span>
              <input
                type="number"
                min={2}
                max={12}
                value={settings.epgWindowHours}
                onChange={(e) => patch({ epgWindowHours: Number(e.target.value) || 3 })}
              />
            </label>
          </div>

          <label>
            <span>MPV Executable Path</span>
            <div className="row-gap">
              <input style={{ flex: 1 }} value={settings.mpvPath} onChange={(e) => patch({ mpvPath: e.target.value })} />
              <button
                className="btn btn-sm"
                onClick={async () => {
                  const fp = await window.zeroApi.pickFile([{ name: 'Executable', extensions: ['exe'] }]);
                  if (fp) patch({ mpvPath: fp });
                }}
              >
                <FolderOpen size={13} /> Browse
              </button>
            </div>
          </label>

          <label>
            <span>FFmpeg Executable Path (Compatibility Transcode + DVR)</span>
            <div className="row-gap">
              <input
                style={{ flex: 1 }}
                value={settings.ffmpegPath}
                onChange={(e) => patch({ ffmpegPath: e.target.value })}
              />
              <button
                className="btn btn-sm"
                onClick={async () => {
                  const fp = await window.zeroApi.pickFile([{ name: 'Executable', extensions: ['exe'] }]);
                  if (fp) patch({ ffmpegPath: fp });
                }}
              >
                <FolderOpen size={13} /> Browse
              </button>
            </div>
          </label>

          <label>
            <span>Recordings Folder</span>
            <div className="row-gap">
              <input
                style={{ flex: 1 }}
                value={settings.recordingsDir}
                onChange={(e) => patch({ recordingsDir: e.target.value })}
              />
              <button
                className="btn btn-sm"
                onClick={async () => {
                  const dir = await window.zeroApi.pickFolder();
                  if (dir) patch({ recordingsDir: dir });
                }}
              >
                <FolderOpen size={13} /> Folder
              </button>
            </div>
          </label>
        </div>
      </section>

      <section className="card">
        <h3>
          <Shield size={16} /> Picture Adjustments & Parental Filter
        </h3>
        <div className="form-stack">
          <div className="form-grid-2">
            <label>
              <span>MPV Hardware Decoding</span>
              <select
                value={settings.mpvVideo.hwdec}
                onChange={(e) => patchMpv({ hwdec: e.target.value as AppSettings['mpvVideo']['hwdec'] })}
              >
                <option value="auto-safe">auto-safe (Recommended)</option>
                <option value="auto">auto</option>
                <option value="no">Software (CPU)</option>
              </select>
            </label>

            <label>
              <span>Aspect Ratio</span>
              <select
                value={settings.mpvVideo.aspect}
                onChange={(e) => patchMpv({ aspect: e.target.value as AppSettings['mpvVideo']['aspect'] })}
              >
                <option value="auto">Auto</option>
                <option value="16:9">16:9</option>
                <option value="4:3">4:3</option>
                <option value="21:9">21:9</option>
              </select>
            </label>
          </div>

          <div className="form-grid-2">
            <label>
              <span>Brightness ({settings.mpvVideo.brightness})</span>
              <input
                type="range"
                min={-40}
                max={40}
                value={settings.mpvVideo.brightness}
                onChange={(e) => patchMpv({ brightness: Number(e.target.value) })}
              />
            </label>
            <label>
              <span>Contrast ({settings.mpvVideo.contrast})</span>
              <input
                type="range"
                min={-40}
                max={40}
                value={settings.mpvVideo.contrast}
                onChange={(e) => patchMpv({ contrast: Number(e.target.value) })}
              />
            </label>
          </div>

          <div className="form-grid-2">
            <label>
              <span>Saturation ({settings.mpvVideo.saturation})</span>
              <input
                type="range"
                min={-40}
                max={40}
                value={settings.mpvVideo.saturation}
                onChange={(e) => patchMpv({ saturation: Number(e.target.value) })}
              />
            </label>
            <label>
              <span>Gamma ({settings.mpvVideo.gamma})</span>
              <input
                type="range"
                min={-40}
                max={40}
                value={settings.mpvVideo.gamma}
                onChange={(e) => patchMpv({ gamma: Number(e.target.value) })}
              />
            </label>
          </div>

          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={settings.mpvVideo.alwaysOnTopPiP}
              onChange={(e) => patchMpv({ alwaysOnTopPiP: e.target.checked })}
            />
            <span>Frameless Always-on-Top PiP when launching MPV</span>
          </label>

          <hr className="sep" />

          <div className="muted small" style={{ color: '#34d399', fontWeight: 600 }}>
            Adult / 18+ / XXX categories, channels, and movies: Permanently Disabled
          </div>
        </div>
      </section>
    </div>
  );
};
