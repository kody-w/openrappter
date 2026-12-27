/**
 * A door for the separate browser that leads only to public addresses. A name says nothing about where it leads, and a redirect
 * or a page's own request is never seen by the agent, so each connection is judged here by the address it is about to be made to.
 */

import { lookup } from 'node:dns/promises';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { isPrivateIP } from '../infra/ssrf.js';

export const REFUSED = 'This address belongs to this computer or its network, and is not opened here.';

/** The address to connect to: the one that was judged, so the name cannot lead elsewhere a moment later. */
async function reach(host: string): Promise<string | undefined> {
  const { address } = await lookup(host.replace(/^\[|\]$/g, ''));
  return isPrivateIP(address) ? undefined : address;
}

export async function publicOnly(): Promise<{ server: string; close(): void }> {
  const open = new Set<Duplex>();
  const keep = <T extends Duplex>(socket: T): T => {
    open.add(socket);
    socket.on('error', () => socket.destroy()).on('close', () => open.delete(socket));
    return socket;
  };
  const door = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '');
      const address = await reach(url.hostname);
      if (!address || url.protocol !== 'http:') { response.writeHead(403, { 'content-type': 'text/plain' }); response.end(REFUSED); return; }
      const onward = http.request({ host: address, port: url.port || 80, method: request.method, path: url.pathname + url.search, headers: request.headers, agent: false }, answer => {
        response.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
        answer.on('error', () => response.destroy()).pipe(response);
      });
      onward.on('error', () => { if (response.headersSent) response.destroy(); else { response.writeHead(502); response.end(); } });
      response.on('close', () => onward.destroy());
      request.pipe(onward);
    } catch {
      if (!response.headersSent) response.writeHead(502);
      response.end();
    }
  });
  door.on('connection', keep);
  // https and web sockets
  door.on('connect', async (request, socket: Duplex, first: Buffer) => {
    try {
      const url = new URL(`http://${request.url}`);
      const address = await reach(url.hostname);
      if (socket.destroyed) return;
      if (!address) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
      const onward = keep(net.connect(Number(url.port || 80), address, () => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        onward.write(first);
        onward.pipe(socket).pipe(onward);
      }));
      onward.on('close', () => socket.destroy());
      socket.on('close', () => onward.destroy());
    } catch {
      socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    }
  });
  await new Promise<void>((done, fail) => door.once('error', fail).listen(0, '127.0.0.1', done));
  door.unref();
  return {
    server: `http://127.0.0.1:${(door.address() as AddressInfo).port}`,
    close: () => { door.close(); for (const socket of open) socket.destroy(); },
  };
}
