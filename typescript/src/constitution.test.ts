/** Constitution, article 8: a rule is in force only as far as something checks it. So its page is read here, and each check it names is run. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { agentPython } from './agents/python.js';
import { needsPerson } from './builder/index.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..'), read = (file: string) => readFileSync(join(root, file), 'utf8').replace(/\r\n/g, '\n');
const articles = read('docs/constitution.md').split(/^### (?=\d+\. )/m).slice(1).map(text => text.split(/^## /m)[0]);
const MINE = 'every article names a check, and each of them runs and passes';

// Agent files need Python, here as everywhere.
it.skipIf(!agentPython())(MINE, () => {
  expect(articles.map(text => Number.parseInt(text, 10))).toEqual(articles.map((_, n) => n + 1)); expect(articles.length).toBeGreaterThanOrEqual(8);
  const named = articles.flatMap(text => { const all = [...text.matchAll(/^\*Check:\* `typescript\/([^`]+)`, "([^"]+)"$/gm)].map(([, file, name]) => ({ file, name })); expect(all.length, `No check in: ${text.split('\n')[0]}`).toBeGreaterThan(0); expect(all.length, `One that cannot be read in: ${text.split('\n')[0]}`).toBe(text.match(/^.*check\W*:|^\*.*\.test\.ts/gim)!.length); return all; }).filter(one => one.name !== MINE);
  const dir = mkdtempSync(join(tmpdir(), 'constitution-')), out = join(dir, 'ran.json');
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(VITEST|NODE_ENV|TEST$|DEV$|PROD$|MODE$)/.test(name)));
    spawnSync(process.execPath, [join(root, 'typescript/node_modules/vitest/vitest.mjs'), 'run', ...new Set(named.map(one => one.file)), '--reporter=json', `--outputFile=${out}`], { cwd: join(root, 'typescript'), env, stdio: 'ignore', timeout: 280_000 });
    const ran = (JSON.parse(readFileSync(out, 'utf8')) as { testResults: { name: string; assertionResults: { title: string; ancestorTitles: string[]; status: string }[] }[] }).testResults;
    for (const { file, name } of named) {
      const its = ran.filter(one => one.name.replaceAll('\\', '/').endsWith(`/typescript/${file}`)).flatMap(one => one.assertionResults).filter(one => one.title === name || one.ancestorTitles.includes(name));
      expect(its.map(one => one.status), `${file}: ${name}`).toEqual(its.map(() => 'passed')); expect(its.length, `It did not run: ${file}: ${name}`).toBeGreaterThan(0);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 300_000);

it('who begins to work here is told of it first, and OpenRappter does not change it by itself', () => {
  for (const file of ['CLAUDE.md', 'AGENTS.md', '.github/copilot-instructions.md']) expect(read(file).slice(0, 1200), file).toContain('docs/constitution.md');
  expect(needsPerson(['docs/constitution.md', 'typescript/src/constitution.test.ts', 'typescript/src/gateway/__tests__/grail/expected.json'])).toHaveLength(3);
});
