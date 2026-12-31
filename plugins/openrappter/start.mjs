// Starts the OpenRappter that is installed on this computer. The plugin brings no copy of its own, so there is one, and it renews itself.
// Where there is none yet, it offers one tool that installs it for this person alone, and goes on with it at once.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const windows = process.platform === 'win32', exe = windows ? 'node.exe' : 'bin/node';
/** The installer writes down a home that is not the usual one in the command it lays. */
function homeOfInstaller() {
  try { return /^default_home=(.+)$/m.exec(readFileSync(join(homedir(), '.local', 'bin', 'openrappter'), 'utf8'))?.[1].replace(/\\(.)/g, '$1'); } catch { return undefined; }
}
const home = process.env.OPENRAPPTER_HOME ||= homeOfInstaller() || join(homedir(), '.openrappter');
// Where npm puts it: what this person has on PATH, never a folder of the project that is open here, and the usual places when Claude Code was not started from a terminal.
const bins = [...(process.env.PATH ?? '').split(delimiter).filter(bin => isAbsolute(bin) && !/[\\/]node_modules[\\/]/.test(`${bin}/`)), dirname(process.execPath),
  join(homedir(), '.npm-global', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', ...process.env.APPDATA ? [join(process.env.APPDATA, 'npm')] : []];
const all = [join(home, 'typescript'), join(home, 'source', 'typescript'), ...bins.map(bin => join(bin, windows ? 'node_modules' : '../lib/node_modules', 'openrappter'))];
const there = () => all.filter(dir => existsSync(join(dir, 'dist', 'index.js')));
/** Beside the home, while the installer that this file started is at work: it goes on when the window is closed, and another window waits for the same one. */
const mark = `${home}.installing`, noted = name => join(mark, name), when = file => { try { return statSync(file).mtimeMs; } catch { return 0; } };
const working = () => {
  const since = when(noted('installer')); if (!since || existsSync(noted('done')) || Date.now() - since > 3_600_000) return false;
  try { return !!process.kill(Number(readFileSync(noted('pid'), 'utf8')), 0); } catch (error) { return error.code === 'EPERM' || error.code === 'ENOENT' && Date.now() - since < 30_000; }
};
/** Half an installation is none, unless somebody finished it since by hand. */
const whole = () => !existsSync(mark) || existsSync(noted('done')) || !working() && when(windows ? join(home, 'bin', 'openrappter.cmd') : join(homedir(), '.local', 'bin', 'openrappter')) > when(noted('installer'));
const able = () => whole() ? there().find(dir => existsSync(join(dir, 'dist', 'mcp', 'door.js'))) : undefined;
/** The installer can bring a Node of its own, and what is built for that one does not run in every other. */
function program() {
  const own = join(home, 'node', exe), file = join(able(), 'bin', 'openrappter.mjs');
  return { file, node: existsSync(own) && realpathSync(own) !== realpathSync(process.execPath) ? own : process.execPath };
}

if (existsSync(noted('done'))) try { rmSync(mark, { recursive: true, force: true }); } catch { /* The next time. */ }
if (!able()) setup();
else {
  const { file, node } = program();
  if (node !== process.execPath) spawn(node, [file, 'mcp'], { stdio: 'inherit' }).on('exit', code => process.exit(code ?? 1));
  else { process.argv = [process.argv[0], file, 'mcp']; await import(pathToFileURL(file).href); }
}

/** Why it is not for this file to install here. The installer brings what is missing for the whole computer, and renews or moves what is there already: with nobody to ask it shall find neither. */
function not() {
  const works = (command, ...args) => spawnSync(command, args, { stdio: 'ignore', shell: windows, windowsHide: true, cwd: homedir() }).status === 0;
  if (!whole()) { /* It is its own, and was not finished. */ }
  else if (there().length) return 'There is an OpenRappter on this computer that is older than this plugin, and it stays as it is. The person can renew it in a terminal: raptr update. A copy from npm can be renewed once npm has a version after 3.9.1. Then start Claude Code again.';
  else if (['.git', 'typescript', 'source'].some(name => existsSync(join(home, name))) || works('npm', 'ls', '-g', '--depth=0', 'openrappter')) return `Something of OpenRappter is here already (${home}, or in npm), and it stays as it is. The person can look at it with: raptr doctor`;
  const lacks = [...Number(process.versions.node.split('.')[0]) < 20 || !works('npm', '--version') ? ['Node.js 20 or newer, with npm (nodejs.org)'] : [],
    // On a Mac, asking a Git that is not there opens a window.
    ...process.platform === 'darwin' && !works('xcode-select', '-p') && !['/opt/homebrew/bin/git', '/usr/local/bin/git'].some(git => existsSync(git)) || !works('git', '--version') ? ['Git (git-scm.com)'] : [],
    ...process.platform === 'linux' && process.getuid() === 0 && !(works('make', '--version') && works('g++', '--version')) ? ['make and a C++ compiler'] : []];
  return lacks.length ? `Nothing was done yet, as this is missing on the computer: ${lacks.join(', and ')}. The person can install it, and then ask again.` : undefined;
}
/** The installer of the repository, with nobody to ask. Undefined when it is done, else what went wrong. */
async function install(tell) {
  if (!working()) {
    const no = not(); if (no) return no;
    rmSync(mark, { recursive: true, force: true });
    try { mkdirSync(dirname(mark), { recursive: true }); mkdirSync(mark, { mode: 0o700 }); } catch { return 'Another window began at the same moment. Ask again.'; }
    const file = noted(windows ? 'install.ps1' : 'install.sh'); // Whole before any of it runs.
    writeFileSync(noted('installer'), ''); writeFileSync(noted('sudo'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const log = openSync(noted('log'), 'a'), [command, args] = windows
      ? ['powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', '$ErrorActionPreference = "Stop"; Invoke-WebRequest -UseBasicParsing $env:FROM -OutFile $env:FILE; & $env:FILE -NoPrompt -NoOnboard -NoCopilot; if ($?) { Set-Content $env:DONE "" }']]
      : ['bash', ['-c', 'curl -fsSL "$FROM" -o "$FILE" && bash "$FILE" --method git --no-prompt --no-onboard --no-copilot --no-brainstem --no-gum && : > "$DONE"']];
    const child = spawn(command, args, { detached: true, stdio: ['ignore', log, log], windowsHide: true, cwd: homedir(), env: { ...process.env, FILE: file, DONE: noted('done'),
      FROM: process.env.OPENRAPPTER_INSTALLER || `https://raw.githubusercontent.com/kody-w/openrappter/main/install.${windows ? 'ps1' : 'sh'}`, ...windows ? {} : { PATH: `${mark}${delimiter}${process.env.PATH}` } } });
    if (await new Promise(done => { child.once('error', () => done(true)).once('spawn', () => done(false)); })) return `${command} could not be started.`;
    writeFileSync(noted('pid'), String(child.pid)); child.unref();
  }
  const said = () => { try { return readFileSync(noted('log'), 'utf8').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim().slice(-1500); } catch { return ''; } };
  while (working()) { await new Promise(next => { setTimeout(next, 500); }); const line = said().split('\n').at(-1).trim(); if (line) tell(line.slice(0, 200)); }
  return able() ? undefined : `It is not installed. The last the installer said:\n${said() || 'nothing'}`;
}

function setup() {
  const say = message => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const words = working() ? 'OpenRappter is being installed on this computer now. The tool "install" waits for it.' : there().length && whole() ? 'OpenRappter on this computer is too old for this plugin. The tool "install" says how the person renews it, and changes nothing.' : 'OpenRappter is not on this computer yet. The tool "install" brings it.';
  const tool = { name: 'install', description: `${words} It takes a few minutes and needs no administrator. It goes into this person's own folders: ${home}, and a command that is put on their PATH.${windows ? ' It then starts with the computer; "raptr gateway autostart off" ends that.' : ''} Call it only after the person said yes to it. The other tools come by themselves after it.`, inputSchema: { type: 'object', properties: {} } };
  let hello, child, running, closed = false;
  /** From here on the real one answers. What it says to the greeting is not new to Claude Code. */
  const handOver = () => new Promise(ready => {
    const { file, node } = program(), real = spawn(node, [file, 'mcp'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let said = '';
    real.stderr.on('data', data => { process.stderr.write(data); said = (said + data).slice(-1500); });
    real.stdin.on('error', () => {}); // It is gone: "exit" says so.
    real.on('error', error => { said = error.message; }).on('close', code => { if (child) process.exit(code ?? 1); ready(`OpenRappter is installed, but did not start:\n${said.trim() || `it ended with ${code}`}`); });
    createInterface({ input: real.stdout }).on('line', line => { if (child) process.stdout.write(`${line}\n`); else { child = real; if (closed) real.stdin.end(); ready(); } });
    real.stdin.write(`${hello}\n${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  });
  const answer = async line => {
    let it; try { it = JSON.parse(line); } catch { return; }
    const { id, method, params } = it ?? {};
    if (id === undefined) return;
    if (method === 'initialize') { hello = line; return say({ id, result: { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'openrappter', version: '0' }, instructions: words } }); }
    if (method === 'ping') return say({ id, result: {} });
    if (method === 'tools/list') return say({ id, result: { tools: [tool] } });
    if (method !== 'tools/call' || params?.name !== 'install') return say({ id, error: { code: -32601, message: `Not before OpenRappter is installed. ${words}` } });
    const token = params._meta?.progressToken; let last = 'It begins', count = 0;
    const steps = token === undefined ? undefined : setInterval(() => say({ method: 'notifications/progress', params: { progressToken: token, progress: ++count, message: last } }), 5000);
    running ??= install(step => { last = step; }).catch(error => error.message).then(wrong => wrong ?? handOver()).then(wrong => { if (wrong) running = undefined; return wrong; });
    const wrong = await running; clearInterval(steps);
    say({ id, result: { content: [{ type: 'text', text: wrong ?? 'OpenRappter is installed. Its tools are here now: find, recall, remember, tools and use. The person can also type "raptr" in a new terminal: there it asks what it can do first.' }], ...wrong ? { isError: true } : {} } });
    if (!wrong) say({ method: 'notifications/tools/list_changed' });
  };
  createInterface({ input: process.stdin }).on('line', line => { if (child) child.stdin.write(`${line}\n`); else void answer(line); })
    .on('close', () => { closed = true; if (child) child.stdin.end(); else process.exit(0); }); // An installer at work goes on by itself.
}
