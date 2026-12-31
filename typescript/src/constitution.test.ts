/** Constitution, article 8: a rule is in force only as far as something checks it. So its page is read here, and each check it names has to be there. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { needsPerson } from './builder/index.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..'), read = (file: string) => readFileSync(join(root, file), 'utf8').replace(/\r\n/g, '\n');
const articles = read('docs/constitution.md').split(/^### (?=\d+\. )/m).slice(1).map(text => text.split(/^## /m)[0]);

it('every article names a check, and that check exists', () => {
  expect(articles.map(text => Number.parseInt(text, 10))).toEqual(articles.map((_, n) => n + 1)); expect(articles.length).toBeGreaterThanOrEqual(8);
  for (const text of articles) {
    const [, file, name] = /^\*Check:\* `([^`]+)`, "([^"]+)"$/m.exec(text) ?? [];
    expect(file, `No check in: ${text.split('\n')[0]}`).toBeTruthy();
    expect(existsSync(join(root, file)), file).toBe(true);
    // The words of a test that is there and runs: not skipped, and not only mentioned.
    expect(read(file).split('\n').some(line => line.includes(name) && /^\s*(?:it|describe)(?:\.each\(.*\)|\.skipIf\(!python\))?\(/.test(line)), `${file}: ${name}`).toBe(true);
  }
});

it('who begins to work here is told of it first, and OpenRappter does not change it by itself', () => {
  for (const file of ['CLAUDE.md', 'AGENTS.md', '.github/copilot-instructions.md']) expect(read(file).slice(0, 1200), file).toContain('docs/constitution.md');
  expect(needsPerson(['docs/constitution.md', 'typescript/src/constitution.test.ts', 'typescript/src/gateway/__tests__/grail/expected.json'])).toHaveLength(3);
});
