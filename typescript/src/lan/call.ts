// A tool call on its way to another computer of the pack: one line that its owner reads on the card, and that runs as it stands there.
/** What a member says that it takes such calls. One that does not say it might take the line for a sentence. */
export const TAKES_CALLS = 'tool-calls';
const NAME = /^[\w-]{1,64}$/;
export const canCross = (tool: string) => NAME.test(tool);

// Letters that show nothing, or turn the ones around them, are written out: the card shows everything that is there.
const shown = (json: string) => json.replace(/(?! )[\p{Cc}\p{Cf}\p{Z}\p{Co}\p{Cn}\p{Default_Ignorable_Code_Point}\u2800]/gu, c => [...Array(c.length).keys()].map(i => `\\u${c.charCodeAt(i).toString(16).padStart(4, '0')}`).join(''));
export const forPack = (tool: string, kwargs: Record<string, unknown>) => `Use the tool ${tool}, exactly: ${shown(JSON.stringify(kwargs))}`;

/** Undefined: it is no such call. `null`: it wants to be one and is not written the one way there is, so that a card could show
 * something else than what runs (a name twice, a hidden letter). */
export function fromPack(line: string): { tool: string; json: string } | null | undefined {
  if (!/^\s*use\s+the\s+tool\b[\s\S]*,\s*exactly\s*:[^\w]*\{/i.test(line)) return undefined;
  const it = /^Use the tool ([\w-]+), exactly: (\{[\s\S]*\})$/.exec(line);
  if (!it || !canCross(it[1])) return null;
  try { return forPack(it[1], JSON.parse(it[2]) as Record<string, unknown>) === line ? { tool: it[1], json: it[2] } : null; } catch { return null; }
}
