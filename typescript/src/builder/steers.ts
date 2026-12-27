/**
 * Which files of an app decide what its check says. A turn may not touch them: a change that also changes its own judge proves
 * nothing. Names tell most of them; the rest is found by reading the check as a shell, npm or make would. Only what a shell or an
 * interpreter runs counts, and the set-up a test runner loads: what a runner, bundler, copier or coverage tool is given is the app.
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

/** These start the program that comes after them. */
const wrapper = /^(env|cross-env|exec|time|nice|command|npx|bunx|pipx|uvx?|poetry|pipenv|pdm|rye|bundle|dotenv|c8|nyc|sudo|xvfb-run|timeout|then|do|else|elif|if|while|until|!|@|\{)$/;
const shell = /^(ba|z|da|k)?sh$/;
const interpreter = /^(node|deno|bun|tsx|ts-node|ts-node-esm|babel-node|vite-node|jiti|python[\d.]*|pypy3?|ruby|perl|php|lua|rscript|osascript|swift|go)$/i;
const packages = /^(npm|pnpm|yarn|bun|run-s|run-p|npm-run-all|concurrently)$/;
const runner = /^(vitest|jest|mocha|ava|tap|jasmine|playwright|cypress|wdio|karma|pytest|py\.test|c8|nyc|eslint|prettier|stylelint)$/;
/** Options that name a file to load before the tests. */
const loads = /^(-r|--require|--import|--loader|--experimental-loader|--test-reporter|--file|--setup-?files(-?after-?env)?|--global-?setup|--global-?teardown|--reporters?)$/i;
const settings = /^--(config|rcfile|config-file|settings)$/;
/** Options of an interpreter whose value is the next word, so that word is not the program. */
const valued = /^(-[rCWX]|--(require|import|loader|experimental-loader|conditions|test-reporter|test-reporter-destination|test-name-pattern|source|omit|include|rcfile|data-file|tsconfig|project|cwd))$/;
const endings = ['', '.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.tsx', '.jsx', '.py', '.sh', '.json'];
const starts = ['/index.js', '/index.mjs', '/index.cjs', '/index.ts', '/__main__.py'];
/** A folder of tools: what a script there takes from beside it is part of the script, not of the app. */
const tools = /(^|\/)(scripts?|tools?|tooling|ci|\.github|hack|dev|qa|checks?|verify|e2e)(\/|$)/i;

/** The files that `check` runs or is set up by, and what those run in turn. `files`: all of the app's; `read` gives the text of one. */
export async function steers(check: string[], files: string[], read: (path: string) => Promise<string>): Promise<Set<string>> {
  const there = new Set(files), found = new Set<string>(), done = new Set<string>();
  const text = async (path: string) => (await read(path).catch(() => '')).slice(0, 200_000);
  const at = (word: string, bases: string[]) => {
    const name = word.replace(/^.*[)}]\/|^\$\w+\/|^<rootDir>\/|^file:/, '');
    if (!name || name.startsWith('/')) return undefined;
    for (const base of bases) {
      const path = normalize(join(base, name));
      // A folder is the app, unless it is one of tools.
      for (const end of [...endings, ...tools.test(path) ? starts : []]) if (there.has(path + end)) return path + end;
    }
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

  async function script(text: string, bases: string[]) {
    let here = bases;
    const vars = new Map<string, string[]>();
    for (const words of commands(text)) {
      const set = words.length === 1 && /^(\w+)=(.+)$/.exec(words[0]);
      if (set) vars.set(set[1], [set[2]]);
      if (words[0] === 'for' && words[2] === 'in') vars.set(words[1], words.slice(3));
      else if (words[0] === 'cd' && words[1]) here = [...bases.map(base => normalize(join(base, words[1].replace(/^.*[)}]\//, '')))), ...bases];
      else {
        // `for t in a.sh b.sh; do sh "$t"`: once with each.
        const name = words.map(w => /^\$\{?(\w+)\}?$/.exec(w)?.[1]).find(n => n && vars.has(n));
        for (const value of name ? vars.get(name)! : ['']) await command(words.map(w => name && (w === `$${name}` || w === `\${${name}}`) ? value : w), here);
      }
    }
  }

  async function command(words: string[], bases: string[]): Promise<void> {
    for (const word of words) for (const [, inner] of word.matchAll(/\$\(([^()]+)\)|`[^`]+`/g)) if (inner) await script(inner, bases);
    const run = words.slice(words.findIndex(w => !/^\w+=/.test(w))), who = basename(run[0]).replace(/^@/, ''), rest = run.slice(1);
    if (/^\w+=/.test(run[0])) return;
    const load = async (word: string | undefined) => { if (word) await take(at(word, bases), bases); };

    if (wrapper.test(who)) {
      const known = rest.findIndex(w => [shell, interpreter, packages, runner].some(kind => kind.test(basename(w))));
      const next = known >= 0 ? known : rest.findIndex(w => !/^(-|\w+=|[\d.]+[smhd]?$|(run|exec)$)/.test(w));
      await options(who, next < 0 ? rest : rest.slice(0, next), bases);
      if (next >= 0) await command(rest.slice(next), bases);
    } else if (shell.test(who)) {
      let i = 0, code = false;
      for (; i < rest.length && /^[-+]/.test(rest[i]); i++) {
        if (/^-\w*n/.test(rest[i])) return;
        if (/^-\w*c/.test(rest[i])) code = true;
        if (/^[-+]\w*o$/.test(rest[i])) i++;
      }
      if (code) await script(rest[i] ?? '', bases); else await load(rest[i]);
    } else if (who === '.' || who === 'source') await load(rest[0]);
    else if (who === 'eval' || who === 'trap' || who === 'concurrently') for (const word of rest) await script(word, bases);
    else if (packages.test(who) && /^(exec|x|dlx|node)$/.test(rest[0] ?? '')) await command(rest[0] === 'node' ? rest : ['npx', ...rest.slice(1)], bases);
    else if (/^g?make$/.test(who)) await made(rest, bases);
    else if (interpreter.test(who) || who === 'coverage' && rest[0] === 'run') await interpreted(who, rest, bases);
    else {
      await options(who, rest, bases);
      if (run[0].includes('/')) await load(run[0]);
    }
    if (packages.test(who) || who === 'node' && rest.some(w => /^--run(=|$)/.test(w))) await packaged(rest.map(w => w.replace(/^(npm:|--run=)/, '')));
  }

  /** The files a program's own options have it load first: its settings, and set-up of the tests. */
  async function options(who: string, words: string[], bases: string[]) {
    for (const [n, word] of words.entries()) {
      const [, name, value] = /^(--?[\w-]+)(?:=(.*))?$/.exec(word) ?? [];
      if (name && (settings.test(name) || (runner.test(who) || interpreter.test(who)) && loads.test(name) || runner.test(who) && name === '-c')) await take(at(value ?? words[n + 1] ?? '', bases), bases);
    }
  }

  /** The one file an interpreter is started with. What follows it is only given to it. */
  async function interpreted(who: string, rest: string[], bases: string[]) {
    const python = /^(py|coverage)/.test(who), from = /^(deno|bun|go|coverage)$/.test(who) && rest[0] === 'run' ? 1 : 0;
    for (let i = from; i < rest.length; i++) {
      const word = rest[i], before = () => options(who, rest.slice(from, i), bases);
      // Its own test runner, or a look at whether the file can be read: neither is a program of the app's being started.
      if (!python && /^(--test|--check|-c)$/.test(word)) return options(who, rest, bases);
      if (/^(-c|-e|-p|-pe|--eval|--print)$/.test(word)) return before();
      if (python && word === '-m') {
        const name = rest[i + 1] ?? '', path = name.replace(/\./g, '/');
        const own = bases.flatMap(base => ['.py', '/__main__.py'].map(end => normalize(join(base, path) + end))).find(p => there.has(p));
        await before();
        return own ? take(own, bases) : command([name, ...rest.slice(i + 2)], bases);
      }
      if (valued.test(word)) i++;
      else if (!word.startsWith('-')) {
        await before();
        return take(at(word, bases), bases);
      }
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
    const file = words.map((w, n) => /^(-f|--file)$/.test(words[n - 1] ?? '') || /^--(make)?file=/.test(w) ? at(w.replace(/^--\w+=/, ''), bases) : undefined).find(Boolean)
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
  // The set-up a test runner's settings name, wherever it lies. Other settings name the app: what it exports, what is bundled.
  for (const file of files.filter(f => decides(f) && !/lock|(^|\/)node_modules\//i.test(f))) {
    const name = basename(file), code = /\.[cm]?[jt]sx?$/.test(name);
    let said = await text(file);
    if (name === 'package.json') {
      try { const all = JSON.parse(said) as Record<string, unknown>; said = JSON.stringify(['jest', 'mocha', 'ava', 'tap', 'nyc', 'c8', 'vitest', 'playwright'].map(key => ({ [key]: all[key] }))); } catch { continue; }
    } else if (!/(vitest|jest|karma|playwright|ava|cypress|wdio|mocha|nyc|c8)/i.test(name) && !(/vite\.config/i.test(name) && /\btest\s*:/.test(said)) && !/^(\.?pytest\.ini|tox\.ini|setup\.cfg|pyproject\.toml|bunfig\.toml)$/i.test(name)) continue;
    const names: string[] = [];
    for (const [, key, value] of said.matchAll(/["']?\b(setupFiles\w*|globalSetup|globalTeardown|testEnvironment|snapshotResolver|runner|testRunner|reporters?|require|import|preload|transform|preset|setupFile|supportFile)\b["']?\s*[:=]\s*(\[[^\]]*\]|\{[^}]*\}|[^\n,}]+(?:\n\s+-[^\n]*)*|(?:\n\s+-[^\n]*)+)/g)) {
      const quoted = [...value.matchAll(/["'`]([^"'`\n]+)["'`]/g)].map(m => m[1]), bare = code || /\.json$/.test(name) ? [] : value.split(/[\s,]+/).filter(w => /^[\w.@/-]+$/.test(w));
      // The others mostly name a package: `testEnvironment: 'node'` is not the app's node.js.
      names.push(...[...quoted, ...bare].filter(w => /^(setup|global|require|import|preload|support)/.test(key) || /^\.|\/|\.\w+$/.test(w)));
    }
    if (code) names.push(...[...said.matchAll(/(?:from|import|require\()\s*['"](\.{1,2}\/[^'"\n]+)['"]/g)].map(m => m[1]));
    for (const word of names) await take(at(word, [dirname(file)]), [dirname(file)]);
  }
  return found;
}
