import { lookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateRawSync, inflateSync } from 'node:zlib';
import { isPrivateIP } from './ssrf.js';

const MOST = 5_000_000, HOPS = 5;
export interface Got { ok: boolean; status: number; statusText: string; text: string; /** As it came, for what is no text. */ bytes: Buffer }

/** Some servers pack what they send without being asked. */
function unpacked(body: Buffer, how = ''): Buffer {
  const by = { gzip: gunzipSync, 'x-gzip': gunzipSync, deflate: (body[0] & 15) === 8 ? inflateSync : inflateRawSync, br: brotliDecompressSync }[how.trim().toLowerCase()];
  return by && body.length ? by(body, { maxOutputLength: MOST * 4 }) : body;
}

/** A page from the web, and never one of this computer or its network. A name says nothing about where it leads, and neither does a page that
 * sends you on: so the address is judged that is about to be connected to, each time. */
export async function publicGet(url: string, refused: (address: string) => boolean = isPrivateIP, stop?: AbortSignal): Promise<Got> {
  let at = new URL(url);
  for (let hop = 0; hop <= HOPS; hop++) {
    if (at.protocol !== 'http:' && at.protocol !== 'https:') throw new Error(`Only http and https are opened: ${at.protocol}`);
    const host = at.hostname.replace(/^\[|\]$/g, ''), no = () => new Error(`Access to private IP range blocked: ${host}`);
    if (isIP(host) && refused(host)) throw no();
    const { onward, ...got } = await new Promise<Got & { onward?: string }>((done, fail) => {
      const request = (at.protocol === 'https:' ? https : http).get(at, { agent: false, signal: stop ? AbortSignal.any([stop, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000), headers: { 'user-agent': 'OpenRappter', accept: 'text/html,text/*;q=0.9,*/*;q=0.8' },
        lookup: (name, options, back) => { lookup(name, { ...options, all: true }, (error, found: LookupAddress[]) => {
          if (error) return void back(error, '', 0);
          const good = found.filter(({ address }) => !refused(address));
          if (!good.length) return void back(no(), '', 0);
          if (options.all) (back as unknown as (e: null, all: LookupAddress[]) => void)(null, good); else back(null, good[0].address, good[0].family);
        }); } }, answer => {
        const status = answer.statusCode ?? 0, parts: Buffer[] = []; let size = 0;
        const said = (bytes: Buffer, onward?: string) => done({ ok: status >= 200 && status < 300, status, statusText: answer.statusMessage ?? '', text: bytes.toString('utf8'), bytes, onward });
        if ([301, 302, 303, 307, 308].includes(status) && answer.headers.location) { answer.destroy(); return said(Buffer.alloc(0), answer.headers.location); }
        const over = () => { try { said(unpacked(Buffer.concat(parts), answer.headers['content-encoding'])); } catch (error) { fail(error); } };
        answer.on('data', (part: Buffer) => { parts.push(part); if ((size += part.length) > MOST) { over(); answer.destroy(); } }).on('end', over).on('error', fail);
      });
      request.on('error', fail).on('upgrade', (_, socket) => socket.destroy()) // Nobody asked for another protocol.
        .on('close', () => fail(new Error('That page gave no answer.'))); // Whatever else ends it: whoever asked hears of it.
    });
    if (!onward) return got;
    at = new URL(onward, at);
  }
  throw new Error('That page sends you on again and again.');
}
