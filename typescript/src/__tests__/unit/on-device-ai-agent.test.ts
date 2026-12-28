import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { agentPython } from '../../agents/python.js';

/** Nothing here downloads, starts or asks anything: those parts of the agent are replaced, or stopped by a full disk. */
let home: string, file: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'on-device-')); file = join(home, 'agents', 'on_device_ai_agent.py');
  mkdirSync(join(home, 'agents')); cpSync('../organs/on-device-ai/on_device_ai_agent.py', file);
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function run(code: string, port = '1') {
  const [python, ...args] = agentPython()!;
  const { stdout, stderr, status } = spawnSync(python, [...args, '-c', `import importlib.util, json, sys, types
spec = importlib.util.spec_from_file_location("a", sys.argv[1]); a = importlib.util.module_from_spec(spec); spec.loader.exec_module(a)
a._launchctl = lambda *x: False
${code}`, file], { encoding: 'utf8', env: { ...process.env, OPENRAPPTER_HOME: home, ON_DEVICE_AI_HOME: join(home, 'ai'), ON_DEVICE_AI_PORT: port, PYTHONDONTWRITEBYTECODE: '1' } });
  expect(status, stderr).toBe(0);
  return stdout.trim();
}
const settings = () => JSON.parse(readFileSync(join(home, 'local-model.json'), 'utf8'));
const ready = 'a._cannot = a._download = a._serve = lambda *x: None; a._awake = lambda wait=0: True; a._ask_engine = lambda t: "ready"\n';

it.skipIf(process.platform === 'win32')('becomes the backup once it is ready, and leaves another choice alone', () => {
  run(`${ready}a.get_ready()`);
  expect(settings()).toMatchObject({ url: 'http://127.0.0.1:1/v1', only: false, share: false });
  writeFileSync(join(home, 'local-model.json'), '{"url":"pack:RAPPTER-2"}');
  expect(run(`${ready}print(a.get_ready()["summary"])`)).toContain('that was left as it is');
  expect(settings()).toEqual({ url: 'pack:RAPPTER-2' });
});

it.skipIf(process.platform === 'win32')('switches between the only model and the backup, and keeps it shared', () => {
  writeFileSync(join(home, 'local-model.json'), '{"url":"http://127.0.0.1:1/v1","share":true}');
  run('a._installed = lambda: True\na.OnDeviceAIAgent().perform(ask="use")'); expect(settings()).toMatchObject({ only: true, share: true });
  run('a._installed = lambda: True\na.OnDeviceAIAgent().perform(ask="use_copilot")'); expect(settings()).toMatchObject({ only: false, share: true });
});

it.skipIf(process.platform === 'win32')('never fills the disk: it says how much room is missing and fetches nothing', () => {
  expect(run(`a.shutil.disk_usage = lambda p: types.SimpleNamespace(free=12_000_000_000)
a._fetch = lambda *x: print("FETCHED")
try: a._download()
except RuntimeError as e: print(e)`)).toMatch(/^The disk needs \d+ GB more room first/);
  expect(existsSync(join(home, 'local-model.json'))).toBe(false);
});
