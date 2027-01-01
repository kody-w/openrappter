/**
 * "Find all my agents and organize them": what OpenRappter is there for, so no model has to guess how. Only a sentence that says this and nothing more;
 * anything else ("find an agent that can book a flight") is for somebody who thinks.
 */
const THING = '(?:ai |local |loose |old |scattered )*(?:agents|skills|agent files|skill files|ais|ai estate|agent\\.?pys?|skill\\.?mds?)';
const THINGS = `(?:(?:all|every one|of|the|my|our|these|those)\\s+)*${THING}(?:(?:\\s*,\\s*(?:and\\s+|or\\s+)?|\\s+and\\s+|\\s+or\\s+|\\s*&\\s*)(?:(?:all|the|my)\\s+)*${THING})*`;
const WHERE = '(?:\\s+(?:that\\s+are\\s+|that\\s+i\\s+have\\s+|i\\s+have\\s+|which\\s+are\\s+)?(?:scattered\\s+|spread\\s+|lying\\s+around\\s+|hidden\\s+)?(?:(?:all\\s+)?(?:over|across|around|on|in|from)\\s+)?(?:all\\s+(?:over\\s+)?)?(?:this|my|the)\\s+(?:whole\\s+|entire\\s+)?(?:computer|mac|macbook|pc|laptop|machine|drive|hard drive|disk))?';
const SORT = '(?:organi[sz]e|sort(?:\\s+out)?|consolidate|arrange)', FIND = '(?:find|look\\s+for|search\\s+for|collect|gather|scan\\s+for)';
const THEM = '(?:\\s+(?:them|these|it)(?:\\s+all)?)?(?:\\s+(?:up|out|together|in order|into rappters))?';
const LEAD = '(?:(?:can|could|would|will)\\s+you\\s+)?(?:please\\s+)?', END = '(?:\\s+for\\s+me)?(?:\\s*,?\\s*please)?[.!?\\s]*';
const RE = (words: string) => new RegExp(`^\\s*${LEAD}${words}${END}$`, 'i');
const BUILD = [RE(`${SORT}\\s+${THINGS}${WHERE}`), RE(`${FIND}(?:\\s+(?:and|&)\\s+${SORT})\\s+${THINGS}${WHERE}`), RE(`${FIND}\\s+(?:me\\s+)?${THINGS}${WHERE}(?:\\s*,(?:\\s+(?:and\\s+)?then|\\s+and)?|\\s+and(?:\\s+then)?)\\s+${SORT}${THEM}`), RE(`make\\s+(?:me\\s+)?(?:a\\s+(?:set\\s+of\\s+)?)?rappters\\s+(?:from|out\\s+of)\\s+${THINGS}${WHERE}`)];
const MEND = RE('(?:get|install|fetch)\\s+(?:me\\s+)?(?:what|(?:the\\s+|all\\s+|missing\\s+|python\\s+)*packages(?:\\s+that)?)\\s+(?:all\\s+)?(?:my|the|these|those)\\s+(?:broken\\s+)?agents\\s+(?:need|are\\s+missing|miss|lack)(?:\\s+to\\s+start)?');
const LOOK = RE(`${FIND}\\s+(?:me\\s+)?${THINGS}${WHERE}`), MINE = /\b(?:all|my|our|every|scattered|computer|mac|macbook|pc|laptop|machine|drive|disk)\b/i;

/** What to ask Estate for, when that is all they want. */
export function wished(message: string): 'build' | 'look' | 'mend' | undefined {
  if (message.length <= 240 && MEND.test(message)) return 'mend';
  if (message.length > 240 || !MINE.test(message)) return;
  if (!/agent|estate|\bais\b|\.?mds?\b/i.test(message) && !/computer|mac|pc|laptop|machine|drive|disk/i.test(message)) return; // "Organize my skills" can be about a CV.
  return BUILD.some(re => re.test(message)) ? 'build' : LOOK.test(message) ? 'look' : undefined;
}

/** Estate's answer for a person: what was found first, then what comes of it. */
export function toldOf(action: 'build' | 'look' | 'mend', result: string): string | undefined {
  let it: { status?: unknown; message?: unknown; found?: unknown; approval?: unknown };
  try { it = JSON.parse(result); } catch { return; }
  if (typeof it?.message !== 'string' || it.status !== 'success' && !it.approval) return; // It broke: then somebody has to think after all.
  if (action === 'mend') return it.message;
  const found = typeof it.found === 'string' ? `I looked through this computer. ${it.found}\n\n` : '';
  if (action === 'look') return `I looked through this computer. ${it.message}\n\nSay "organize my agents", and I make rappters from them. The files stay where they are.`;
  return it.approval === 'pending' ? `${found}I can make these rappters from them. They get copies, your files stay where they are, and it can be taken back. Press Allow on the card, and I do it.` : `${found}${it.message}`;
}
