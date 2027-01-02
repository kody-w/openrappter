import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { expect, it } from 'vitest';
import { TuiGatewayClient } from './gateway-client.js';

/** A port at which nobody answers. */
const nobody = async () => { const s = createServer().listen(0, '127.0.0.1'); await once(s, 'listening'); const { port } = s.address() as AddressInfo; s.close(); await once(s, 'close'); return port; };

it('says to the one who called that no gateway answers, and does not end the program', async () => {
  await expect(new TuiGatewayClient().connect(`ws://127.0.0.1:${await nobody()}`)).rejects.toThrow('ECONNREFUSED');
});

it('still tells who listens', async () => {
  const client = new TuiGatewayClient(), heard: Error[] = [];
  client.on('error', error => heard.push(error));
  await expect(client.connect(`ws://127.0.0.1:${await nobody()}`)).rejects.toThrow();
  expect(heard).toHaveLength(1);
});
