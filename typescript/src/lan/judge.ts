import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { readRegular, stat } from './holding-files.js';
import { command, runIsolated, scratch } from './judge-runner.js';
import { cap, hash } from './repos.js';

export interface Candidate {
  name: string;
  bytes: Buffer;
  copies: number;
  tests: Map<string, Buffer>;
}
export interface Verdict { score: number | null; notes: string }

const type = z.enum(['string', 'number', 'integer', 'boolean', 'array', 'object']);
const parameter = z.object({
  type, description: z.string().optional(), enum: z.string().array().optional(), items: z.object({ type }).optional(),
});
const report = z.object({
  name: z.string().trim().min(1), tested: z.boolean(),
  metadata: z.object({
    name: z.string(), description: z.string().trim().min(1),
    parameters: z.object({ type: z.literal('object'), properties: z.record(z.string().min(1), parameter),
      required: z.string().array().default([]) }),
  }),
}).refine(({ name, metadata: m }) => name === m.name &&
  new Set(m.parameters.required).size === m.parameters.required.length &&
  m.parameters.required.every(k => Object.hasOwn(m.parameters.properties, k)));

const js = `
import { BasicAgent } from './BasicAgent.mjs';
import { pathToFileURL } from 'node:url';
try {
  const mod = await import(pathToFileURL(process.argv[2]));
  const Agent = mod.createAgent(BasicAgent);
  const a = new Agent();
  if (!(a instanceof BasicAgent) || typeof a.perform !== 'function') throw Error('not an agent');
  const hook = a.selftest ?? mod.selftest;
  if (hook !== undefined && await hook.call(a) === false) throw Error('selftest failed');
  console.log(JSON.stringify({name:a.name, metadata:a.metadata, tested:hook !== undefined}));
} catch {
  console.log('Agent load or selftest failed');
  process.exitCode = 1;
}
`;
const py = `
import sys, json, inspect, importlib.util, asyncio
from openrappter.agents import basic_agent
sys.excepthook = lambda *args: print('Agent load or selftest failed')
sys.modules['basic_agent'] = basic_agent
spec = importlib.util.spec_from_file_location('candidate', sys.argv[1])
mod = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = mod
spec.loader.exec_module(mod)
cls, = [c for c in vars(mod).values() if inspect.isclass(c) and c.__module__ == mod.__name__
        and issubclass(c, basic_agent.BasicAgent) and c.perform != basic_agent.BasicAgent.perform]
a = cls()
if not callable(a.perform): raise TypeError('not an agent')
hook = getattr(a, 'selftest', getattr(mod, 'selftest', None))
if hook is not None:
    result = hook()
    if inspect.isawaitable(result): result = asyncio.run(result)
    if result is False: raise ValueError('selftest failed')
print(json.dumps(dict(name=a.name, metadata=a.metadata, tested=hook is not None)))
`;

// One real past call, in a sandbox of its own. Exit 3 only when the version broke by its own fault. One that says it could not
// do it is not held against. One that reaches outside itself is not tried at all: the sandbox withholds the network and files, so
// it may trip there on what it was refused, and a version that pretends must not win by that.
const broke = 3;
const outside = {
  js: /\b(?:import|require|fetch|process|globalThis|global|WebSocket|XMLHttpRequest|eval|Function)\b/,
  py: /^\s*(?:from|import)\s+(?!(?:basic_agent|openrappter\.agents\.basic_agent|__future__|json|re|math|datetime|random|string|textwrap|collections|itertools|functools|statistics|typing)\b)|^\s*import\s.*,|\b(?:open|eval|exec|__import__)\s*\(/m,
};
const jsCall = `
import { BasicAgent } from './BasicAgent.mjs';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const mod = await import(pathToFileURL(process.argv[2]));
const Agent = mod.createAgent(BasicAgent);
try { await new Agent().execute(JSON.parse(readFileSync(0, 'utf8'))); } catch (e) {
  const own = [TypeError, ReferenceError, RangeError, SyntaxError].some(kind => e instanceof kind);
  process.exit(own ? ${broke} : 0);
}
process.exit(0);
`;
const pyCall = `
import sys, json, inspect, importlib.util, asyncio
from openrappter.agents import basic_agent
sys.modules['basic_agent'] = basic_agent
spec = importlib.util.spec_from_file_location('candidate', sys.argv[1])
mod = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = mod
spec.loader.exec_module(mod)
cls, = [c for c in vars(mod).values() if inspect.isclass(c) and c.__module__ == mod.__name__
        and issubclass(c, basic_agent.BasicAgent) and c.perform != basic_agent.BasicAgent.perform]
try:
    result = cls().execute(**json.loads(sys.stdin.read()))
    if inspect.isawaitable(result): asyncio.run(result)
except Exception as e:
    own = isinstance(e, (NameError, TypeError, AttributeError, SyntaxError, RecursionError))
    sys.exit(${broke} if own else 0)
`;

async function runtime(python: boolean) {
  const path = fileURLToPath(new URL(python ? './basic_agent.py' : '../agents/BasicAgent.js', import.meta.url));
  if (stat(path)) return readFileSync(path, 'utf8');
  if (python) return readFileSync(new URL('../../../python/openrappter/agents/basic_agent.py', import.meta.url), 'utf8');
  const ts = await import('typescript');
  return ts.transpileModule(readFileSync(path.replace(/\.js$/, '.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

export function parseVerdict(code: number, stdout: string): Verdict {
  const lines = stdout.trim().split(/\r?\n/).map(s => s.trim());
  if (code && !stdout.trim()) throw new Error('Unable to judge: failed without stdout');
  const last = lines.at(-1)!;
  let score = 0;
  if (last.startsWith('SCORE:')) {
    const match = /^SCORE:\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)$/.exec(last);
    if (!match || !Number.isFinite(Number(match[1]))) throw new Error('Unable to judge: invalid SCORE');
    score = Number(match[1]);
  }
  let notes = '';
  for (const line of lines) {
    if (!line.startsWith('{')) continue;
    try {
      const value: unknown = JSON.parse(line)?.notes;
      const text = Array.isArray(value) ? value.filter(s => typeof s === 'string').join('; ') : value;
      if (typeof text === 'string') notes = text.replace(/\p{C}/gu, ' ').slice(0, 500);
    } catch (e) { if (!(e instanceof SyntaxError)) throw e; }
  }
  return { score: code ? null : score, notes };
}

function stage(dir: string, c: Candidate) {
  const file = join(dir, c.name);
  writeFileSync(file, c.bytes, { flag: 'wx' });
  for (const [name, bytes] of c.tests) writeFileSync(join(dir, name), bytes, { flag: 'wx' });
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  return file;
}

export async function judge(name: string, text?: string, life: string[] = []) {
  const python = name.endsWith('.py');
  const base = await runtime(python);
  const tool = text === undefined ? undefined : command(text);
  const runner = python ? py : js;
  const executable = python ? command('python3') : command('node');
  const digest = hash(JSON.stringify(['absorb-v2', hash(readFileSync(new URL(import.meta.url))), hash(base), executable.digest, tool?.digest]));
  function prepare(dir: string, c: Candidate) {
    const file = stage(dir, c);
    if (python) mkdirSync(join(dir, 'openrappter/agents'), { recursive: true });
    writeFileSync(join(dir, python ? 'openrappter/agents/basic_agent.py' : 'BasicAgent.mjs'), base, { flag: 'wx' });
    return file;
  }
  async function breaks(c: Candidate, call: string) {
    try {
      return await scratch(async dir => {
        const file = prepare(dir, c);
        const script = join(dir, python ? '_call.py' : '_call.mjs');
        writeFileSync(script, python ? pyCall : jsCall, { flag: 'wx' });
        return (await runIsolated(dir, [...executable.stage(dir), script, file], c.copies, call)).code === broke;
      });
    } catch (e) {
      // Slow or loud may be how it is. No sandbox at all stops the judging.
      if (e instanceof Error && /^Unable to judge: (?:timeout|too much output)$/.test(e.message)) return false;
      throw e;
    }
  }
  async function evaluate(c: Candidate): Promise<Verdict> {
    const loaded = await scratch(async dir => {
      const file = prepare(dir, c);
      const script = join(dir, python ? '_probe.py' : '_probe.mjs');
      writeFileSync(script, runner, { flag: 'wx' });
      const argv = executable.stage(dir);
      const result = await runIsolated(dir, [...argv, script, file], c.copies);
      if (result.code && !result.stdout.trim()) throw new Error('Unable to judge: load probe failed without stdout');
      if (result.code || !result.stdout.trim()) return;
      let data: unknown;
      try { data = JSON.parse(result.stdout.trim().split('\n').at(-1)!); }
      catch (e) { if (e instanceof SyntaxError) return; throw e; }
      const parsed = report.safeParse(data);
      if (!parsed.success) return;
      return parsed.data;
    });
    const external = tool && await scratch(async dir => {
      const file = stage(dir, c);
      const { code, stdout } = await runIsolated(dir, [...tool.stage(dir), file], c.copies);
      return parseVerdict(code, stdout);
    });
    if (!loaded) return { score: null, notes: 'Load, metadata or test failed' };
    for (const test of c.tests.keys()) {
      // Do not trust the files left behind by the load probe.
      const result = await scratch(dir => {
        prepare(dir, c);
        const args = python ? ['-m', 'unittest', test] : [test];
        return runIsolated(dir, [...executable.stage(dir), ...args], c.copies);
      });
      if (result.code) return { score: null, notes: `Failed ${test}` };
    }
    if (external) return external;
    let broken = false;
    const alone = !outside[python ? 'py' : 'js'].test(c.bytes.toString('utf8'));
    if (alone) for (const call of life) if (await breaks(c, call)) { broken = true; break; }
    const props = Object.values(loaded.metadata.parameters.properties);
    const docs = props.filter(p => p.description?.trim()).length;
    const tested = loaded.tested || c.tests.size > 0;
    const score = 6 + Number(tested) + 0.5 + (props.length ? 0.5 * docs / props.length : 0) - (broken ? 2 : 0);
    // No counts here: these notes are part of the question, and one more remembered use must not ask it again.
    return { score, notes: `${broken ? 'Broke on a past use. ' : ''}Loaded, described; ${docs}/${props.length} documented; ${tested ? 'tests passed' : 'no tests'}` };
  }
  return { digest, evaluate };
}

export async function weld(text: string, candidates: Candidate[], judgeText?: string) {
  const tool = command(text);
  return scratch(async dir => {
    const paths = candidates.map(c => {
      const folder = join(dir, hash(c.bytes));
      mkdirSync(folder);
      return stage(folder, c);
    });
    const output = join(dir, 'child');
    const input = JSON.stringify({ paths, judge: judgeText ?? 'default', output });
    const { code } = await runIsolated(dir, tool.stage(dir), 0, input);
    if (code) throw new Error('Collapser failed');
    if (!stat(output)) return;
    const bytes = readRegular(output, cap);
    if (!bytes) throw new Error('Invalid collapser output');
    return { bytes, by: tool.name, digest: tool.digest, 'welded-from': candidates.map(c => hash(c.bytes)) };
  });
}
