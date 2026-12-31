# Apex IPTV — Windows Desktop Player

Electron + React + TypeScript IPTV player for Windows with native NSIS `.exe` installer.

## Features
- **All-Source Support**: Xtream Codes API, Stalker / MAG STB portals, M3U / M3U8 playlists (URL or local file), Direct Stream URLs (`Title|URL` or `http`, `https`, `rtsp`, `rtmp`, `.ts`, `.m3u8`, `.mpd`, `.mp4`, `.mkv`), and XMLTV EPG.
- **Adaptive Stream Engine**: Local Keep-Alive HTTP proxy (`hls.js` + `mpegts.js`) with FFmpeg compatibility transcode fallback, External MPV launch/PiP, selectable buffer presets (`Instant Zap`, `Balanced`, `Anti-Buffer Max`), in-place HLS recovery with 18s stall auto-recovery, and ad/tracker domain filtering.
- **Desktop Workspace**: Live TV 3-pane EPG guide, EPG timeline grid, 4-column Movie & Series poster grids with sorting and checklist group filters, 2x2 Multi-Screen mode, DVR recording, local video library, and multiple themes (`Apex Obsidian`, `Luna`, `Onyx`, `Flix`, etc.).

## Build & Package Windows Installer
```bash
pnpm install
pnpm run typecheck
pnpm test
pnpm run dist:win
```
The Windows installer (`Apex IPTV Setup 1.0.1.exe`) is output under `release/`.
