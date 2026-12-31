import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as https from 'node:https';
import { URL } from 'node:url';
import { isHlsStreamUrl } from './playbackUtils';

interface RegisteredStream {
  targetUrl: string;
  headers: Record<string, string>;
}

const BLOCKED_AD_DOMAINS = [
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'googletagservices.com',
  'googletagmanager.com', 'google-analytics.com', 'popads.net', 'popcash.net',
  'propellerads.com', 'monetag.com', 'adsterra.com', 'exoclick.com',
  'trafficjunky.com', 'juicyads.com', 'hilltopads.net', 'clickadu.com',
  'adcash.com', 'outbrain.com', 'taboola.com', 'mgid.com', 'chaturbate.com', 'stripchat.com'
];

export function isBlockedAdHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, '');
  return BLOCKED_AD_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

const keepAliveHttp = new http.Agent({ keepAlive: true, maxSockets: 32 });
const keepAliveHttps = new https.Agent({ keepAlive: true, maxSockets: 32 });

/**
 * Local HTTP stream proxy + optional FFmpeg compatibility transcoder so
 * any IPTV stream (HLS, MPEG-TS, MKV, AC3/EAC3, HEVC) plays cleanly inside
 * the Electron inline player stage without CORS, redirect, or audio codec errors.
 */
export class LocalStreamProxy {
  private server: http.Server | null = null;
  private port = 0;
  private routes = new Map<string, RegisteredStream>();
  private ffmpegPath = '';

  setFfmpegPath(fp: string): void {
    this.ffmpegPath = fp;
  }

  async start(): Promise<number> {
    if (this.server && this.port > 0) return this.port;

    this.server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);
      const token = reqUrl.searchParams.get('id') || '';
      const directUrl = reqUrl.searchParams.get('u');
      const entry = this.routes.get(token);

      if (!entry && !directUrl) {
        res.writeHead(404);
        res.end('Unknown stream token');
        return;
      }

      const target = directUrl || entry!.targetUrl;
      const customHeaders = entry?.headers || {};

      if (reqUrl.pathname === '/transcode') {
        this.pipeFfmpegTranscode(target, customHeaders, res);
        return;
      }

      this.pipeUpstream(target, customHeaders, token, req.headers.range, res, 0);
    });

    await new Promise<void>((resolve) => {
      this.server!.listen(0, '127.0.0.1', () => {
        const addr = this.server!.address();
        this.port = typeof addr === 'object' && addr ? addr.port : 0;
        resolve();
      });
    });
    return this.port;
  }

  registerStream(targetUrl: string, headers: Record<string, string>): {
    proxyUrl: string;
    transcodeUrl: string;
  } {
    const id = `s-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    this.routes.set(id, { targetUrl, headers });
    return {
      proxyUrl: `http://127.0.0.1:${this.port}/stream?id=${encodeURIComponent(id)}`,
      transcodeUrl: `http://127.0.0.1:${this.port}/transcode?id=${encodeURIComponent(id)}`
    };
  }

  private pipeFfmpegTranscode(
    targetUrl: string,
    headers: Record<string, string>,
    clientRes: http.ServerResponse
  ): void {
    if (!this.ffmpegPath || !fs.existsSync(this.ffmpegPath)) {
      clientRes.writeHead(503);
      clientRes.end('FFmpeg executable not found for compatibility transcode.');
      return;
    }

    const headerLines = Object.entries(headers)
      .map(([k, v]) => `${k}: ${v}`)
      .join('\r\n');

    const reconnectArgs = isHlsStreamUrl(targetUrl)
      ? ['-reconnect', '1', '-reconnect_delay_max', '5']
      : ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5'];

    const args = [
      '-loglevel',
      'error',
      ...reconnectArgs,
      ...(headers['User-Agent'] ? ['-user_agent', headers['User-Agent']] : []),
      ...(headerLines ? ['-headers', `${headerLines}\r\n`] : []),
      '-i',
      targetUrl,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-tune',
      'zerolatency',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-ac',
      '2',
      '-b:a',
      '160k',
      '-f',
      'mp4',
      '-movflags',
      'frag_keyframe+empty_moov+default_base_moof',
      'pipe:1'
    ];

    const proc = spawn(this.ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

    clientRes.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache'
    });

    proc.stdout.pipe(clientRes);
    proc.on('error', () => {
      if (!clientRes.writableEnded) clientRes.end();
    });
    proc.on('close', () => {
      if (!clientRes.writableEnded) clientRes.end();
    });
    clientRes.on('close', () => {
      proc.kill('SIGTERM');
    });
  }

  private pipeUpstream(
    targetUrl: string,
    headers: Record<string, string>,
    token: string,
    rangeHeader: string | undefined,
    clientRes: http.ServerResponse,
    redirects: number
  ): void {
    if (redirects > 6) {
      clientRes.writeHead(502);
      clientRes.end('Too many redirects');
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      clientRes.writeHead(400);
      clientRes.end('Invalid URL');
      return;
    }

    if (isBlockedAdHostname(parsed.hostname)) {
      clientRes.writeHead(204);
      clientRes.end();
      return;
    }

    const mod = parsed.protocol === 'https:' ? https : http;
    const req = mod.request(
      parsed,
      {
        method: 'GET',
        agent: parsed.protocol === 'https:' ? keepAliveHttps : keepAliveHttp,
        headers: {
          'User-Agent': headers['User-Agent'] || 'VLC/3.0.20 LibVLC/3.0.20',
          Accept: '*/*',
          ...(headers.Referer ? { Referer: headers.Referer } : {}),
          ...(headers.Cookie ? { Cookie: headers.Cookie } : {}),
          ...(headers['X-User-Agent'] ? { 'X-User-Agent': headers['X-User-Agent'] } : {}),
          ...(rangeHeader ? { Range: rangeHeader } : {})
        },
        timeout: 20_000
      },
      (upRes) => {
        const status = upRes.statusCode || 200;
        if (status >= 300 && status < 400 && upRes.headers.location) {
          upRes.resume();
          const nextUrl = new URL(upRes.headers.location, parsed).toString();
          const setCookie = upRes.headers['set-cookie'];
          const nextHeaders = { ...headers };
          if (setCookie?.length) {
            const extra = setCookie.map((c) => c.split(';')[0]).join('; ');
            nextHeaders.Cookie = nextHeaders.Cookie ? `${nextHeaders.Cookie}; ${extra}` : extra;
          }
          this.pipeUpstream(nextUrl, nextHeaders, token, rangeHeader, clientRes, redirects + 1);
          return;
        }

        const ct = String(upRes.headers['content-type'] || '');
        const maybeM3u8 =
          /mpegurl/i.test(ct) ||
          /\.m3u8(\?|$)/i.test(parsed.pathname + parsed.search) ||
          ct.startsWith('text/');

        if (!maybeM3u8) {
          const outHeaders: Record<string, string> = {
            'Content-Type': ct || 'application/octet-stream',
            'Access-Control-Allow-Origin': '*'
          };
          if (upRes.headers['content-length']) outHeaders['Content-Length'] = String(upRes.headers['content-length']);
          if (upRes.headers['content-range']) outHeaders['Content-Range'] = String(upRes.headers['content-range']);
          if (upRes.headers['accept-ranges']) outHeaders['Accept-Ranges'] = String(upRes.headers['accept-ranges']);
          clientRes.writeHead(status, outHeaders);
          upRes.pipe(clientRes);
          return;
        }

        const chunks: Buffer[] = [];
        upRes.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        upRes.on('end', () => {
          const buf = Buffer.concat(chunks);
          const raw = buf.toString('utf8');
          if (!raw.trimStart().startsWith('#EXTM3U')) {
            clientRes.writeHead(status, {
              'Content-Type': ct || 'application/octet-stream',
              'Access-Control-Allow-Origin': '*'
            });
            clientRes.end(buf);
            return;
          }

          const wrapProxy = (uriStr: string) => {
            const abs = new URL(uriStr, parsed).toString();
            return `http://127.0.0.1:${this.port}/stream?id=${encodeURIComponent(token)}&u=${encodeURIComponent(abs)}`;
          };

          const rewritten = raw
            .split(/\r?\n/)
            .map((line) => {
              const t = line.trim();
              if (!t) return line;
              if (t.startsWith('#')) {
                return line.replace(/URI="([^"]+)"/gi, (_full, uri: string) => `URI="${wrapProxy(uri)}"`);
              }
              return wrapProxy(t);
            })
            .join('\n');

          clientRes.writeHead(status, {
            'Content-Type': 'application/vnd.apple.mpegurl',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-cache'
          });
          clientRes.end(rewritten);
        });
      }
    );

    req.on('error', (err) => {
      if (!clientRes.writableEnded && !clientRes.headersSent) {
        clientRes.writeHead(502);
        clientRes.end(err.message);
      }
    });
    clientRes.on('close', () => req.destroy());
    req.end();
  }

  stop(): void {
    this.server?.close();
    this.server = null;
  }
}
