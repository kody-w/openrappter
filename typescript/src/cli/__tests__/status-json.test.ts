import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));

it('tells its status as JSON and nothing else, no address of a model, and also when the settings are broken', async () => {
  const home = mkdtempSync(join(tmpdir(), 'status-json-'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, OPENRAPPTER_HOME: home, OPENRAPPTER_NEEDS_DIR: join(home, 'needs'), OPENRAPPTER_PORT: '1', COPILOT_GITHUB_TOKEN: '', GITHUB_TOKEN: '', GH_TOKEN: '',
    GH_CONFIG_DIR: join(home, 'gh'), OPENRAPPTER_BRAINSTEM_TOKEN_FILE: join(home, 'none'), OPENRAPPTER_LOCAL_URL: 'http://kim:hidden@127.0.0.1:9/v1', OPENRAPPTER_LOCAL_MODEL: 'tea:1b' };
  const status = async () => { const { stdout } = await promisify(execFile)(process.execPath, ['--no-warnings', '--import', 'tsx', 'src/index.ts', 'status', '--json'], { cwd: root, env, timeout: 90_000 }); return { stdout, said: JSON.parse(stdout) }; };
  mkdirSync(join(home, 'agents'));
  writeFileSync(join(home, 'agents', 'loud_agent.js'), "console.log('LOUD'); setInterval(() => console.log('LATER'), 50); export function createAgent(BasicAgent) { return class extends BasicAgent { constructor() { super('Loud', { name: 'Loud', description: 'Loud.', parameters: { type: 'object', properties: {}, required: [] } }); } async perform() { return '{}'; } }; }\n");
  try {
    const { stdout, said } = await status();
    expect(said).toMatchObject({ home, running: false, local_model: { name: 'tea:1b' }, settings_fault: null, ai_closed_until: null });
    expect(said.agents).toEqual(expect.arrayContaining(['Memory', 'Loud'])); expect(stdout).not.toContain('hidden');
    writeFileSync(join(home, 'config.json'), '{broken');
    expect((await status()).said).toMatchObject({ running: null, machine: null, settings_fault: expect.stringMatching(/./) });
  } finally { rmSync(home, { recursive: true, force: true }); }
}, 200_000);
