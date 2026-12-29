import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';

async function web(answer: (url: string) => [number, object]) {
  const home = mkdtempSync(join(tmpdir(), 'web-')), opened = join(home, 'opened');
  const there = createServer((req, res) => { const [code, body] = answer(req.url!); res.writeHead(code).end(JSON.stringify(body)); });
  try {
    await new Promise<void>(done => there.listen(0, '127.0.0.1', done));
    const port = String((there.address() as AddressInfo).port);
    for (const name of ['open', 'xdg-open']) { writeFileSync(join(home, name), `#!/bin/sh\necho "$1" > '${opened}.new'; mv '${opened}.new' '${opened}'\n`); chmodSync(join(home, name), 0o755); }
    const result = await promisify(execFile)(process.execPath, ['--import', 'tsx', 'src/index.ts', '--web'], {
      env: { ...process.env, OPENRAPPTER_HOME: home, OPENRAPPTER_PORT: port, PATH: `${home}${delimiter}${process.env.PATH}` }, timeout: 60_000,
    }).catch(error => error as { stdout: string; stderr: string; code: number });
    const said = result.stdout + result.stderr;
    if (!('code' in result)) await vi.waitFor(() => expect(existsSync(opened)).toBe(true), 10_000); // It does not wait for the browser.
    return { port, said, failed: 'code' in result, opened: existsSync(opened) && readFileSync(opened, 'utf8').trim() };
  } finally { there.close(); rmSync(home, { recursive: true, force: true }); }
}
const health = { status: 'ok', checks: { gateway: true } };

// Windows opens a page with a word of its shell, which nothing can stand in for.
it.skipIf(process.platform === 'win32')('opens the page of the gateway that runs already, and starts no second one', async () => {
  const { port, said, opened } = await web(() => [200, health]);
  expect(said).toContain(`http://127.0.0.1:${port}`);
  expect(opened).toBe(`http://127.0.0.1:${port}`);
}, 80_000);

it('says so when the gateway has no page, or when another program has the port', async () => {
  const bare = await web(url => url === '/health' ? [200, health] : [404, {}]);
  expect(bare).toMatchObject({ failed: true, opened: false, said: expect.stringContaining('started without its page') });
  const other = await web(() => [200, { hello: 'from something else' }]);
  expect(other).toMatchObject({ failed: true, opened: false, said: expect.stringContaining(`Another program uses port ${other.port}`) });
}, 150_000);
