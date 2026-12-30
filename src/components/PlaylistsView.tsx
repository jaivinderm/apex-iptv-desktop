import React, { useState } from 'react';
import { FileUp, FolderOpen, Layers, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { PlaylistProfile, PlaylistType } from '../../core/types';
import { parseProviderInput } from '../../core/urlSanitizer';

interface PlaylistsViewProps {
  playlists: PlaylistProfile[];
  activePlaylistId: string;
  combinedView: boolean;
  syncingId: string;
  onToggleCombined: (enabled: boolean) => void;
  onSelectActive: (id: string) => void;
  onSavePlaylist: (profile: PlaylistProfile) => Promise<void>;
  onDeletePlaylist: (id: string) => Promise<void>;
  onSyncPlaylist: (id: string) => Promise<void>;
  onImportXmltv: (playlistId: string) => Promise<void>;
}

export const PlaylistsView: React.FC<PlaylistsViewProps> = ({
  playlists,
  activePlaylistId,
  combinedView,
  syncingId,
  onToggleCombined,
  onSelectActive,
  onSavePlaylist,
  onDeletePlaylist,
  onSyncPlaylist,
  onImportXmltv
}) => {
  const [editing, setEditing] = useState<PlaylistProfile | null>(null);
  const [type, setType] = useState<PlaylistType>('xtream');
  const [name, setName] = useState('');
  const [serverUrl, setServerUrl] = useState('');
  const [backupText, setBackupText] = useState('');
  const [macAddress, setMacAddress] = useState('00:1A:79:00:00:01');
  const [serialNumber, setSerialNumber] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [xtreamOutput, setXtreamOutput] = useState<'m3u8' | 'ts'>('m3u8');
  const [epgUrl, setEpgUrl] = useState('');
  const [userAgent, setUserAgent] = useState('');
  const [autoHint, setAutoHint] = useState('');

  const resetForm = () => {
    setEditing(null);
    setType('xtream');
    setName('');
    setServerUrl('');
    setBackupText('');
    setMacAddress('00:1A:79:00:00:01');
    setSerialNumber('');
    setUsername('');
    setPassword('');
    setXtreamOutput('m3u8');
    setEpgUrl('');
    setUserAgent('');
    setAutoHint('');
  };

  const loadForEdit = (p: PlaylistProfile) => {
    setEditing(p);
    setType(p.type);
    setName(p.name);
    setServerUrl(p.serverUrl);
    setBackupText((p.backupUrls || []).join('\n'));
    setMacAddress(p.macAddress || '00:1A:79:00:00:01');
    setSerialNumber(p.serialNumber || '');
    setUsername(p.username || '');
    setPassword(p.password || '');
    setXtreamOutput(p.xtreamOutput || 'm3u8');
    setEpgUrl(p.epgUrl || '');
    setUserAgent(p.userAgent || '');
    setAutoHint('');
  };

  const handleSmartUrlChange = (raw: string) => {
    setServerUrl(raw);
    if (!raw.includes('http://') && !raw.includes('https://')) {
      setAutoHint('');
      return;
    }
    const parsed = parseProviderInput(raw);
    if (parsed.username && parsed.password) {
      setType('xtream');
      setServerUrl(parsed.serverUrl);
      setUsername(parsed.username);
      setPassword(parsed.password);
      if (parsed.xtreamOutput) setXtreamOutput(parsed.xtreamOutput);
      setAutoHint(`Extracted Xtream host (${parsed.serverUrl}) and credentials automatically.`);
    } else if (parsed.serverUrl !== raw.trim()) {
      setAutoHint(`Clean URL detected: ${parsed.serverUrl}`);
    } else {
      setAutoHint('');
    }
  };

  const handleBrowseM3u = async () => {
    const picked = await window.zeroApi.pickFile([{ name: 'M3U Playlists', extensions: ['m3u', 'm3u8'] }]);
    if (picked) {
      setType('m3u');
      setServerUrl(picked);
      if (!name) setName(picked.split(/[/\\]/).pop() || 'Local M3U');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverUrl.trim()) return;
    const parsed = parseProviderInput(serverUrl);
    const finalUrl = type === 'm3u' && !parsed.username ? parsed.serverUrl : parsed.serverUrl;
    const profile: PlaylistProfile = {
      id: editing?.id || `pl-${Date.now()}`,
      name: name.trim() || `${type.toUpperCase()} Playlist`,
      type,
      serverUrl: finalUrl,
      backupUrls: backupText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
      macAddress: macAddress.trim() || '00:1A:79:00:00:01',
      serialNumber: serialNumber.trim(),
      username: (username || parsed.username || '').trim(),
      password: (password || parsed.password || '').trim(),
      xtreamOutput,
      epgUrl: epgUrl.trim(),
      userAgent: userAgent.trim(),
      enabled: editing?.enabled ?? true,
      lastSyncedAt: editing?.lastSyncedAt
    };
    await onSavePlaylist(profile);
    resetForm();
  };

  return (
    <div className="view-pad two-col-view">
      <section className="card">
        <div className="view-header">
          <div>
            <h2>Playlists</h2>
            <p className="muted small">Switch active portal or combine all playlists into one guide.</p>
          </div>
          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={combinedView}
              onChange={(e) => onToggleCombined(e.target.checked)}
            />
            <Layers size={14} /> Combined View
          </label>
        </div>

        <div className="list-stack">
          {playlists.length === 0 && (
            <p className="muted">No playlists configured yet. Paste your Xtream, Stalker, or M3U link on the right.</p>
          )}

          {playlists.map((p) => {
            const isActive = p.id === activePlaylistId;
            return (
              <div key={p.id} className={`pl-card ${isActive ? 'pl-active' : ''}`}>
                <div className="pl-info" onClick={() => onSelectActive(p.id)}>
                  <div className="row-gap">
                    <strong>{p.name}</strong>
                    <span className="pill">{p.type.toUpperCase()}</span>
                    {isActive && <span className="pill pill-accent">Active</span>}
                  </div>
                  <div className="muted small truncate">{p.serverUrl}</div>
                  <div className="muted small">
                    {p.lastSyncedAt
                      ? `Synced ${new Date(p.lastSyncedAt).toLocaleString()}`
                      : 'Not synced yet — click Sync'}
                  </div>
                </div>
                <div className="row-gap">
                  <button
                    className="btn btn-sm btn-primary"
                    disabled={syncingId === p.id}
                    onClick={() => void onSyncPlaylist(p.id)}
                  >
                    <RefreshCw size={13} className={syncingId === p.id ? 'spin' : ''} />{' '}
                    {syncingId === p.id ? 'Syncing...' : 'Sync'}
                  </button>
                  <button className="btn btn-sm" onClick={() => void onImportXmltv(p.id)} title="Import XMLTV File">
                    <FileUp size={13} /> XMLTV
                  </button>
                  <button className="btn btn-sm" onClick={() => loadForEdit(p)}>
                    Edit
                  </button>
                  <button className="btn btn-sm btn-danger" onClick={() => void onDeletePlaylist(p.id)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="card">
        <div className="view-header">
          <h3>{editing ? `Edit: ${editing.name}` : 'Add Playlist'}</h3>
          {editing && (
            <button className="btn btn-sm" onClick={resetForm}>
              Cancel Edit
            </button>
          )}
        </div>

        <form className="form-stack" onSubmit={handleSubmit}>
          <div className="row-gap">
            {(['xtream', 'stalker', 'm3u', 'direct'] as const).map((t) => (
              <button
                key={t}
                type="button"
                className={`btn btn-sm ${type === t ? 'btn-primary' : ''}`}
                onClick={() => setType(t)}
              >
                {t === 'xtream'
                  ? 'Xtream Codes'
                  : t === 'stalker'
                    ? 'Stalker / MAG STB'
                    : t === 'm3u'
                      ? 'M3U URL / File'
                      : 'Direct URLs'}
              </button>
            ))}
          </div>

          <label>
            <span>Playlist Name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Main IPTV" />
          </label>

          <label>
            <span>
              {type === 'm3u'
                ? 'M3U Link or File Path'
                : type === 'direct'
                  ? 'Direct Stream URL(s) — one per line (or Title|URL)'
                  : 'Server / Portal URL (paste full M3U/Xtream line — auto-parsed)'}
            </span>
            <div className="row-gap">
              {type === 'direct' ? (
                <textarea
                  rows={4}
                  style={{ flex: 1 }}
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder={'News Live|https://example.com/live.m3u8\nMovie|https://example.com/video.mp4'}
                />
              ) : (
                <input
                  style={{ flex: 1 }}
                  value={serverUrl}
                  onChange={(e) => handleSmartUrlChange(e.target.value)}
                  placeholder={type === 'stalker' ? 'http://portal.example:8080/c/' : 'http://server.example:8000'}
                />
              )}
              {type === 'm3u' && (
                <button type="button" className="btn btn-sm" onClick={() => void handleBrowseM3u()}>
                  <FolderOpen size={13} /> File
                </button>
              )}
            </div>
            {autoHint && <div className="hint-ok">{autoHint}</div>}
          </label>

          {type === 'stalker' && (
            <div className="form-grid-2">
              <label>
                <span>MAC Address</span>
                <input value={macAddress} onChange={(e) => setMacAddress(e.target.value)} />
              </label>
              <label>
                <span>Serial Number (optional)</span>
                <input value={serialNumber} onChange={(e) => setSerialNumber(e.target.value)} placeholder="Auto if blank" />
              </label>
            </div>
          )}

          {type === 'xtream' && (
            <>
              <div className="form-grid-2">
                <label>
                  <span>Username</span>
                  <input value={username} onChange={(e) => setUsername(e.target.value)} />
                </label>
                <label>
                  <span>Password</span>
                  <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
                </label>
              </div>
              <label>
                <span>Backup URLs (optional, one per line)</span>
                <textarea rows={2} value={backupText} onChange={(e) => setBackupText(e.target.value)} />
              </label>
            </>
          )}

          <div className="form-grid-2">
            <label>
              <span>XMLTV EPG URL (optional)</span>
              <input value={epgUrl} onChange={(e) => setEpgUrl(e.target.value)} placeholder="Auto for Xtream/Stalker" />
            </label>
            <label>
              <span>Custom User-Agent (optional)</span>
              <input value={userAgent} onChange={(e) => setUserAgent(e.target.value)} placeholder="VLC / MAG250" />
            </label>
          </div>

          <button type="submit" className="btn btn-primary">
            <Plus size={14} /> {editing ? 'Update & Sync' : 'Save & Sync Playlist'}
          </button>
        </form>
      </section>
    </div>
  );
};
