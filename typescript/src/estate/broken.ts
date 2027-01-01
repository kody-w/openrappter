// Which agents cannot start, found before somebody needs them. It reads the files and runs nothing of them: found is not the same as started.
import { spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { agentPython, files as chosen } from '../agents/python.js';

export type Broken = { /** The same as long as nobody mends it. */ id: string; name: string; /** The rappter that has it. */ of?: string; why: string; /** Where it lies in OpenRappter's folder. */ file: string; /** What it imports at its top and does not find. */ lacks?: string[] };
/** Of a file only what surely stops it: it is no Python, or needs a package at its very top that is not there. What it brings to catch itself, in a `try` or later on, is its own matter,
 *  and one that sets for itself where packages are found is not judged by them. One line for each file, so that one which ends Python itself is known. */
const LOOK = String.raw`
import sys
sys.path[:] = [p for p in sys.path if p]
import ast, importlib.util, json, os, warnings
warnings.simplefilter("ignore")
ask = json.loads(sys.stdin.buffer.read().decode("utf-8"))
sys.path.append(os.path.join(ask["packages"], sys.implementation.cache_tag))
known = {name: True for name in ["agents", "openrappter", "utils", "basic_agent", "__future__", *ask["own"]]}
def there(name):
    if name not in known:
        try: known[name] = importlib.util.find_spec(name) is not None
        except Exception: known[name] = True
    return known[name]
print("null", flush=True)
for file in ask["files"]:
    why, gone = None, []
    try:
        with open(file, "rb") as f: tree = ast.parse(f.read())
        names = [n for s in tree.body for n in ([a.name for a in s.names] if isinstance(s, ast.Import) else [s.module] if isinstance(s, ast.ImportFrom) and s.module and not s.level else [])]
        tried, sets = set(), False
        for n in ast.walk(tree):
            if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name) and n.value.id == "sys" and n.attr in ("path", "modules", "meta_path", "path_hooks"): sets = True
            if isinstance(n, ast.ImportFrom) and n.module == "sys" or isinstance(n, (ast.Import, ast.ImportFrom)) and "site" in [getattr(n, "module", None), *[a.name for a in n.names]]: sets = True
            if isinstance(n, ast.Try): tried |= {a.name.split(".")[0] for s in ast.walk(n) if isinstance(s, ast.Import) for a in s.names} | {s.module.split(".")[0] for s in ast.walk(n) if isinstance(s, ast.ImportFrom) and s.module}
        gone = [] if sets else sorted({n.split(".")[0] for n in names if n.split(".")[0] not in tried and not there(n.split(".")[0])})
        if gone: why = "it needs the Python package%s %s" % ("s" if len(gone) > 1 else "", " and ".join(gone[:3]) + (" and %s more" % (len(gone) - 3) if len(gone) > 3 else ""))
    except SyntaxError as e: why = "line %s is no Python" % e.lineno if e.lineno else "it is no Python"
    except (RecursionError, MemoryError): pass
    except ValueError: why = "it is no Python"
    except OSError: pass
    print(json.dumps(why and [why, gone]), flush=True)
`;

/** What a file or a rappter is called goes into a note: one short line. */
const line = (text: string) => { const one = text.replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, ' ').trim(); return one.length > 60 ? `${one.slice(0, 60)}…` : one; };
const inside = (dir: string) => { try { return readdirSync(dir).filter(name => /^[A-Za-z]\w*_agent\.py$/.test(name)).map(name => join(dir, name)).filter(file => { const at = lstatSync(file); return at.isFile() && at.size < 2 ** 20; }); } catch { return []; } };
/** Those of the main chat, and what each rappter has at hand. The same ones in a room, and what lies beside, are not told again. */
export async function broken(home: string, seconds = 30): Promise<Broken[]> {
  const folder = join(home, 'rappters'), ids = existsSync(folder) ? readdirSync(folder).filter(id => !id.includes('.')) : [];
  const called = (id: string) => { try { const { name } = JSON.parse(readFileSync(join(home, 'souls', `${id}.json`), 'utf8')) as { name?: unknown }; return line(typeof name === 'string' ? name : id); } catch { return line(id); } };
  const all = new Map<string, string | undefined>([...chosen(home).map(file => [file, undefined] as const), ...ids.flatMap(id => inside(join(folder, id, 'agents')).map(file => [file, called(id)] as const))]);
  if (!all.size) return [];
  const python = agentPython();
  if (!python) throw new Error('Python 3 is not on this computer');
  const own = readdirSync(existsSync(join(home, 'agents')) ? join(home, 'agents') : folder).filter(name => name.endsWith('.py')).map(name => name.slice(0, -3));
  const files = [...all.keys()], whys: ([string, string[]] | null)[] = [], until = Date.now() + seconds * 1000;
  while (whys.length < files.length) {
    const left = until - Date.now();
    if (left <= 0) throw new Error('the look at the agents took too long');
    const { late, text } = await look(python, home, { files: files.slice(whys.length), own, packages: join(home, 'python') }, left);
    if (late) throw new Error('the look at the agents took too long');
    const [ready, ...lines] = text.split('\n').slice(0, -1).map(one => JSON.parse(one) as [string, string[]] | null);
    if (ready !== null) throw new Error('Python could not look at the agents'); // Its first line says only that it began.
    whys.push(...lines);
    if (whys.length < files.length) whys.push(null); // This one ended Python itself: nobody can say, and the others are looked at.
  }
  return files.flatMap((path, n) => {
    const [why, lacks] = whys[n] ?? [], of = all.get(path), file = path.slice(home.length + 1);
    return why ? [{ id: `${file}: ${why}`, name: line(basename(path).replace(/_agent\.py(@\w+)?$/, '').replace(/_/g, ' ')), ...(of ? { of } : {}), why: why.length > 200 ? `${why.slice(0, 200)}…` : why, file: file.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' '), ...(lacks?.length ? { lacks } : {}) }] : [];
  });
}
const look = (python: string[], cwd: string, ask: object, limit: number) => new Promise<{ late: boolean; text: string }>((done, fail) => {
  const child = spawn(python[0], [...python.slice(1), '-c', LOOK], { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  let text = '', late = false;
  const timer = setTimeout(() => { late = true; child.kill('SIGKILL'); }, limit);
  child.stdout.setEncoding('utf8').on('data', data => { text += data; }); child.stdin.on('error', () => { /* `close` tells. */ });
  child.on('error', error => { clearTimeout(timer); fail(error); }).on('close', () => { clearTimeout(timer); done({ late, text }); });
  child.stdin.end(JSON.stringify(ask));
});

/** Once, when rappters were made. What cannot be looked at is no reason to say that something is wrong. */
export async function brokenWords(home: string): Promise<string> {
  const all = await broken(home).catch(() => []);
  // What is told here need not stand beside every answer (agents/python.ts).
  try { mkdirSync(join(home, 'estate'), { recursive: true, mode: 0o700 }); writeFileSync(join(home, 'estate', 'told.json'), JSON.stringify(all.map(one => one.file))); } catch { /* Then it is said more often. */ }
  return all.length ? `${all.length === 1 ? '1 agent' : `${all.length} agents`} cannot start yet, the others do not mind:\n${all.slice(0, 20).map(one => `  ${one.name}${one.of ? ` (${one.of})` : ''}: ${one.why}`).join('\n')}${all.length > 20 ? `\n  and ${all.length - 20} more` : ''}${all.some(one => one.lacks?.length) ? '\nTo get the packages they need, say: get what my agents need' : ''}` : '';
}
