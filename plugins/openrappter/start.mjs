// Starts the OpenRappter that is installed on this computer. The plugin brings no copy of its own, so there is one, and it renews itself.
// Where there is none yet, it offers one tool that installs it for this person alone, and goes on with it at once.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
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
const there = () => all.filter(dir => existsSync(join(dir, 'dist', 'index.js'))), able = () => there().find(dir => existsSync(join(dir, 'dist', 'mcp', 'door.js')));
/** The installer can bring a Node of its own, and what is built for that one does not run in every other. */
function program() {
  const own = join(home, 'node', exe), file = join(able(), 'bin', 'openrappter.mjs');
  return { file, node: existsSync(own) && realpathSync(own) !== realpathSync(process.execPath) ? own : process.execPath };
}

if (!able()) setup();
else {
  const { file, node } = program();
  if (node !== process.execPath) spawn(node, [file, 'mcp'], { stdio: 'inherit' }).on('exit', code => process.exit(code ?? 1));
  else { process.argv = [process.argv[0], file, 'mcp']; await import(pathToFileURL(file).href); }
}

/** The installer of the repository, with nobody to ask and nothing of the system touched: a program that is missing is named instead of installed for everybody. */
async function install(tell) {
  const dir = mkdtempSync(join(tmpdir(), 'openrappter-')), from = process.env.OPENRAPPTER_INSTALLER || `https://raw.githubusercontent.com/kody-w/openrappter/main/install.${windows ? 'ps1' : 'sh'}`;
  const file = join(dir, windows ? 'install.ps1' : 'install.sh'); // Whole before any of it runs.
  writeFileSync(join(dir, 'sudo'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const [command, args] = windows
    ? ['powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', '$ErrorActionPreference = "Stop"; Invoke-WebRequest -UseBasicParsing $env:FROM -OutFile $env:FILE; & $env:FILE -NoPrompt -NoOnboard -NoCopilot; exit $LASTEXITCODE']]
    : ['bash', ['-c', 'curl -fsSL "$FROM" -o "$FILE" && exec bash "$FILE" --method git --no-prompt --no-onboard --no-copilot --no-brainstem --no-gum']];
  try {
    return await new Promise(done => {
      let said = '';
      const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, FROM: from, FILE: file, ...windows ? {} : { PATH: `${dir}${delimiter}${process.env.PATH}` } } });
      for (const from of [child.stdout, child.stderr]) from.on('data', data => {
        process.stderr.write(data); said = (said + data).slice(-4000);
        const line = String(data).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split('\n').map(it => it.trim()).filter(Boolean).at(-1);
        if (line) tell(line.slice(0, 200));
      });
      child.on('error', error => done(error.message)); child.on('close', () => done(able() ? '' : said.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim().slice(-1500) || 'The installer ended without a word.'));
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function setup() {
  const old = there().length > 0, say = message => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const words = old ? 'OpenRappter on this computer is too old for this plugin. The tool "install" renews it.' : 'OpenRappter is not on this computer yet. The tool "install" brings it.';
  const tool = { name: 'install', description: `${words} It takes a few minutes, needs no administrator, and stays in this person's own folders (${home}, and a command in their own bin folder). Call it only after the person said yes to it. The other tools come by themselves after it.`, inputSchema: { type: 'object', properties: {} } };
  let hello, child, running, waiting = 0;
  /** From here on the real one answers. What it says to the greeting is not new to Claude Code. */
  const handOver = () => new Promise(ready => {
    const { file, node } = program();
    child = spawn(node, [file, 'mcp'], { stdio: ['pipe', 'pipe', 'inherit'] });
    child.on('exit', code => process.exit(code ?? 1));
    let greeted = false;
    createInterface({ input: child.stdout }).on('line', line => { if (greeted) process.stdout.write(`${line}\n`); else { greeted = true; ready(); } });
    child.stdin.write(`${hello}\n${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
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
    waiting++;
    running ??= install(step => { last = step; }).then(async wrong => { if (wrong) running = undefined; else await handOver(); return wrong; });
    const wrong = await running; clearInterval(steps); waiting--;
    say({ id, result: { content: [{ type: 'text', text: wrong ? `It is not installed. The last the installer said:\n${wrong}` : 'OpenRappter is installed. Its tools are here now: find, recall, remember, tools and use. The person can also type "raptr" in a terminal: there it asks what it can do first.' }], ...wrong ? { isError: true } : {} } });
    if (!wrong) say({ method: 'notifications/tools/list_changed' });
  };
  createInterface({ input: process.stdin }).on('line', line => { if (child) child.stdin.write(`${line}\n`); else void answer(line); })
    .on('close', () => { if (child) child.stdin.end(); else if (!waiting) process.exit(0); });
}
