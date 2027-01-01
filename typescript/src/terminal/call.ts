/** A call in the terminal: it listens, the AI works, the answer is said aloud, and it listens again. What is said becomes words on this Mac. */
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { release } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { installFolder } from '../update/state.js';

export interface Ears { command: string; args: string[] }

/** What asks for the microphone has to say why. */
const WHY = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.openrappter.call</string><key>CFBundleName</key><string>raptr</string>
<key>NSMicrophoneUsageDescription</key><string>So you can talk with raptr when you start a call.</string></dict></plist>\n`;

/** The program that listens, made on this Mac the first time. Or why there is none, in words for the person. */
export async function earsHere(home: string, from = installFolder): Promise<Ears | string> {
  if (process.platform !== 'darwin' || Number.parseInt(release(), 10) < 25) return 'A call needs a Mac with macOS 26 or newer: it turns what you say into words by itself.';
  if (process.env.SSH_CONNECTION) return 'You are on this Mac from another computer, and its microphone would not hear you. Start the call at the Mac itself.';
  const parts = [join(from, 'typescript', 'native', 'Call.swift'), join(from, 'app', 'native', 'Over.swift')];
  if (!parts.every(existsSync)) return 'This raptr came without its ears. The full install has them: https://kody-w.github.io/openrappter/';
  const made = createHash('sha256').update(WHY); for (const part of parts) made.update(readFileSync(part));
  const folder = join(home, 'ears'), command = join(folder, `call-${made.digest('hex').slice(0, 16)}`);
  if (existsSync(command)) return { command, args: [] };
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const work = mkdtempSync(join(folder, 'new-'));
  try {
    const plist = join(work, 'Info.plist'), fresh = join(work, 'call'); writeFileSync(plist, WHY);
    await promisify(execFile)('xcrun', ['swiftc', '-O', '-swift-version', '5', '-parse-as-library', '-o', fresh, ...parts, '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist], { timeout: 180_000, maxBuffer: 2 ** 24 });
    renameSync(fresh, command);
    return { command, args: [] };
  } catch { return 'The ears could not be made. They need Apple\'s command line tools: run  xcode-select --install  and try again.'; } finally { rmSync(work, { recursive: true, force: true }); }
}

const BYE = /^\W*(?:(?:ok(?:ay)?|thanks|thank you)\W+)?(?:good ?bye|bye(?: bye)?|hang up|end (?:the |this )?call)\W*$/i;
const ALONE = 5 * 60_000;

export class VoiceCall {
  /** One after the other, round and round. Only while it is `listening` is the microphone on. */
  state: 'starting' | 'fetching' | 'listening' | 'working' | 'speaking' = 'starting';
  /** What it has heard of this turn. */
  words = '';
  private over = false; private saying?: ChildProcess; private alone?: NodeJS.Timeout;
  private readonly child: ChildProcess;
  constructor(ears: Ears, private readonly on: { said(text: string): void; changed(): void; over(why: string): void }, private readonly voice: Ears = { command: 'say', args: [] }) {
    this.child = spawn(ears.command, ears.args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    this.child.stdin!.on('error', () => {}); // When it ended, `close` says so.
    this.child.on('error', () => this.end('The ears could not start.'));
    this.child.on('close', () => this.end('It stopped hearing you.'));
    createInterface({ input: this.child.stdout! }).on('line', line => { let it: Record<string, unknown>; try { it = JSON.parse(line); } catch { return; } if (!this.over && it) this.heard(it); });
  }

  listen(): void {
    if (this.over) return;
    this.hush(); this.words = ''; this.state = 'listening'; this.ask('listen');
    clearTimeout(this.alone); this.alone = setTimeout(() => this.end('Nobody spoke for five minutes.'), ALONE); this.on.changed();
  }
  work(): void { if (this.over || this.state === 'working') return; this.hush(); this.state = 'working'; this.words = ''; clearTimeout(this.alone); this.ask('stop'); this.on.changed(); }
  /** Says it, and then it is the person's turn again. */
  async answer(text: string): Promise<void> {
    if (this.over) return;
    this.state = 'speaking'; this.on.changed();
    if (text.trim() && !await this.say(text)) return;
    if (this.state === 'speaking') this.listen();
  }
  /** A word while it works. */
  tell(text: string): void { if (!this.over) void this.say(text); }
  end(why = ''): void {
    if (this.over) return;
    this.over = true; clearTimeout(this.alone); this.hush(); this.child.stdin!.end(); this.child.kill(); this.on.over(why);
  }

  private ask(what: 'listen' | 'stop') { this.child.stdin!.write(`${what}\n`); }
  private hush() { const was = this.saying; this.saying = undefined; was?.kill(); }
  /** -> whether it was said to the end. */
  private say(text: string): Promise<boolean> {
    this.hush();
    const mine = this.saying = spawn(this.voice.command, this.voice.args, { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    mine.stdin!.on('error', () => {}); mine.stdin!.end(text); // Never as an argument: it could begin like an option.
    return new Promise(done => { const ended = () => { const whole = this.saying === mine; if (whole) this.saying = undefined; done(whole); }; mine.on('error', ended); mine.on('close', ended); });
  }
  private heard(it: Record<string, unknown>) {
    if (it.state === 'denied') { this.end('The Mac does not let this terminal use the microphone. Allow it in System Settings, Privacy & Security, Microphone.'); return; }
    if (it.state === 'no microphone') { this.end('No microphone was found.'); return; }
    if (it.state === 'ready') { if (this.state === 'starting') this.listen(); return; } // Not when it works already.
    if (it.state === 'fetching' && this.state === 'listening') { this.state = 'fetching'; this.on.changed(); return; }
    if (it.state === 'listening' && this.state === 'fetching') { this.state = 'listening'; this.on.changed(); return; }
    const text = it.said ?? it.words;
    if (this.state !== 'listening' || typeof text !== 'string') return; // What came before it began to work.
    this.words = text.trim(); this.alone?.refresh();
    if (!('said' in it)) { this.on.changed(); return; }
    const said = this.words;
    if (!said) this.listen(); else if (BYE.test(said)) this.end(); else { this.work(); this.on.said(said); }
  }
}
