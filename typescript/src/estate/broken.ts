// Which agents cannot start, found before somebody needs them. It reads the files and runs nothing of them: found is not the same as started.
import { spawn } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { agentPython } from '../agents/python.js';

export type Broken = { /** The same as long as nobody mends it. */ id: string; name: string; /** The rappter that has it. */ of?: string; why: string };
/** Of a file only what surely stops it: it is no Python, or needs a package at its very top that is not there. What it brings to catch itself, in a `try` or later on, is its own matter. */
const LOOK = String.raw`
import sys
sys.path[:] = [p for p in sys.path if p]
import ast, importlib.util, json, warnings
warnings.simplefilter("ignore")
ask = json.loads(sys.stdin.buffer.read().decode("utf-8"))
known, out = {name: True for name in ["agents", "openrappter", "utils", "basic_agent", "__future__", *ask["own"]]}, []
def there(name):
    if name not in known:
        try: known[name] = importlib.util.find_spec(name) is not None
        except Exception: known[name] = True
    return known[name]
for file in ask["files"]:
    why = None
    try:
        with open(file, "rb") as f: tree = ast.parse(f.read())
        names = [n for s in tree.body for n in ([a.name for a in s.names] if isinstance(s, ast.Import) else [s.module] if isinstance(s, ast.ImportFrom) and s.module and not s.level else [])]
        gone = sorted({n.split(".")[0] for n in names if not there(n.split(".")[0])})
        if gone: why = "it needs the Python package%s %s" % ("s" if len(gone) > 1 else "", " and ".join(gone))
    except SyntaxError as e: why = "line %s is no Python" % e.lineno if e.lineno else "it is no Python"
    except (ValueError, RecursionError): why = "it is no Python"
    except OSError: pass
    if why: out.append([file, why])
print(json.dumps(out))
`;

const inside = (dir: string) => { try { return readdirSync(dir).filter(name => /^[A-Za-z]\w*_agent\.py$/.test(name)).map(name => join(dir, name)).filter(file => { const at = lstatSync(file); return at.isFile() && at.size < 2 ** 20; }); } catch { return []; } };
/** Those of the main chat, and what each rappter has at hand. The same ones in a room, and what lies beside, are not told again. */
export async function broken(home: string, seconds = 30): Promise<Broken[]> {
  const folder = join(home, 'rappters'), ids = existsSync(folder) ? readdirSync(folder).filter(id => !id.includes('.')) : [];
  const called = (id: string) => { try { const { name } = JSON.parse(readFileSync(join(home, 'souls', `${id}.json`), 'utf8')) as { name?: unknown }; return typeof name === 'string' ? name : id; } catch { return id; } };
  const all = new Map<string, string | undefined>([...inside(join(home, 'agents')).map(file => [file, undefined] as const), ...ids.flatMap(id => inside(join(folder, id, 'agents')).map(file => [file, called(id)] as const))]);
  if (!all.size) return [];
  const python = agentPython();
  if (!python) throw new Error('Python 3 is not on this computer');
  const own = readdirSync(existsSync(join(home, 'agents')) ? join(home, 'agents') : folder).filter(name => name.endsWith('.py')).map(name => name.slice(0, -3));
  const said = await new Promise<string>((done, fail) => {
    const child = spawn(python[0], [...python.slice(1), '-c', LOOK], { cwd: home, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], timeout: seconds * 1000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    let text = '';
    child.stdout.setEncoding('utf8').on('data', data => { text += data; }); child.stdin.on('error', () => { /* `close` tells. */ });
    child.on('error', fail).on('close', code => code === 0 ? done(text) : fail(new Error('the look at the agents did not end')));
    child.stdin.end(JSON.stringify({ files: [...all.keys()], own }));
  });
  return (JSON.parse(said) as [string, string][]).map(([file, why]) => { const of = all.get(file), name = basename(file, '.py').replace(/_agent$/, '').replace(/_/g, ' '); return { id: `${file.slice(home.length + 1)}: ${why}`, name, ...(of ? { of } : {}), why }; });
}
