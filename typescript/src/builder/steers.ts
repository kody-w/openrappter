/**
 * Which files of an app decide what its check says. A turn may not touch them: a change that also changes its own judge proves
 * nothing. Names tell most of them; the rest is found by reading the check as a shell, npm or make would. Every file named there
 * counts, whatever starts it: a program, variable or option not known here too. Only what a known test runner, bundler, compiler,
 * linter, copier or coverage tool is given is the app, and what is given to a script of the app's own.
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

const nested = String.raw`\$\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|` + '`[^`]*`';
/** A comment starts only where a word would, so not in quotes; and it ends with its line, whatever that ends in. */
const piece = new RegExp(String.raw`#[^\n]*|\\\r?\n|((?:${nested}|\$\{[^}]*\}|"(?:\\[^]|${nested}|[^"\\])*"|'[^']*'|\\.|[^\s;&|()<>"'` + '`' + String.raw`\\])+)|([;&|()<>` + '`' + String.raw`\n]+)`, 'g');
/** A shell line, or a script of them, as its commands and their words. Quotes are taken off. */
function commands(text: string): string[][] {
  const all: string[][] = [[]];
  for (const [, word, end] of text.matchAll(piece)) {
    if (end) all.push([]);
    else if (word) all.at(-1)!.push(word.replace(new RegExp(String.raw`${nested}|"((?:\\[^]|${nested}|[^"\\])*)"|'([^']*)'|\\(.)`, 'g'), (whole, a, b, c) => a?.replace(/\\\r?\n/g, '').replace(/\\(["\\$`])/g, '$1') ?? b ?? c ?? whole));
  }
  return all.filter(words => words.length);
}

/** These start the program that comes after them. */
const wrapper = /^(env|cross-env|exec|time|nice|nohup|command|npx|bunx|pipx|uvx?|poetry|pipenv|pdm|rye|hatch|bundle|dotenv|c8|nyc|sudo|xvfb-run|xargs|timeout|gtimeout|then|do|else|elif|if|while|until|!|\{)$/;
const shell = /^(ba|z|da|k)?sh$/;
const interpreter = /^(node|deno|bun|tsx|ts-node|ts-node-esm|babel-node|vite-node|jiti|python[\d.]*|pypy3?|ruby|perl|php|lua|go)$/i;
const packages = /^(npm|pnpm|yarn|bun|deno|run-s|run-p|npm-run-all|turbo|nx|lerna)$/;
/** What these are given is the app. Their options are another matter: see `given`. */
const runner = /^(vitest|jest|mocha|ava|tap|tape|uvu|jasmine|playwright|cypress|wdio|karma|pytest|py\.test|unittest|nose2|rspec|phpunit|bats|busted)$/;
const builds = /^(esbuild|webpack|rollup|rolldown|rspack|parcel|vite|tsup|ncc|browserify|microbundle|unbuild|tsc|vue-tsc|swc|babel|sass|postcss|py_compile|compileall|coverage|pip3?|eslint|prettier|stylelint|biome|oxlint|standard|xo|ruff|flake8|black|isort|mypy|pyright|pylint|bandit|shellcheck|jshint|htmlhint|rubocop)$/;
/** Copiers and compilers of which no option starts anything of the app's, and what the shell does itself. */
const inert = /^(cp|mv|rsync|install|cpx|cpy|copyfiles|rimraf|mkdirp?|rm|touch|chmod|cc|c\+\+|gcc|g\+\+|clang|clang\+\+|rustc|javac|kotlinc|swiftc|cd|pushd|popd|\[|\[\[|test|exit|return|shift|unset|true|false|:|pwd|dirname|basename|sleep|wait|which)$/;
const own = /^(test|build|check|lint|fmt|vet|bundle|compile|cover|coverage|doc)$/;
/** These only look at a file, unless what they print goes on to a program. */
const reader = /^(grep|egrep|fgrep|rg|cat|head|tail|wc|ls|stat|file|du)$/;
function printsOn(text: string): boolean {
  const parts = [...text.matchAll(piece)].filter(([, word, end]) => word || end);
  return parts.some(([, , end], n) => end && (/[<>]\(/.test(end) || /(^|[^|])\|(?!\|)/.test(end) && !reader.test(parts[n + 1]?.[1] ?? '') && parts[n + 1]?.[1] !== 'tee'));
}

/** Options of those tools that name the app, a number or nothing. The word after any other may be a program they load. */
const plain = /^(-[abdehijklmnoqstuvwxABDLNOSVWX]+|-r[a-zA-Z]+|--(cov|coverage|cov-(report|fail-under|branch|append|context)|coverage\.(enabled|include|exclude|all)|source|include|omit|exclude.*|ignore.*|root|root-?dir|dir|project|out-?(file|dir|put.*)?|bundle|minify.*|sourcemap|splitting|allow-.*|experimental-(?!loader|default-type).*|platform|target|external|run|run-?in-?band|ci|watch.*|silent|verbose|quiet|no-.*|colors?|tb|maxfail|bail|threads?|max-?workers|testpathpattern|test-?name-?pattern|testnamepattern|passwithnotests|updatesnapshot|update|changed.*|related|find-?related-?tests|all|append|branch|data-file|strict.*|no-?emit|pretty|build|fix|check|write|list.*|ext|extension|spec|grep|timeout|retries|shard|workers|headed|recursive|lf|ff|durations|import-mode|test|test-only|test-concurrency|test-timeout))$/i;
/** Of a coverage tool around a program: these take the next word. */
const measured = /^(--(include|exclude|src|source|omit|report-dir|reports-dir|temp-dir\w*|data-file)|-[nxo])$/;
/** Options of an interpreter that take no word, so the next one is the program. After any other it may be either. */
const alone = /^(--(no-.*|enable-.*|disable-.*|trace-.*|inspect.*|expose.*|harmony.*|allow-.*|experimental-(?!loader|default-type).*|preserve-.*|strict.*|watch|transpile-only|esm|swc|quiet|smol|hot|bun)|-[uBOSsEbqvxwTA]+)$/;
const places = /^(-C|--(cwd|prefix|directory|dir|chdir|root))$/, seeks = /^(PATH|\w*PATH|RUBYLIB|PERL5LIB)$/;

const endings = ['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.tsx', '.jsx', '.py', '.sh', '.bash', '.rb', '.pl', '.php', '.lua', '.json'];
const starts = ['index.js', 'index.mjs', 'index.cjs', 'index.ts', 'index.mts', 'mod.ts', '__main__.py', '__init__.py', 'main.go', 'index.php', 'main.rb'];
const program = /\.([cm]?[jt]sx?|py|rb|pl|php|lua|go|sh|bash|zsh)$/i;
/** Told by its place or name, a file that a check's script takes in is part of that script. */
const tools = /(^|\/)(scripts?|tools?|tooling|ci|\.github|hack|dev|qa|checks?|verify|e2e|helpers?|support|harness|testing|suites?)(\/|$)/i;
const judging = /(^|[-_.])(harness|runner|helpers?|verif\w*|check(s|er|ing)?|asserts?|assertions?|expect|report(er)?|suites?|qa|smoke|self-?test|tests?|testing|spec|setup|teardown|mocks?|stubs?|fixtures?)([-_.]|$)/i;
const testing = /['"](node:test|(node:)?assert(\/strict)?|vitest|@jest\/globals|chai)['"]|^\s*(import|from)\s+(unittest|pytest)\b/m;

/** The files that `check` runs or is set up by, and what those run in turn. `files`: all of the app's; `read` gives the text of one. */
export async function steers(check: string[], files: string[], read: (path: string) => Promise<string>): Promise<Set<string>> {
  const there = new Set(files), found = new Set<string>(), seen = new Set<string>(), done = new Set<string>(), texts = new Map<string, string>();
  const text = async (path: string) => {
    if (!texts.has(path)) texts.set(path, (await read(path).catch(() => '')).slice(0, 200_000));
    return texts.get(path)!;
  };
  const known = (word: string) => { const who = basename(word); return !word.includes('$') && [wrapper, shell, interpreter, packages, runner, builds, inert, /^g?make$/].some(kind => kind.test(who)); };

  /** The file a word names, or with no such file those it may mean: without its ending, or where a folder starts. */
  function at(word: string, bases: string[], folders = true): string[] {
    const name = word.replace(/^<rootDir>\/|^file:(\/\/)?/, '');
    if (!name || name.startsWith('/')) return [];
    for (const base of bases) {
      const path = normalize(join(base, name)).replace(/\/$/, '');
      if (there.has(path)) return [path];
      const like = [...endings.map(end => path + end), ...folders || tools.test(path) ? starts.map(start => join(path, start)) : [], ...path.endsWith('.js') ? [path.replace(/js$/, 'ts')] : []].filter(p => there.has(p));
      if (like.length) return like;
    }
    return [];
  }

  /** All that a word may name: as it stands, a part of it, or what fits where it has a star or something only the shell knows. */
  async function named(word: string, bases: string[]): Promise<string[]> {
    if (/\s/.test(word) && !new RegExp(nested).test(word)) return (await Promise.all(word.split(/[\s'"`()[\]{},;=]+/).filter(w => /[./]/.test(w) && w !== '.').map(w => named(w, bases)))).flat();
    const filled = word.replace(new RegExp(`${nested}|\\$\\{[^}]*\\}|\\$[\\w@*#?!]+`, 'g'), '\0').replace(/^\/(?=.)/, '\0/');
    if (/[*?\0]|\{.*,.*\}/.test(filled)) {
      if (!/\w\w/.test(filled)) return [];
      const open = filled.includes('\0');
      const shape = (path: string) => new RegExp(`^${path.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\{([^{}]*)\}/g, (_, list: string) => `(?:${list.replace(/,/g, '|')})`)
        .replace(/\*\*\/|\0\/|\*\*|[*?\0]/g, m => m === '**/' || m === '\0/' ? '(?:.*/)?' : m === '*' ? '[^/]*' : m === '?' ? '[^/]' : '.*')}${open ? '(?:\\.\\w+)?' : ''}$`);
      // A test put beside the others fits the star as well, and it has to be let in. Those that are there cannot be changed anyway.
      return bases.map(base => shape(filled.startsWith('\0') ? filled : normalize(join(base, filled)))).flatMap(fits => files.filter(f => fits.test(f) && !isTest(f)));
    }
    const whole = at(word, bases);
    if (whole.length) {
      const started = bases.map(base => join(normalize(join(base, word)), 'package.json')).find(p => there.has(p));
      if (!started || there.has(normalize(join(dirname(started), '.')))) return whole;
      const main = (await manifest(started)).main;
      return typeof main === 'string' ? [...whole, ...at(main, [dirname(started)])] : whole;
    }
    const folder = bases.map(base => join(normalize(join(base, word)), 'package.json')).find(p => there.has(p)), main = folder && (await manifest(folder)).main;
    if (folder && typeof main === 'string') return at(main, [dirname(folder)]);
    const parts = word.split(/[,:;=]/).filter(Boolean);
    if (parts.length > 1) return (await Promise.all(parts.map(part => named(part, bases)))).flat();
    // A module: `tools.check`.
    return /^\w+(\.\w+)+$/.test(word) ? at(word.replace(/\./g, '/'), bases) : [];
  }
  async function manifest(file: string): Promise<Record<string, unknown>> {
    try { return JSON.parse(await text(file)) as Record<string, unknown>; } catch { return {}; }
  }

  async function protect(word: string, bases: string[]): Promise<string[]> {
    // `-r./first.js`
    const paths = await named(word.replace(/^--?[\w.-]+[=:]/, '').replace(/^-\w(?=[./\w])/, ''), bases);
    for (const path of paths) await take(path, bases);
    return paths;
  }

  async function take(path: string, bases: string[]) {
    if (seen.has(path)) return;
    seen.add(path);
    if (!decides(path)) found.add(path);
    const kind = extname(path).toLowerCase(), said = !kind || program.test(path) ? await text(path) : '';
    if (/^\.(sh|bash|zsh)$/.test(kind) || !kind && /^#!.*\b(ba|z|da)?sh\b/.test(said)) await script(said, [...new Set([...bases, dirname(path)])]);
    else for (const next of mentions(path, said, bases)) if (!seen.has(next) && await judges(next)) await take(next, bases);
  }

  /** The files a program takes in or names. */
  function mentions(path: string, said: string, bases: string[]): string[] {
    const from = [...new Set([dirname(path), ...bases])], all: string[] = [];
    for (const [, , quoted] of said.matchAll(/(['"`])((?:(?!\1)[^\\\n])*)\1/g)) for (const word of quoted.split(/\s+/)) if (/^\.{1,2}\/|\w\/\w|\w\.\w+$/.test(word)) all.push(...at(word, from));
    if (!/\.py$|(^|\/)[^.]*$/.test(path)) return all;
    for (const [, dots, module, names, plainly] of said.matchAll(/^\s*(?:from\s+(\.*)([\w.]*)\s+import\s+\(?([\w,\s]*)|import\s+([\w., ]+))/gm)) {
      const bases = dots ? [join(dirname(path), ...Array<string>(dots.length - 1).fill('..'))] : from;
      for (const one of plainly ? plainly.split(',').map(w => w.trim().split(' ')[0]) : [module, ...names.split(/[,\s]+/).filter(Boolean).map(n => `${module}.${n}`)]) {
        const name = one.replace(/^\./, '').replace(/\./g, '/');
        if (name) all.push(...at(name, bases));
      }
    }
    return all;
  }

  /** Whether what a check's script takes in belongs to the check: it looks like it, and the app does not use it itself. */
  async function judges(path: string) {
    const looks = (p: string) => tools.test(dirname(p)) || isTest(p) || judging.test(basename(p, extname(p)));
    if (!looks(path) && !(program.test(path) && testing.test(await text(path)))) return false;
    for (const file of files) {
      if (file === path || seen.has(file) || /(^|\/)node_modules\//.test(file)) continue;
      if (basename(file) === 'package.json') {
        const { main, module, browser, bin, exports } = await manifest(file);
        if (mentions(file, JSON.stringify([main, module, browser, bin, exports]), []).includes(path)) return false;
      } else if ((program.test(file) || /\.(html?|vue|svelte)$/i.test(file)) && !looks(file) && !decides(file) && mentions(file, await text(file), ['.']).includes(path)) return false;
    }
    return true;
  }

  /** A command that only looks: true when that is all there is to it. */
  async function looks(words: string[], bases: string[]): Promise<boolean> {
    const at = words.findIndex(w => !/^(if|elif|else|then|while|until|do|!|\{|time|\w+=.*)$/.test(w)), who = (words[at] ?? '').replace(/^[@+-]+/, '');
    if (!reader.test(who) || words.some(w => new RegExp(nested).test(w))) return false;
    // What is looked for decides what is found, and rg can have a program read the files.
    if (/grep$|^rg$/.test(who)) for (const [n, w] of words.entries()) {
      if (/^(-\w*f|--file|--pre)$/.test(w)) await protect(words[n + 1] ?? '', bases);
      else if (/^(-f|--(file|pre)=)./.test(w)) await protect(w.replace(/^-f/, ''), bases);
    }
    return true;
  }

  async function script(text: string, bases: string[], given = new Map<string, string[]>(), used = false) {
    const vars = new Map(given);
    const set = (name: string, values: string[]) => vars.set(name, [...vars.get(name) ?? [], ...values]);
    for (const words of commands(text)) {
      const kept = words.filter(w => !/^(export|local|readonly|declare|typeset|do|then|-\w+)$/.test(w));
      if (kept.length && kept.every(w => /^\w+=/.test(w))) for (const word of kept) set(word.slice(0, word.indexOf('=')), [word.slice(word.indexOf('=') + 1)]);
      if (words[0] === 'for' && words[2] === 'in') set(words[1], words.slice(3));
    }
    // Once with each value a name may have.
    for (let n = 0; n < Math.min(50, Math.max(1, ...[...vars.values()].map(v => v.length))); n++) {
      let plainly = text, here = bases;
      for (let deep = 0; deep < 5; deep++) {
        plainly = plainly.replace(/\$(?:\{(\w+)([^{}]*)\}|(\w+))/g, (whole, a, more, b) => {
          const values = vars.get(a ?? b), otherwise = /^:?[-=](.*)$/s.exec(more ?? '')?.[1];
          return values ? values[Math.min(n, values.length - 1)] ?? '' : otherwise ?? whole;
        }).slice(0, 400_000);
      }
      const goesOn = used || printsOn(plainly);
      for (const words of commands(plainly)) {
        if (words[0] === 'for' && words[2] === 'in') continue;
        if (/^(cd|pushd)$/.test(words[0]) && words[1]) here = [...new Set([...here.map(base => normalize(join(base, words[1].replace(/^.*[)}]\/|^\$\w+\//, '')))), ...here])];
        else if (goesOn || !await looks(words, here)) await command(words, here, text);
      }
    }
  }

  async function command(all: string[], from: string[], around = ''): Promise<void> {
    let bases = from;
    all.forEach((w, n) => { if (places.test(all[n - 1] ?? '')) bases = [normalize(join(from[0], w)), ...bases]; });
    for (const word of all) for (const [inner] of word.matchAll(new RegExp(nested, 'g'))) await script(inner.replace(/^\$\(|^`|[)`]$/g, ''), bases, undefined, true);
    const words = all.filter((w, n) => !(n === 0 && /^(export|local|readonly|declare|typeset)$/.test(w))), first = words.findIndex(w => !/^\w+=/.test(w));
    for (const word of first < 0 ? words : words.slice(0, first)) {
      // Used further on by name, its use says what it is.
      if (first >= 0 || all.length > words.length || !new RegExp(`\\$\\{?${word.slice(0, word.indexOf('='))}\\b`).test(around)) await variable(word, bases);
    }
    if (first < 0) return;
    const head = words[first].replace(/^[@+-]+(?=.)/, ''), who = basename(head), rest = words.slice(first + 1);

    const mine = /[/$.]/.test(head) && head !== '.' && !/(^|\/)node_modules\//.test(head) ? (await named(head, bases)).filter(p => !/[^/]\/\.?$/.test(head) && (head.includes('$') || head.startsWith('/') || /[*?]/.test(head) || at(head, bases)[0] === p)) : [];
    if (mine.length) {
      for (const path of mine) await take(path, bases);
      return unknown(rest, bases);
    }
    if (head.includes('$')) return unknown(rest, bases);
    if (inert.test(who)) return;
    if (wrapper.test(who)) return wrapped(who, rest, bases);
    if (shell.test(who)) return shelled(rest, bases);
    if (who === 'eval' || who === 'trap' || who === 'concurrently') { for (const word of rest) await script(word, bases); return; }
    if (/^g?make$/.test(who)) return made(rest, bases);
    if (who === 'coverage' && rest[0] === 'run') return interpreted('coverage', rest.slice(1), bases);
    if (/^(cargo|dotnet|swift|go|deno|bun)$/.test(who) && own.test(rest.find(w => !w.startsWith('-')) ?? '')) {
      await given(who, rest, bases);
      if (packages.test(who)) await packaged(who, rest);
      return;
    }
    if (runner.test(who) || builds.test(who)) return given(who, rest, bases);
    if (packages.test(who)) {
      const sub = rest.findIndex((w, n) => !w.startsWith('-') && !places.test(rest[n - 1] ?? ''));
      if (/^(exec|x|dlx)$/.test(rest[sub] ?? '')) return wrapped('npx', rest.slice(sub + 1), bases);
      if (await packaged(who, rest)) return;
      if (!interpreter.test(who)) {
        const next = rest.findIndex(known);
        return next < 0 ? undefined : command(rest.slice(next), bases);
      }
    }
    if (interpreter.test(who)) {
      const runs = rest.find(w => /^--run(=|$)/.test(w));
      if (runs) await packaged(who, [runs.slice(6), ...rest]);
      return interpreted(who, rest[0] === 'run' ? rest.slice(1) : rest, bases);
    }
    if (who === 'find') {
      const from = rest.slice(0, Math.max(0, rest.findIndex(w => w.startsWith('-')))), runs = rest.findIndex(w => /^-(exec|execdir|ok)$/.test(w));
      for (const place of from.length ? from : ['.']) for (const [n, w] of rest.entries()) if (/^-i?(name|path)$/.test(rest[n - 1] ?? '')) await protect(`${place}/**/${w}`, bases);
      return runs < 0 ? undefined : command(rest.slice(runs + 1), bases);
    }
    await unknown(rest, bases);
  }

  async function variable(word: string, bases: string[]) {
    const [name, ...value] = word.split('=');
    if (!seeks.test(name)) for (const part of value.join('=').split(/\s+/)) await protect(part, bases);
  }

  /** Nobody here knows what it does with its words, so it may run any of them. */
  async function unknown(rest: string[], bases: string[]) {
    for (const word of rest) await protect(word, bases);
    const next = rest.findIndex(known);
    if (next >= 0) await command(rest.slice(next), bases);
  }

  async function wrapped(who: string, rest: string[], bases: string[]) {
    const next = rest.findIndex(known);
    let taken = false;
    for (const [n, word] of (next < 0 ? rest : rest.slice(0, next)).entries()) {
      if (/^(run|exec|--)$/.test(word) || /^(c8|nyc)$/.test(who) && (measured.test(rest[n - 1] ?? '') || measured.test(word.split('=')[0]))) continue;
      if (/^\w+=/.test(word)) await variable(word, bases);
      else if ((await protect(word, bases)).some(p => program.test(p) || !extname(p)) || word.includes('$')) taken = true;
    }
    if (next >= 0) await (taken ? unknown : command)(rest.slice(next), bases);
  }

  async function shelled(rest: string[], bases: string[]) {
    let i = 0, code = false;
    for (; i < rest.length && /^[-+]./.test(rest[i]); i++) {
      if (/^-\w*n/.test(rest[i])) return;
      if (/^-\w*c/.test(rest[i])) code = true;
      if (/^[-+]\w*[oO]$/.test(rest[i])) i++;
      else if (/^--\w+-?file/.test(rest[i])) await protect(rest[++i] ?? '', bases);
    }
    if (code) { await script(rest[i] ?? '', bases); return unknown(rest.slice(i + 1), bases); }
    if (rest[i]) await protect(rest[i], bases);
    await handed(rest.slice(i + 1), bases);
  }

  /** What a script of the app's is given is the app, unless it looks like a part of the check. */
  async function handed(rest: string[], bases: string[]) {
    for (const word of rest) for (const path of await named(word, bases)) if (await judges(path)) await take(path, bases);
  }

  /** A tool that is given the app. What its options may have it load is not that. */
  async function given(who: string, rest: string[], bases: string[]) {
    for (const [n, word] of rest.entries()) {
      const [, name, value] = /^(--?[a-z][\w.-]*)(?:[=:](.*))?$/i.exec(word) ?? [];
      if (!name && /^-\w/.test(word)) await protect(word, bases);
      if (!name || plain.test(name) && !(/^-r/.test(name) && !/^(pytest|py\.test)$/.test(who)) || /^-p$/.test(name) && /^(tsc|vue-tsc|unittest)$/.test(who)) continue;
      await protect(value ?? (/^-\w./.test(name) ? word : ''), bases);
      if (value === undefined && !/^-r\w/.test(name) && !(rest[n + 1] ?? '-').startsWith('-')) await protect(rest[n + 1], bases);
    }
  }

  async function interpreted(who: string, rest: string[], bases: string[]) {
    const python = /^(py|coverage)/.test(who);
    for (let i = 0; i < rest.length; i++) {
      const word = rest[i], before = rest[i - 1] ?? '';
      // Its own test runner, or a look at whether the file can be read: neither starts a program of the app's.
      if (python ? false : /^(--test|--check)$/.test(word) || word === '-c' && !/^(bun|deno)$/.test(who)) return given(who, rest.slice(i), bases);
      if (python ? word === '-c' : /^(-e|-p|-pe|-ne|--eval|--print)$/.test(word)) {
        const code = rest[i + 1] ?? '';
        for (const path of mentions(python ? 'x.py' : 'x.js', code.replace(/;\s*/g, '\n'), bases)) await take(path, bases);
        return unknown(rest.slice(i + 2), bases);
      }
      if (python && word === '-m') {
        const name = rest[i + 1] ?? '', mine = at(name.replace(/\./g, '/'), bases).filter(p => p.endsWith('.py'));
        if (!mine.length) return command([name, ...rest.slice(i + 2)], bases);
        for (const path of mine) await take(path, bases);
        return handed(rest.slice(i + 2), bases);
      }
      if (word.startsWith('-') && word !== '-') { if (/[=:]|^-\w./.test(word) && !(who === 'coverage' && measured.test(word.split('=')[0]))) await protect(word, bases); continue; }
      if (who === 'coverage' && measured.test(before)) continue;
      const paths = await protect(word, bases);
      // After an option not known here it may be that option's word, and the program is still to come.
      if (paths.length && (!before.startsWith('-') || before === '--' || alone.test(before))) return handed(rest.slice(i + 1), bases);
    }
  }

  /** The scripts of a package that these words call. */
  async function packaged(who: string, words: string[]): Promise<boolean> {
    const names = words.map(w => w.replace(/^npm:/, '')).flatMap(w => /^(t|tst)$/.test(w) ? ['test'] : /^(ci|i|install)$/.test(w) ? ['preinstall', 'install', 'postinstall', 'prepare'] : [w]);
    let any = false;
    for (const file of files.filter(f => /^(package\.json|deno\.jsonc?)$/.test(basename(f)) && !/(^|\/)node_modules\//.test(f))) {
      const { scripts, tasks } = await manifest(file), all = (scripts ?? tasks ?? {}) as Record<string, unknown>;
      const called = Object.keys(all).filter(key => names.some(name => name === key || name.endsWith('*') && key.startsWith(name.replace(/\*+$/, ''))));
      for (const name of called) {
        any = true;
        // What follows is added to the script; npm wants `--` before it.
        const gap = words.indexOf('--'), more = gap >= 0 ? words.slice(gap + 1) : /^(yarn|pnpm|bun|deno)$/.test(who) && words.includes(name) ? words.slice(words.indexOf(name) + 1) : [];
        for (const key of [`pre${name}`, name, `post${name}`]) {
          if (typeof all[key] !== 'string' || done.has(`${file} ${key} ${more}`)) continue;
          done.add(`${file} ${key} ${more}`);
          await script(`${all[key]}${key === name ? more.map(w => ` '${w}'`).join('') : ''}`, [dirname(file)]);
        }
      }
    }
    return any;
  }

  async function made(words: string[], bases: string[]) {
    const said = words.map((w, n) => /^(-f|--file)$/.test(words[n - 1] ?? '') ? w : /^--(make)?file=/.test(w) ? w.replace(/^--\w+=/, '') : '').filter(Boolean).flatMap(w => at(w, bases));
    const file = said[0] ?? bases.map(base => files.find(f => /^(gnu)?makefile$/i.test(basename(f)) && dirname(f) === base)).find(Boolean);
    if (!file) return unknown(words, bases);
    const rules = new Map<string, { needs: string[]; does: string[] }>(), vars = new Map<string, string[]>();
    const variable = (row: string) => {
      const [, name, value] = /^\s*(?:export\s+|override\s+)*([\w.-]+)\s*(?:::?|[?+!])?=\s*(.*)$/.exec(row) ?? [];
      if (name) vars.set(name, [...vars.get(name) ?? [], names(value.replace(/\s#.*$/, ''))]);
      return !!name;
    };
    /** make writes `$(NAME)` where a shell writes `${NAME}`. */
    const names = (row: string) => row.replace(/\$\$/g, '\0').replace(/\$\(([\w.-]+)(?::[^()]*)?\)/g, '${$1}').replace(/\$\(wildcard ([^()]*)\)/g, '$1').replace(/\$\(shell /g, '$(').replace(/\0/g, '$');
    for (const word of words) variable(word);
    let last: string[] = [];
    const parse = async (file: string) => {
      if (done.has(file + words)) return;
      done.add(file + words);
      if (!decides(file)) { found.add(file); seen.add(file); }
      for (const row of (await text(file)).replace(/^(\t\s*[@+-]*#.*)\\\r?\n/gm, '$1\n').replace(/\\\r?\n/g, ' ').split('\n')) {
        if (/^\t/.test(row)) { for (const name of last) rules.get(name)!.does.push(names(row.trim())); continue; }
        const more = /^\s*[-s]?include\s+(.*)/.exec(row);
        if (more) for (const word of more[1].split(/\s+/)) for (const path of await named(names(word), [dirname(file), ...bases])) await parse(path);
        if (more || variable(row)) continue;
        const rule = /^([^\s#:=][^#:=]*)::?(?!=)([^#]*)/.exec(row);
        if (!rule || variable(rule[2])) continue;
        last = rule[1].trim().split(/\s+/);
        const [needs, ...inline] = rule[2].split(';');
        for (const name of last) { const r = rules.get(name) ?? { needs: [], does: [] }; r.needs.push(...names(needs).split(/\s+/).filter(w => w && w !== '|')); r.does.push(...inline.map(names)); rules.set(name, r); }
      }
    };
    await parse(file);
    const filled = (word: string) => word.replace(/^\$\{([\w.-]+)\}$/, (whole, name) => vars.get(name)?.join(' ') ?? whole).split(/\s+/);
    const make = async (goal: string): Promise<boolean> => {
      let rule = rules.get(goal);
      for (const [name, r] of rule ? [] : rules) {
        const [start, end] = name.split('%');
        if (end === undefined || !goal.startsWith(start) || !goal.endsWith(end)) continue;
        const stem = goal.slice(start.length, goal.length - end.length);
        rule = { needs: r.needs.map(w => w.replace('%', stem)), does: r.does.map(w => w.replace(/\$\*/g, stem)) };
      }
      if (!rule) return false;
      if (done.has(`${file} ${goal}`)) return true;
      done.add(`${file} ${goal}`);
      const needs = rule.needs.flatMap(filled);
      for (const need of needs) await make(need);
      const does = rule.does.map(line => line.replace(/^[@+-]+/, '').replace(/\$\{MAKE\}/g, 'make').replace(/\$</g, needs[0] ?? '').replace(/\$[\^+?]/g, needs.join(' ')).replace(/\$@/g, goal));
      // Each line has a shell of its own.
      for (const line of does) await script(line, [dirname(file)], vars);
      return true;
    };
    const goals = words.filter(w => !/^-|=/.test(w) && !/^(-f|--file|-j|-C)$/.test(words[words.indexOf(w) - 1] ?? '')), usual = vars.get('.DEFAULT_GOAL') ?? [...rules.keys()].filter(name => !name.startsWith('.')).slice(0, 1);
    let any = false;
    for (const goal of goals.length ? goals : usual) any = await make(goal) || any;
    if (!any) for (const goal of rules.keys()) await make(goal);
  }

  if (!await looks(check, ['.'])) await command(check, ['.']);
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
    for (const word of names) for (const path of at(word, [dirname(file)], false)) await take(path, [dirname(file)]);
  }
  return found;
}
