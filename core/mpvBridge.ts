import { ChildProcess, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';
import type { MpvVideoSettings, RecordingEntry } from './types';

function findExistingExecutable(candidates: string[]): string {
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return '';
}

function findOnPath(exeName: string): string {
  const pathEnv = process.env.PATH || '';
  for (const dir of pathEnv.split(path.delimiter)) {
    const trimmed = dir.trim();
    if (!trimmed) continue;
    const candidate = path.join(trimmed, exeName);
    if (fs.existsSync(candidate)) return candidate;
  }
  return '';
}

export function detectMediaBinaries(customMpv?: string, customFfmpeg?: string): {
  mpvPath: string;
  ffmpegPath: string;
} {
  const ipzBin = 'C:\\Program Files\\IPTV Player Zero\\bin';
  const localAppData = process.env.LOCALAPPDATA || '';
  const userProfile = process.env.USERPROFILE || '';
  const mpvPath = findExistingExecutable([
    customMpv || '',
    path.join(ipzBin, 'mpv.exe'),
    'C:\\ProgramData\\chocolatey\\bin\\mpv.exe',
    userProfile ? path.join(userProfile, 'scoop', 'shims', 'mpv.exe') : '',
    findOnPath('mpv.exe')
  ]);
  const ffmpegPath = findExistingExecutable([
    customFfmpeg || '',
    path.join(ipzBin, 'ffmpeg.exe'),
    'C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe',
    userProfile ? path.join(userProfile, 'scoop', 'shims', 'ffmpeg.exe') : '',
    localAppData ? path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe') : '',
    findOnPath('ffmpeg.exe')
  ]);
  return { mpvPath, ffmpegPath };
}

export class MpvIpcController {
  private proc: ChildProcess | null = null;
  private pipeName = '';

  isRunning(): boolean {
    return Boolean(this.proc && !this.proc.killed);
  }

  async launch(
    mpvExecutable: string,
    streamUrl: string,
    title: string,
    headers: Record<string, string>,
    video: MpvVideoSettings
  ): Promise<void> {
    this.stop();
    if (!mpvExecutable || !fs.existsSync(mpvExecutable)) {
      throw new Error('mpv.exe not found. Set the MPV executable path in Settings.');
    }

    this.pipeName = `\\\\.\\pipe\\zerostream-mpv-${Date.now()}`;
    const args: string[] = [
      `--input-ipc-server=${this.pipeName}`,
      `--title=${title} — ZeroStream MPV`,
      `--hwdec=${video.hwdec}`,
      '--background=color',
      '--background-color=0.0/0.0/0.0',
      `--brightness=${video.brightness}`,
      `--contrast=${video.contrast}`,
      `--saturation=${video.saturation}`,
      `--gamma=${video.gamma}`,
      `--deinterlace=${video.deinterlace ? 'yes' : 'no'}`,
      '--stream-lavf-o-append=reconnect=1',
      '--stream-lavf-o-append=reconnect_streamed=1',
      '--stream-lavf-o-append=reconnect_delay_max=5',
      '--stream-lavf-o-append=reconnect_on_network_error=1',
      '--stream-lavf-o-append=reconnect_on_http_error=4xx,5xx'
    ];

    if (video.aspect !== 'auto') args.push(`--video-aspect-override=${video.aspect}`);
    if (video.alwaysOnTopPiP) args.push('--ontop', '--no-border', '--geometry=520x293');
    if (headers['User-Agent']) args.push(`--user-agent=${headers['User-Agent']}`);
    if (headers.Referer) args.push(`--referrer=${headers.Referer}`);

    const extraHeaders = Object.entries(headers)
      .filter(([k]) => !['user-agent', 'referer'].includes(k.toLowerCase()))
      .map(([k, v]) => `${k}: ${v}`);
    if (extraHeaders.length) {
      args.push(`--http-header-fields=${extraHeaders.join(',')}`);
    }

    args.push(streamUrl);

    this.proc = spawn(mpvExecutable, args, {
      stdio: 'ignore',
      windowsHide: false
    });
    this.proc.on('close', () => {
      this.proc = null;
    });
  }

  async sendCommand(command: unknown[]): Promise<void> {
    if (!this.pipeName || !this.proc) return;
    await new Promise<void>((resolve) => {
      const sock = net.createConnection(this.pipeName, () => {
        sock.write(`${JSON.stringify({ command })}\n`);
        sock.end();
        resolve();
      });
      sock.on('error', () => resolve());
    });
  }

  stop(): void {
    if (this.proc) {
      this.proc.kill();
      this.proc = null;
    }
  }
}

export class StreamRecorderManager {
  private active = new Map<string, { entry: RecordingEntry; proc: ChildProcess }>();
  private completed: RecordingEntry[] = [];

  startRecording(
    ffmpegPath: string,
    recordingsDir: string,
    title: string,
    streamUrl: string,
    headers: Record<string, string>
  ): RecordingEntry {
    if (!ffmpegPath || !fs.existsSync(ffmpegPath)) {
      throw new Error('ffmpeg.exe not found. Configure FFmpeg path in Settings.');
    }
    fs.mkdirSync(recordingsDir, { recursive: true });
    const safeName = title.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 60) || 'recording';
    const filePath = path.join(recordingsDir, `${safeName}-${Date.now()}.ts`);

    const args: string[] = ['-y'];
    if (headers['User-Agent']) args.push('-user_agent', headers['User-Agent']);
    args.push('-i', streamUrl, '-c', 'copy', '-f', 'mpegts', filePath);

    const proc = spawn(ffmpegPath, args, { stdio: 'ignore', windowsHide: true });
    const entry: RecordingEntry = {
      id: `rec-${Date.now()}`,
      title,
      filePath,
      startedAt: Date.now(),
      active: true,
      sizeMb: 0
    };

    proc.on('close', () => {
      const rec = this.active.get(entry.id);
      if (rec) {
        this.active.delete(entry.id);
        const sizeMb = fs.existsSync(filePath)
          ? Math.round((fs.statSync(filePath).size / (1024 * 1024)) * 10) / 10
          : 0;
        this.completed.unshift({ ...rec.entry, active: false, sizeMb });
      }
    });

    this.active.set(entry.id, { entry, proc });
    return entry;
  }

  stopRecording(id: string): boolean {
    const rec = this.active.get(id);
    if (!rec) return false;
    rec.proc.kill('SIGTERM');
    return true;
  }

  listRecordings(recordingsDir: string): RecordingEntry[] {
    const live = Array.from(this.active.values()).map((r) => {
      const sizeMb = fs.existsSync(r.entry.filePath)
        ? Math.round((fs.statSync(r.entry.filePath).size / (1024 * 1024)) * 10) / 10
        : 0;
      return { ...r.entry, sizeMb };
    });
    const diskEntries: RecordingEntry[] = [];
    if (recordingsDir && fs.existsSync(recordingsDir)) {
      for (const f of fs.readdirSync(recordingsDir)) {
        if (!/\.(ts|mp4|mkv)$/i.test(f)) continue;
        const fp = path.join(recordingsDir, f);
        if (live.some((l) => l.filePath === fp)) continue;
        const stat = fs.statSync(fp);
        diskEntries.push({
          id: `disk-${f}`,
          title: f,
          filePath: fp,
          startedAt: stat.mtimeMs,
          active: false,
          sizeMb: Math.round((stat.size / (1024 * 1024)) * 10) / 10
        });
      }
    }
    return [...live, ...diskEntries.sort((a, b) => b.startedAt - a.startedAt)];
  }
}
