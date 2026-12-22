import { createServer, type AddressInfo } from 'node:net';

// Ask the system for a port. A guessed one can be in use, by another connection (Linux hands out 32768 and up) or by
// another test file running at the same time.
export async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => { probe.once('error', reject).listen(0, '127.0.0.1', resolve); });
  const { port } = probe.address() as AddressInfo;
  await new Promise(resolve => probe.close(resolve));
  return port;
}
