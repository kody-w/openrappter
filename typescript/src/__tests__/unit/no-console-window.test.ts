import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// The gateway runs without a console window. On Windows a program it starts then gets one of its own, unless told not
// to: about two seconds each. One inventory scan started dozens and took a minute instead of two seconds.
const src = fileURLToPath(new URL('../../', import.meta.url));
// Programs only macOS or Linux have.
const elsewhere = /^\(\s*'(\/usr\/|\/bin\/|ps'|systemctl|systemd-run|launchctl|ioreg)/;

/** The text of a call, from its name to the bracket that closes it. */
function call(text: string, at: number) {
  let depth = 0;
  for (let i = text.indexOf('(', at); i < text.length; i++) {
    if (text[i] === '(') depth++;
    if (text[i] === ')' && --depth === 0 && text[i + 1] !== '(') return text.slice(at, i + 1);
  }
  return text.slice(at);
}

it('starts every program of the running gateway without a console window', () => {
  const missing: string[] = [];
  for (const folder of ['lan', 'needs', 'update', 'security', 'findings', 'visits', 'gateway', 'infra']) {
    for (const name of readdirSync(join(src, folder), { recursive: true, encoding: 'utf8' })) {
      if (!name.endsWith('.ts') || name.includes('.test.') || /(hatch-service|firewall)\.ts$/.test(name)) continue; // Hatch talks to a person; the firewall's helper hides it.
      const text = readFileSync(join(src, folder, name), 'utf8');
      if (!/from '(node:)?child_process'/.test(text)) continue;
      for (const { index } of text.matchAll(/(?<![.\w])(promisify\((execFile|exec)\)|execFileSync|execSync|spawnSync|spawn|execFile|exec)(?=\()/g)) {
        const made = call(text, index);
        const program = made.slice(made.startsWith('promisify') ? made.indexOf(')(') + 1 : made.indexOf('('));
        if (!made.includes('windowsHide') && !elsewhere.test(program)) missing.push(`${folder}/${name}: ${made.slice(0, 90).replace(/\s+/g, ' ')}`);
      }
    }
  }
  expect(missing).toEqual([]);
});
