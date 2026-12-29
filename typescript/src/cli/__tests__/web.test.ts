import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

// Windows opens a page with a word of its shell, which nothing can stand in for.
it.skipIf(process.platform === 'win32')('opens the page of the gateway that runs already, and starts no second one', async () => {
  const home = mkdtempSync(join(tmpdir(), 'web-')), opened = join(home, 'opened');
  const gateway = createServer((_, res) => { res.end(JSON.stringify({ status: 'ok', checks: { gateway: true } })); });
  try {
    await new Promise<void>(done => gateway.listen(0, '127.0.0.1', done));
    const page = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
    for (const name of ['open', 'xdg-open']) { writeFileSync(join(home, name), `#!/bin/sh\necho "$1" > '${opened}'\n`); chmodSync(join(home, name), 0o755); }
    const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', 'src/index.ts', '--web'], {
      env: { ...process.env, OPENRAPPTER_HOME: home, OPENRAPPTER_PORT: page.split(':')[2], PATH: `${home}${delimiter}${process.env.PATH}` }, timeout: 60_000,
    });
    expect(stdout).toContain(page);
    expect(existsSync(opened) && readFileSync(opened, 'utf8').trim()).toBe(page);
  } finally { gateway.close(); rmSync(home, { recursive: true, force: true }); }
}, 70_000);
