import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { addSense, readSense, sensesDir } from './senses.js';
import { cardFile, cardsDir, inWords, isCharacter, outOfCard, readCharacter, type Traits } from './traits.js';

/** A name a file can have: "Pirate Bookkeeper" is pirate_bookkeeper. */
export const slug = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 60) || 'character';

/**
 * A character as a card: one agent.py as RAR has them. OpenRappter reads the character in it and keeps its limits. Put into any Brainstem's
 * agents folder it does what words can do there: it tells that Brainstem who it is.
 */
export function cardOf(home: string, called: { name: string; emoji?: string; description: string }, { card: _worn, ...traits }: Traits, today = new Date()): { name: string; source: string } {
  const own = Object.fromEntries((traits.senses ?? []).map(s => [s, join(sensesDir(home), `${s}_sense.py`)] as const).filter(([, path]) => existsSync(path)).map(([s, path]) => [s, readFileSync(path, 'utf8')]));
  const name = traits.name ?? called.name, id = slug(name), kind = id.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join('');
  const character = { schema: 'rapp-character/1.0', description: called.description, ...traits, name, emoji: traits.emoji ?? called.emoji, ...(Object.keys(own).length ? { own_senses: own } : {}) };
  // Python reads a backslash in a text as the start of something, and three quotes as its end.
  const py = (text: string) => JSON.stringify(text), inText = (value: unknown) => JSON.stringify(value, null, 2).replaceAll('\\', '\\\\');
  const told = [inWords({ ...traits, handoffs: [], limits: { never: traits.limits?.never } }), traits.limits?.without && `Do not use these tools: ${traits.limits.without.join(', ')}.`, traits.limits?.ask && `Ask the person and wait for their yes before you use: ${traits.limits.ask.join(', ')}.`].filter(Boolean).join('\n\n');
  const source = `# A character card. Wear it in OpenRappter: openrappter estate card wear <rappter> <this file>
# Or put it into a Brainstem's agents folder. There its limits are words only; OpenRappter keeps them.
import json

from agents.basic_agent import BasicAgent

__manifest__ = {
    "schema": "rapp-agent/1.0",
    "name": "@local/${id}",
    "version": "1.0.0",
    "display_name": ${py(name)},
    "description": ${py(`A character for a rappter: ${called.description}`.slice(0, 300))},
    "author": "local",
    "tags": ["character", "openrappter"],
    "category": "productivity",
    "requires_env": [],
    "dependencies": ["@rapp/basic_agent"],
    "made": "${today.toISOString().slice(0, 10)}",
}

CHARACTER = """
${inText(character)}
"""

TOLD = """
${inText(told)}
"""


class ${kind}Agent(BasicAgent):
    def __init__(self):
        self.name = "${kind}"
        self.metadata = {
            "name": self.name,
            "description": "Shows the character card you wear. Use it only when somebody asks about your character.",
            "parameters": {"type": "object", "properties": {}, "required": []},
        }
        super().__init__(self.name, self.metadata)

    def system_context(self):
        return "Your name is " + json.loads(CHARACTER)["name"] + ".\\n\\n" + json.loads(TOLD)

    def perform(self, **kwargs):
        return json.dumps(json.loads(CHARACTER), ensure_ascii=False)
`;
  readCharacter(source); // What cannot be read back is not given out.
  return { name: id, source };
}

/** What is in a card file, a bare agent.py or a RAR card page. */
export function opened(path: string) {
  const text = readFileSync(path, 'utf8'), source = /\.html?$/i.test(path) ? outOfCard(text) : text;
  if (!isCharacter(source)) throw new Error(`${basename(path)} is no character card.`);
  return { source, ...readCharacter(source) };
}

/** Keep a card, so that a rappter can wear it. An own sense of the same name stays as it is. */
export function keepCard(home: string, source: string): { name: string; stayed: string[] } {
  const { traits, senses } = readCharacter(source), name = slug(traits.name ?? 'character'), file = cardFile(home, name), stayed: string[] = [];
  if (existsSync(file) && readFileSync(file, 'utf8') !== source) throw new Error(`There is another card called ${name} already: ${file}. Move it away first.`);
  for (const [sense, text] of Object.entries(senses)) readSense(text, `${sense}_sense.py`); // All of them, before the first is kept.
  for (const [sense, text] of Object.entries(senses)) {
    const there = join(sensesDir(home), `${sense}_sense.py`);
    if (!existsSync(there)) addSense(home, text, `${sense}_sense.py`); else if (readFileSync(there, 'utf8') !== text) stayed.push(sense);
  }
  mkdirSync(cardsDir(home), { recursive: true, mode: 0o700 });
  writeFileSync(file, source, { mode: 0o600 });
  return { name, stayed };
}
