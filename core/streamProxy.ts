import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as https from 'node:https';
import { URL } from 'node:url';
import { buildFfmpegTranscodeArgs, isHlsStreamUrl } from './playbackUtils';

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
 * any IPTV stream (HLS, MPEG-TS, MKV, AC3/EAC3, HEVC, RTSP/RTMP) plays cleanly inside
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

      if (reqUrl.pathname === '/probe') {
        this.probeUpstream(target, customHeaders, res, 0);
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

  private buildRequestHeaders(headers: Record<string, string>, rangeHeader?: string): Record<string, string> {
    return {
      'User-Agent': headers['User-Agent'] || 'VLC/3.0.20 LibVLC/3.0.20',
      Accept: '*/*',
      ...(headers.Referer ? { Referer: headers.Referer } : {}),
      ...(headers.Cookie ? { Cookie: headers.Cookie } : {}),
      ...(headers['X-User-Agent'] ? { 'X-User-Agent': headers['X-User-Agent'] } : {}),
      ...(rangeHeader ? { Range: rangeHeader } : {})
    };
  }

  private probeUpstream(
    targetUrl: string,
    headers: Record<string, string>,
    clientRes: http.ServerResponse,
    redirects: number
  ): void {
    const sendJson = (payload: { kind: string; contentType?: string }) => {
      if (clientRes.writableEnded) return;
      clientRes.writeHead(200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-cache'
      });
      clientRes.end(JSON.stringify(payload));
    };

    if (redirects > 6 || !/^https?:\/\//i.test(targetUrl)) {
      sendJson({ kind: 'unknown' });
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      sendJson({ kind: 'unknown' });
      return;
    }

    if (isBlockedAdHostname(parsed.hostname)) {
      sendJson({ kind: 'unknown' });
      return;
    }

    const mod = parsed.protocol === 'https:' ? https : http;
    const req = mod.request(
      parsed,
      {
        method: 'GET',
        agent: parsed.protocol === 'https:' ? keepAliveHttps : keepAliveHttp,
        headers: this.buildRequestHeaders(headers),
        timeout: 4_000
      },
      (upRes) => {
        const status = upRes.statusCode || 200;
        if (status >= 300 && status < 400 && upRes.headers.location) {
          upRes.resume();
          const nextUrl = new URL(upRes.headers.location, parsed).toString();
          this.probeUpstream(nextUrl, headers, clientRes, redirects + 1);
          return;
        }

        const ct = String(upRes.headers['content-type'] || '').toLowerCase();
        if (/mpegurl/i.test(ct) || isHlsStreamUrl(parsed.pathname + parsed.search)) {
          upRes.destroy();
          sendJson({ kind: 'hls', contentType: ct });
          return;
        }
        if (/mp2t/i.test(ct) || /\.ts(\?|$)/i.test(parsed.pathname + parsed.search)) {
          upRes.destroy();
          sendJson({ kind: 'ts', contentType: ct });
          return;
        }

        let settled = false;
        const finish = (kind: string) => {
          if (settled) return;
          settled = true;
          upRes.destroy();
          sendJson({ kind, contentType: ct });
        };

        upRes.once('data', (chunk: Buffer | string) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          const head = buf.subarray(0, 64).toString('utf8').trimStart();
          if (head.startsWith('#EXTM3U')) {
            finish('hls');
          } else if (buf.length > 0 && buf[0] === 0x47 && (buf.length <= 188 || buf[188] === 0x47)) {
            finish('ts');
          } else if (/mp4|webm/i.test(ct)) {
            finish('mp4');
          } else {
            finish('unknown');
          }
        });
        upRes.once('end', () => finish('unknown'));
        upRes.once('error', () => finish('unknown'));
      }
    );

    req.on('timeout', () => {
      req.destroy();
      sendJson({ kind: 'unknown' });
    });
    req.on('error', () => sendJson({ kind: 'unknown' }));
    clientRes.on('close', () => req.destroy());
    req.end();
  }

  private pipeFfmpegTranscode(
    targetUrl: string,
    headers: Record<string, string>,
    clientRes: http.ServerResponse
  ): void {
    if (!this.ffmpegPath || !fs.existsSync(this.ffmpegPath)) {
      clientRes.writeHead(503, { 'Access-Control-Allow-Origin': '*' });
      clientRes.end('FFmpeg executable not found for compatibility transcode.');
      return;
    }

    const args = buildFfmpegTranscodeArgs(targetUrl, headers);
    const proc = spawn(this.ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

    let headersSent = false;
    let stderrTail = '';

    proc.stderr.on('data', (chunk: Buffer | string) => {
      const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      stderrTail = (stderrTail + text).slice(-2048);
    });

    proc.stdout.on('data', (chunk: Buffer) => {
      if (!headersSent) {
        headersSent = true;
        clientRes.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache'
        });
      }
      if (!clientRes.writableEnded) {
        clientRes.write(chunk);
      }
    });

    proc.on('error', (err) => {
      if (!headersSent && !clientRes.writableEnded) {
        headersSent = true;
        clientRes.writeHead(502, { 'Access-Control-Allow-Origin': '*' });
        clientRes.end(err.message);
      } else if (!clientRes.writableEnded) {
        clientRes.end();
      }
    });

    proc.on('close', (code) => {
      if (!headersSent && !clientRes.writableEnded) {
        headersSent = true;
        clientRes.writeHead(502, { 'Access-Control-Allow-Origin': '*' });
        clientRes.end(stderrTail.trim() || `FFmpeg exited with code ${code ?? -1}`);
      } else if (!clientRes.writableEnded) {
        clientRes.end();
      }
    });

    clientRes.on('close', () => {
      if (!proc.killed) proc.kill('SIGTERM');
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
        headers: this.buildRequestHeaders(headers, rangeHeader),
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
        const explicitM3u8 =
          /mpegurl/i.test(ct) || isHlsStreamUrl(parsed.pathname + parsed.search);

        const forwardDirect = (firstChunk?: Buffer) => {
          const outHeaders: Record<string, string> = {
            'Content-Type': ct || 'application/octet-stream',
            'Access-Control-Allow-Origin': '*'
          };
          if (upRes.headers['content-length']) outHeaders['Content-Length'] = String(upRes.headers['content-length']);
          if (upRes.headers['content-range']) outHeaders['Content-Range'] = String(upRes.headers['content-range']);
          if (upRes.headers['accept-ranges']) outHeaders['Accept-Ranges'] = String(upRes.headers['accept-ranges']);
          clientRes.writeHead(status, outHeaders);
          if (firstChunk && firstChunk.length > 0) {
            clientRes.write(firstChunk);
          }
          upRes.pipe(clientRes);
        };

        const collectAndRewriteM3u8 = (initialChunks: Buffer[]) => {
          const chunks: Buffer[] = [...initialChunks];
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
        };

        if (explicitM3u8) {
          collectAndRewriteM3u8([]);
          return;
        }

        if (ct.startsWith('text/')) {
          // Sniff only the first chunk so misconfigured live TS streams with text/plain are not buffered infinitely.
          upRes.once('data', (first: Buffer | string) => {
            const buf = Buffer.isBuffer(first) ? first : Buffer.from(first);
            if (buf.subarray(0, 64).toString('utf8').trimStart().startsWith('#EXTM3U')) {
              collectAndRewriteM3u8([buf]);
            } else {
              forwardDirect(buf);
            }
          });
          upRes.once('end', () => {
            if (!clientRes.headersSent) {
              clientRes.writeHead(status, { 'Content-Type': ct, 'Access-Control-Allow-Origin': '*' });
              clientRes.end();
            }
          });
          return;
        }

        forwardDirect();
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
