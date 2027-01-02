/** Constitution, article 1 and 2: this engine answers as the pinned Grail does, and an agent.py works here as it does there. The calls, the answers and
 * the stand-in model are the Grail's own (grail/PIN.txt), and the whole engine runs, as `raptr` starts it. */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { agentPython } from '../../agents/python.js';

const here = dirname(fileURLToPath(import.meta.url)), its = (name: string) => join(here, 'grail', name), root = resolve(here, '../../..'), convention = resolve(root, '../examples/convention');
interface Vector { id: string; lesson: string; method: string; path: string; body: { raw?: string } | null }
const { vectors } = JSON.parse(readFileSync(its('vectors.json'), 'utf8')) as { vectors: Vector[] };
const { scenarios } = JSON.parse(readFileSync(its('expected.json'), 'utf8')) as { scenarios: Record<string, Record<string, unknown>> };

/** Where this engine differs on purpose. Each needs its reason, and what is still checked. Nothing else may differ. */
const DIFFERS: Record<string, { why: string; still: (answer: Record<string, unknown>, grail: Record<string, unknown>) => void }> = {
  'health agents': { why: 'OpenRappter has agents of its own, and it names them too', still: (answer, grail) => expect(answer.agents).toEqual(expect.arrayContaining(grail.agents as string[])) },
};
const python = agentPython();

describe.skipIf(!python)('the Grail answers, and so does this engine', () => {
  const running: ChildProcess[] = [];
  let dir: string, home: string, at: string;
  // Only what a program needs to start: a channel or a key of whoever runs the tests is not for it.
  const bare = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|LANG|LC_\w+)$/i.test(name)));
  const free = () => new Promise<number>(done => { const one = createServer().listen(0, '127.0.0.1', () => { const { port } = one.address() as { port: number }; one.close(() => done(port)); }); });
  const start = (command: string, args: string[], env: object = {}) => { const one = spawn(command, args, { cwd: root, env: { ...bare, ...env }, stdio: 'ignore', windowsHide: true }); running.push(one); return one; };
  const chat = async (body: object) => await (await fetch(`${at}/chat`, { method: 'POST', body: JSON.stringify(body) })).json() as { response: string; agent_logs: string };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'grail-')); home = join(dir, '.openrappter'); mkdirSync(join(home, 'agents'), { recursive: true }); mkdirSync(join(home, 'needs'));
    copyFileSync(its('echo_agent.py'), join(home, 'agents', 'echo_agent.py'));
    const [model, port] = [await free(), await free()]; at = `http://127.0.0.1:${port}`;
    start(python![0], [...python!.slice(1), its('fake_model.py'), String(model)]);
    start(process.execPath, ['--import', 'tsx', 'src/index.ts', '--daemon'], { HOME: dir, USERPROFILE: dir, OPENRAPPTER_HOME: home, OPENRAPPTER_NEEDS_DIR: join(home, 'needs'), OPENRAPPTER_PORT: String(port), OPENRAPPTER_PYTHON: python!.length === 1 ? python![0] : '',
      OPENRAPPTER_COPILOT_CAPI_URL: `http://127.0.0.1:${model}`, COPILOT_GITHUB_TOKEN: 'gho_fake', OPENRAPPTER_MODEL: 'gpt-4o', OPENRAPPTER_NO_HOMEOSTASIS: '1' });
    await vi.waitFor(async () => { expect((await fetch(`${at}/health`)).status).toBe(200); expect((await fetch(`http://127.0.0.1:${model}/models`)).status).toBe(200); }, { timeout: 90_000, interval: 300 });
  }, 100_000);
  afterAll(async () => { for (const one of running) one.kill(); await vi.waitFor(() => rmSync(dir, { recursive: true, force: true }), { timeout: 10_000 }); });

  it.each(vectors.map(one => [one.id, one] as const))('%s', async (id, { method, path, body, lesson }) => {
    const answer = await fetch(at + path, { method, ...(method === 'POST' ? { body: body?.raw ?? JSON.stringify(body) } : {}) }), grail = scenarios[id];
    const text = await answer.text(), said = (() => { try { return JSON.parse(text) as Record<string, unknown>; } catch { return {}; } })();
    const seen: Record<string, unknown> = { ...said, code: answer.status, keys: Object.keys(said).sort(), has_version: typeof said.version === 'string' };
    if (DIFFERS[id]) return DIFFERS[id].still(seen, grail);
    expect(Object.fromEntries(Object.keys(grail).map(key => [key, seen[key]])), lesson).toEqual(grail);
  }, 60_000);

  it('a delegate is one agent.py: named by its guid it speaks, moved out it is gone, and it needs no model to do its work', async () => {
    expect(spawnSync(python![0], [...python!.slice(1), join(convention, 'convene.py'), 'lay', home], { encoding: 'utf8' })).toMatchObject({ status: 0, stderr: '' });
    const guid = (name: string) => readFileSync(join(home, 'rappters', name, 'guid'), 'utf8').trim(), said = { action: 'propose', title: 'One wire', rule: 'Every engine answers as the Grail.', proof: 'grail.test.ts fails.' };
    const ask = (name: string, tool: string, args: object) => chat({ user_input: `CALL ${tool} ${JSON.stringify(args)}`, user_guid: guid(name) });
    expect((await ask('skeptic', 'SkepticSpeaks', said)).agent_logs).toContain('"status": "on the record"');
    expect((await ask('skeptic', 'SkepticSpeaks', { ...said, proof: '' })).agent_logs).toContain('A rule without a proof is a wish');
    expect((await ask('skeptic', 'GrailSpeaks', said)).agent_logs).toBe("Agent 'GrailSpeaks' not found."); // Only the one who was named is loaded.
    const file = join(home, 'rappters', 'skeptic', 'agents', 'skeptic_delegate_agent.py'); renameSync(file, join(dir, 'aside.py'));
    expect((await ask('skeptic', 'SkepticSpeaks', said)).agent_logs).toBe("Agent 'SkepticSpeaks' not found.");
    renameSync(join(dir, 'aside.py'), file); expect((await ask('skeptic', 'SkepticSpeaks', said)).agent_logs).toContain('on the record');
  }, 90_000);
});
