/**
 * Which files of an app decide what its check says. A turn may not touch them: a change that also changes its own judge proves
 * nothing. Names tell most of them; the rest is found by reading the check as a shell, npm or make would.
 */
import { posix } from 'node:path';

const { basename, dirname, extname, join, normalize } = posix;

export const isTest = (path: string) => /(^|\/)(tests?|__tests__|specs?)\/./i.test(path) || /(\.|_|-)(test|spec)\.\w+$|^test_|^(check|tests?)\.\w+$/i.test(basename(path));
/** What decides which tests run, or how: a change there, or such a file put in, could make a red check green. */
export const decides = (path: string) => /^(package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|pnpm-workspace\.yaml|conftest\.py|sitecustomize\.py|usercustomize\.py|unittest\.py|pytest\.py|pytest\.ini|\.pytest\.ini|tox\.ini|noxfile\.py|setup\.cfg|pyproject\.toml|(gnu)?makefile|justfile|taskfile\.ya?ml|rakefile|\.rspec|cargo\.toml|go\.mod|deno\.jsonc?|bunfig\.toml|\.mocharc.*|\.babelrc.*|\.c8rc.*|\.nycrc.*|\.?(vitest|vite|jest|mocha|karma|playwright|ava|babel|cypress|wdio)\.\w*\.?config\.\w+|(vitest|vite|jest|karma|playwright|ava|babel|cypress|wdio)\.(config|workspace)\.\w+|tsconfig.*\.json|\.npmrc|\.gitattributes|\.gitmodules)$/i.test(basename(path))
  || /(^|\/)(__mocks__|node_modules)\//i.test(path);
/** What a test is held against, or starts from: snapshots, examples, set-up. New ones may come with a new test. */
export const holds = (path: string) => /(^|\/)(__snapshots__|[^/]+-snapshots|__fixtures__|fixtures?|test-?data|goldens?)\//i.test(path) || /\.(snap|snapshot|golden|approved|ambr)(\.\w+)*$/i.test(path)
  || /^(global[-_.]?(setup|teardown)|setup[-_.]?tests?|(vitest|jest|mocha|playwright|tests?|testing)[-_.]?(setup|teardown|utils?|helpers?|support|env|globals?))(\.\w+)+$/i.test(basename(path));

/** A shell line, or a script of them, as its commands and their words. Quotes are taken off; what the shell fills in stays as it is written. */
function commands(text: string): string[][] {
  const all: string[][] = [[]];
  const plain = text.replace(/\\\r?\n/g, ' ').replace(/(^|\s)#.*$/gm, '$1');
  for (const [, word, end] of plain.matchAll(/((?:"(?:\\.|[^"\\])*"|'[^']*'|\\.|[^\s;&|()<>"'`\\])+)|([;&|()`\n]+)/g)) {
    if (end) all.push([]);
    else all.at(-1)!.push(word.replace(/"((?:\\.|[^"\\])*)"|'([^']*)'|\\(.)/g, (_, a, b, c) => a?.replace(/\\(["\\$`])/g, '$1') ?? b ?? c));
  }
  return all.filter(words => words.length);
}

const wrapper = /^(env|cross-env|exec|time|nice|command|npx|bunx|pipx|sudo|xvfb-run|timeout|then|do|else|if|while|!|@)$/;
/** These only look at the files they are given, so naming one of the app's there does not make it the judge. Their settings file is. */
const looks = /^(eslint|prettier|tsc|ruff|flake8|mypy|pyright|black|pylint|biome|shellcheck|htmlhint|stylelint|test|\[|echo|ls|grep|rm|mkdir)$/;
const packages = /^(npm|pnpm|yarn|bun|run-s|run-p|npm-run-all|concurrently)$/;
const endings = ['', '.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.tsx', '.jsx', '.py', '.sh', '.json', '/index.js', '/index.mjs', '/index.cjs', '/index.ts', '/__main__.py', '/__init__.py'];
/** A folder of tools: what a script there takes from beside it is part of the script, not of the app. */
const tools = /(^|\/)(scripts?|tools?|tooling|ci|\.github|hack|dev|qa|checks?|verify|e2e)(\/|$)/i;

/** The files that `check` runs or is set up by, and what those run in turn. `files`: all of the app's; `read` gives the text of one. */
export async function steers(check: string[], files: string[], read: (path: string) => Promise<string>): Promise<Set<string>> {
  const there = new Set(files), found = new Set<string>(), done = new Set<string>();
  const text = async (path: string) => (await read(path).catch(() => '')).slice(0, 200_000);
  const at = (word: string, bases: string[]) => {
    const name = word.replace(/^--?[\w-]+=/, '').replace(/^.*[)}]\/|^\$\w+\/|^<rootDir>\/|^file:/, '').replace(/::?[\w:.[\]-]*$/, '');
    if (!name || name.startsWith('/')) return undefined;
    for (const base of bases) for (const end of endings) { const path = normalize(join(base, name) + end); if (there.has(path)) return path; }
    return undefined;
  };

  async function take(path: string | undefined, bases: string[]) {
    if (!path || found.has(path)) return;
    found.add(path);
    const own = dirname(path), kind = extname(path).toLowerCase();
    if (!/^(|\.(sh|bash|zsh|[cm]?[jt]sx?|py))$/.test(kind)) return;
    const said = await text(path);
    if (/^\.(sh|bash|zsh)$/.test(kind) || !kind && /^#!.*\b(ba|z|da)?sh\b/.test(said)) await script(said, [...new Set([...bases, own])]);
    else if (tools.test(own)) {
      const beside = kind === '.py' || !kind ? [...said.matchAll(/^\s*(?:from|import)\s+\.?([\w.]+)/gm)].map(m => m[1].replace(/\./g, '/')) : [...said.matchAll(/['"`](\.\/[^'"`\n]+)['"`]/g)].map(m => m[1]);
      for (const name of beside) await take(at(name, [own]) ?? at(name.replace(/\.js$/, '.ts'), [own]), bases);
    }
  }

  async function script(shell: string, bases: string[]) {
    let here = bases;
    for (const words of commands(shell)) {
      if (words[0] === 'cd' && words[1]) here = [...bases.map(base => normalize(join(base, words[1].replace(/^.*[)}]\//, '')))), ...bases];
      else await command(words, here);
    }
  }

  async function command(words: string[], bases: string[]) {
    let i = 0;
    while (i < words.length - 1 && (/^\w+=/.test(words[i]) || wrapper.test(basename(words[i])) || i > 0 && /^(-|\d+$)/.test(words[i]) && wrapper.test(basename(words[0])))) i++;
    const run = words.slice(i), who = basename(run[0]).replace(/^@/, ''), rest = run.slice(1);
    if (looks.test(who)) {
      for (const [n, word] of rest.entries()) if (/^(-c|-p|--config|--project|--rcfile|--config-file|--settings)$/.test(rest[n - 1] ?? '') || /^--(config|project|rcfile|config-file|settings)=/.test(word)) await take(at(word, bases), bases);
      return;
    }
    if (/^node$/.test(who) && /^(--check|-c)$/.test(rest[0] ?? '') || /^(ba|z|da)?sh$/.test(who) && rest[0] === '-n' || /^python/.test(who) && rest[0] === '-m' && /^(py_compile|compileall)$/.test(rest[1] ?? '')) return;
    if (packages.test(who) || who === 'node' && rest.some(w => /^--run(=|$)/.test(w))) await packaged(rest.map(w => w.replace(/^(npm:|--run=)/, '')));
    if (/^g?make$/.test(who)) await made(rest, bases);
    for (const [n, word] of run.entries()) {
      const path = at(who.startsWith('python') && rest[n - 2] === '-m' ? word.replace(/\./g, '/') : word, bases);
      if (path) await take(path, bases);
      else if (/\s/.test(word)) await script(word, bases);
    }
  }

  async function packaged(words: string[]) {
    const names = words.flatMap(w => /^(t|tst)$/.test(w) ? ['test'] : /^(ci|i|install)$/.test(w) ? ['preinstall', 'install', 'postinstall', 'prepare'] : [w]);
    for (const file of files.filter(f => basename(f) === 'package.json' && !/(^|\/)node_modules\//.test(f))) {
      let scripts: Record<string, unknown> = {};
      try { scripts = (JSON.parse(await text(file)) as { scripts?: Record<string, unknown> }).scripts ?? {}; } catch { continue; }
      const called = Object.keys(scripts).filter(key => names.some(name => name === key || name.endsWith('*') && key.startsWith(name.replace(/\*+$/, ''))));
      for (const key of called.flatMap(key => [`pre${key}`, key, `post${key}`])) {
        if (typeof scripts[key] !== 'string' || done.has(`${file} ${key}`)) continue;
        done.add(`${file} ${key}`);
        await script(scripts[key], [dirname(file)]);
      }
    }
  }

  async function made(words: string[], bases: string[]) {
    const file = words.map((w, n) => /^(-f|--file)$/.test(words[n - 1] ?? '') || /^--(make)?file=/.test(w) ? at(w, bases) : undefined).find(Boolean)
      ?? files.find(f => /^(gnu)?makefile$/i.test(basename(f)) && (bases.includes(dirname(f)) || words.includes('-C')));
    if (!file) return;
    const rules = new Map<string, { needs: string[]; does: string[] }>();
    let last: string[] = [];
    for (const row of (await text(file)).replace(/\\\r?\n/g, ' ').split('\n')) {
      const rule = /^([^\s#:=][^#:=]*)::?(?!=)([^#]*)/.exec(row);
      if (rule) {
        last = rule[1].trim().split(/\s+/);
        const [needs, ...inline] = rule[2].split(';');
        for (const name of last) { const r = rules.get(name) ?? { needs: [], does: [] }; r.needs.push(...needs.split(/\s+/).filter(Boolean)); r.does.push(...inline); rules.set(name, r); }
      } else if (/^\t/.test(row)) for (const name of last) rules.get(name)!.does.push(row.trim().replace(/^[@+-]+/, '').replace(/\$[({]MAKE[)}]/g, 'make'));
    }
    const goals = words.filter(w => rules.has(w));
    const make = async (goal: string) => {
      const rule = rules.get(goal);
      if (!rule || done.has(`${file} ${goal}`)) return;
      done.add(`${file} ${goal}`);
      for (const need of rule.needs) await make(need);
      for (const line of rule.does) await script(line.replace(/\$\$/g, '$'), [dirname(file)]);
    };
    for (const goal of goals.length ? goals : [...rules.keys()].filter(name => !name.startsWith('.')).slice(0, 1)) await make(goal);
  }

  await command(check, ['.']);
  // The set-up a runner's settings name, wherever it lies.
  for (const file of files.filter(f => decides(f) && /\.(json|jsonc|[cm]?[jt]s|ya?ml|ini|toml|cfg)$|rc$/i.test(f) && !/lock|(^|\/)node_modules\//i.test(f))) {
    const said = await text(file), names: string[] = [];
    for (const [, value] of said.matchAll(/["']?\b(?:setupFiles\w*|globalSetup|globalTeardown|testEnvironment|snapshotResolver|runner|testRunner|reporters?|require|import|transform|preset|setupFile|supportFile)\b["']?\s*[:=]\s*(\[[^\]]*\]|\{[^}]*\}|[^\n,}]+(?:\n\s+-[^\n]*)*|(?:\n\s+-[^\n]*)+)/g)) {
      names.push(...[...value.matchAll(/["'`]([^"'`\n]+)["'`]/g)].map(m => m[1]), ...value.split(/[\s,]+/).filter(w => /^[\w.@/-]+$/.test(w)));
    }
    if (/(vitest|vite|jest|karma|playwright|ava|cypress|wdio|mocha)/i.test(basename(file))) names.push(...[...said.matchAll(/(?:from|import|require\()\s*['"](\.{1,2}\/[^'"\n]+)['"]/g)].map(m => m[1]));
    for (const name of names) await take(at(name, [dirname(file)]), [dirname(file)]);
  }
  return found;
}
