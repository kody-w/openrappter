// The opening: what a person meets first. It finds something to think with by itself, does one real thing for them, and only then
// offers the rest. Its order and its rules come from the desktop app's opening: nothing is asked before something needs it.
import { plan, withoutDownloads, type Plan } from '../estate/build.js';
import { search } from '../estate/find.js';
import { unchosen } from '../agents/python.js';
import { cloudIsOut, talkers } from '../providers/local-model.js';

export type Place = { name: string; url: string; models: string[] };
export type Found = { token: string | null; here: Place[]; pack: Place[]; /** Until when the account's service said it takes no questions. */ closed?: string };
export type Local = { url: string; model?: string; only?: boolean; share?: boolean; /** The environment sets it (OPENRAPPTER_LOCAL_URL): nothing chosen here would count. */ fixed?: boolean };
/** Who answers: the words for it, and the one that steps in. */
export type Thinker = { name: string; backup?: string };

/** What the opening says and asks. `null` from a question: the person wants out. */
export interface Ui {
  hello(): void;
  say(text: string): void;
  ask(message: string, otherwise: string): Promise<string | null>;
  yes(message: string, otherwise?: boolean): Promise<boolean | null>;
  pick(message: string, options: { value: string; label: string; hint?: string }[]): Promise<string | null>;
  busy(text: string): { say(text: string): void; stop(text: string): void };
  answer(text: string, by?: string): void;
  bye(text: string): void;
}
/** What the opening does, so that a test can go through it without a network, a sign-in or a model. */
export interface Hands {
  find(): Promise<Found>;
  local(): Local | undefined;
  /** Does anything answer at that address just now? A quick look, no question. */
  there(url: string): Promise<boolean>;
  keepLocal(set: Local): void;
  /** Ask a model one question that needs a tool. */
  tryLocal(at: { url: string; model?: string }): Promise<{ model: string; tools: boolean }>;
  /** A model that fits this computer and is not here yet. */
  fits(): Promise<{ model: string; gb: number } | { why: string }>;
  download(model: string, say: (text: string) => void): Promise<{ url: string; model?: string }>;
  signIn(show: (code: string, url: string) => void): Promise<string>;
  /** `by`: the model that stepped in, when it was not the one that was asked. `doing`: what it is at. */
  think(question: string, token: string | null, doing: (text: string) => void): Promise<{ text: string; by?: string }>;
  /** What agents can do of it by themselves when no AI answered. `done`: only what is over with that, no help and nothing from the memory. */
  alone(question: string, error: unknown, done: boolean): Promise<string | undefined>;
  look(): Promise<Plan>;
  /** `first`: whom to ask first. Nobody when the person has removed them all. */
  build(p: Plan): { names: string[]; first?: string };
  /** Does it keep the agents and skills here in order already? */
  kept(): boolean;
  keep(): void;
  /** Which of them cannot start, in words, or nothing. */
  broken(): Promise<string>;
  /** The other AIs here that do not have it at hand yet, and putting it into their settings. */
  others(): string[];
  joinThem(): string;
  /** The no is for those to come as well. */
  notThem(): string | undefined;
  running(): Promise<boolean>;
  /** Does it start with the computer? Also yes when nobody can say. */
  comesBack(): boolean;
  /** It runs then. Why it does not come back after a restart, when that did not work. */
  stayOn(): Promise<string | undefined>;
  done(): Promise<void>;
}

/** What Enter asks. Safe on every computer, needs no permission, and is about something of theirs. */
export const FIRST = 'How is this computer doing?';
/** `OpenferenceLabs/Qwen4-35B-A3B-GGUF:IQ3_XXS` is no name to greet somebody with. */
export const short = (model: string) => model.split('/').at(-1)!.replace(/:latest$/, '').replace(/[-_]?gguf(?::\S+)?$/i, '').replace(/[-_](?:uncensored|instruct|it|chat|q\d\w*)(?=[-_:]|$)/gi, '') || model;
const from = (p: Place, pack: Place[]) => pack.includes(p) ? `from ${p.name}` : 'on this computer';

const why = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\.+$/, '');
const ONE_TRY = 60_000, ALL_TRIES = 150_000;
/** A model that takes longer than this for its first answer is none to begin with. */
async function soon<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([work, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('it takes too long')), ms); })]); } finally { clearTimeout(timer); }
}

/** Someone to think with, from what is here. Nothing is asked: a sign-in of theirs goes first, then a model on this computer, then one of the pack. */
export async function settle(found: Found, hands: Pick<Hands, 'local' | 'keepLocal' | 'tryLocal' | 'there'>, tried = new Set<string>()): Promise<Thinker | null> {
  const set = hands.local(), places = set?.fixed ? [] : [...found.here, ...(set?.only && !set.url.startsWith('pack:') ? [] : found.pack)].flatMap(p => talkers(p.models).slice(0, 3).map(model => ({ p, model }))).filter(c => !tried.has(`${c.p.url} ${c.model}`));
  const works = !!set && !tried.has(`${set.url} ${set.model}`) && await hands.there(set.url);
  // What they chose stays: only their own model, and shared with the pack. "Only my own" is never moved to another computer unasked.
  const keep = ({ p, model }: { p: Place; model: string }) => hands.keepLocal({ url: p.url, model, only: set?.only, share: set?.share && found.here.includes(p) });
  const words = ({ p, model }: { p: Place; model: string }) => `${short(model)} ${from(p, found.pack)}`;
  if (found.token && !set?.only) {
    if (set) return !works ? { name: 'GitHub Copilot' } : { name: 'GitHub Copilot', backup: set.model ? short(set.model) : 'your own model' };
    if (!places.length) return { name: 'GitHub Copilot' };
    keep(places[0]); // It answers when the cloud does not.
    return { name: 'GitHub Copilot', backup: words(places[0]) };
  }
  if (works) return { name: set.model ? short(set.model) : 'your own model' };
  let talks: typeof places[number] | undefined;
  const until = Date.now() + ALL_TRIES;
  for (const c of places) {
    const left = until - Date.now();
    if (left <= 0) break;
    const { tools } = await soon(Math.min(ONE_TRY, left), hands.tryLocal({ url: c.p.url, model: c.model })).catch(() => ({ tools: undefined }));
    if (tools === undefined) { tried.add(`${c.p.url} ${c.model}`); continue; }
    if (tools) { talks = c; break; }
    talks ??= c; // One that can only talk is better than none.
  }
  if (!talks) return null;
  keep(talks);
  tried.add(`${talks.p.url} ${talks.model}`); // Whoever fails after this is not taken a second time.
  return { name: words(talks) };
}

/** Nothing here thinks yet: the person chooses once. Null: not now. */
async function choose(ui: Ui, hands: Hands, found: Found): Promise<Thinker | null> {
  const own = hands.local();
  if (own?.fixed) {
    ui.say(`OPENRAPPTER_LOCAL_URL sets your own model: ${own.url}. It does not answer. Start it, or take that setting out to choose another one.`);
    if (own.only) return null; // Nothing else may be asked.
  }
  for (;;) {
    const fits = await hands.fits(), set = hands.local();
    const how = await ui.pick('I need something to think with. What suits you?', [
      { value: 'github', label: 'My GitHub account', hint: set?.only ? 'until now only your own model answers; with this your questions go to GitHub as well' : 'it needs Copilot; you type a short code on any device' },
      ...('model' in fits && !set?.fixed ? [{ value: 'model', label: 'A model on this computer', hint: `${fits.gb} GB to download, no account, nothing leaves this computer` }] : []),
      { value: 'later', label: 'Not now' },
    ]);
    if (!how || how === 'later') return null;
    let b: ReturnType<Ui['busy']> | undefined;
    try {
      if (how === 'github') {
        found.token = await hands.signIn((code, url) => { ui.say(`Open ${url} and type\n\n    ${code}\n`); b = ui.busy('Waiting for you there'); });
        found.closed = undefined; // It can be another account. If it is not, the first question tells.
        b?.stop('You are signed in.');
        if (set?.only) hands.keepLocal({ ...set, only: false }); // They were told, and chose it.
        return await settle(found, hands);
      }
      if (!('model' in fits)) continue;
      b = ui.busy(`Downloading ${fits.model}`);
      const at = await hands.download(fits.model, text => b!.say(`Downloading ${fits.model}: ${text}`));
      hands.keepLocal({ ...at, only: set?.only, share: set?.share }); b.stop(`${short(fits.model)} is here.`);
      return { name: `${short(fits.model)} on this computer` };
    } catch (error) { const why = `That did not work: ${error instanceof Error ? error.message : error}`; if (b) b.stop(why); else ui.say(why); }
  }
}

/** Works on every computer, with no AI and no account. */
const ALONE = 'Some things need no AI. Say them any time:\n  raptr "how is this computer?"\n  raptr "remind me tomorrow at 9 to call the bank"\n  raptr "weather in Paris, France"';

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const list = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

export async function opening(ui: Ui, hands: Hands): Promise<void> {
  const later = 'Go on any time: raptr onboard';
  ui.hello();
  // What is here is looked up while they read.
  const b = ui.busy('Looking for something to think with');
  const found = await hands.find();
  let thinker = await settle(found, hands);
  const closed = thinker?.name === 'GitHub Copilot' && found.closed;
  b.stop(closed ? `GitHub Copilot takes no more questions until ${closed}. ${thinker!.backup ? `Until then ${thinker!.backup} answers.` : !hands.local()?.fixed && [...found.here, ...found.pack].some(p => talkers(p.models).length) ? 'Until then I look for another one to think with.' : 'Until then I do what needs no AI.'}` : thinker ? `I think with ${thinker.name}.${thinker.backup ? ` If that is ever out, ${thinker.backup} steps in.` : ''}` : 'Nothing here thinks yet.');
  thinker ??= await choose(ui, hands, found);

  if (thinker) {
    let question = await ui.ask('What can I do for you? Say it in your own words.', FIRST);
    if (question === null) return ui.bye(later);
    const tried = new Set<string>();
    let stoodIn = !!closed; // Said once, and not again after the first line.
    let out = false; // The last one who was asked did not answer, and nobody else is there yet.
    let signedIn = false;
    const nowBy = (other: Thinker) => signedIn ? `Until GitHub Copilot is back, ${other.name} answers.` : `From now on I think with ${other.name}.`;
    /** Only when their own model was asked too and did not answer. */
    const next = async () => {
      signedIn ||= !!found.token;
      const set = hands.local(); if (set) tried.add(`${set.url} ${set.model}`);
      const other = await settle({ ...found, token: null }, hands, tried);
      if (other) { found.token = null; out = false; stoodIn = true; }
      return other;
    };
    while (question) {
      const w = ui.busy('On it');
      try {
        const { text, by } = await hands.think(question, found.token, text => w.say(text));
        w.stop('Here it is.'); ui.answer(text, by && !stoodIn && thinker!.name === 'GitHub Copilot' ? `${thinker!.name} did not answer, so ${short(by)} did.` : undefined);
        stoodIn ||= !!by; out = false;
        await hands.done();
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error), set = hands.local();
        // Without a sign-in the cloud's refusal comes back. Who thinks with a model of their own did not ask for one.
        w.stop(/No GitHub token found/.test(why) && thinker!.name !== 'GitHub Copilot' ? `${thinker!.name} did not answer.` : `${thinker!.name} did not answer: ${why}`);
        // Where the fault is in the question, their own model was never asked. It stays as it is.
        out = !set || !!set.only || !!cloudIsOut(error);
        const ran = ((error as { ran?: { tool: string }[] } | null)?.ran ?? []).map(step => step.tool);
        if (ran.length) { // Whoever is next would do it a second time.
          ui.say(`It had begun and used ${list([...new Set(ran)])}. Look whether it is done before you ask again.`);
          const other = out ? await next() : null;
          if (other) { thinker = other; ui.say(nowBy(other)); }
        } else {
          let did = await hands.alone(question, error, true).catch(() => undefined);
          if (!did && !out) ui.say(/HTTP 4|no choices/i.test(why) ? 'Say it in other words, or ask something else.' : 'Try it once more, or ask something else.');
          else if (!did) {
            // The same question goes to whoever is next. Nobody types it twice.
            let other = await next();
            if (!other) did = await hands.alone(question, error, false).catch(() => undefined);
            if (!other && !did) { found.token = null; other = await choose(ui, hands, found); if (other) out = false; else { thinker = null; break; } }
            if (other) { thinker = other; ui.say(`I try it with ${other.name}.`); continue; }
          }
          if (did) { ui.answer(did); await hands.done(); }
        }
      }
      question = await ui.ask('Anything else? Enter goes on.', '');
      if (question === null) return ui.bye(later);
    }
    // Who only pressed Enter was not asked yet who else could think.
    if (thinker && out) {
      const w = ui.busy('Looking for another one to think with'), other = await next();
      w.stop(other ? nowBy(other) : 'Nobody else is here yet.');
      thinker = other ?? await choose(ui, hands, found);
    }
    if (!thinker) ui.say(ALONE);
  } else ui.say(ALONE);

  // One yes for all of it: finding, sorting, keeping in order, the other AIs, and staying on, without which nothing is kept. All that it covers is said first.
  const on = await hands.running() && hands.comesBack(), reach = 'remind you and be reached from your other computers', others = hands.others();
  let stay: boolean | null = false, keeps = false;
  if (!hands.kept()) {
    ui.say(['I can look after the agents and skills you have:', `- I find them on this computer and make rappters of copies. Your files stay where they are.${process.platform === 'darwin' ? ' macOS may ask you about a folder or two.' : ''}`,
      '- What is new I sort in by myself, also from computers you pair with this one, once you say yes there.',
      '- As part of a rappter an agent can run here, when that rappter is asked. What lies in Downloads I leave out until you choose it.',
      ...others.length ? [`- I am at hand in ${list(others)} too, and in those you add later. Each finds there what you told the others, once you allowed that.`] : [],
      ...on ? [] : [`- For that I stay on in the background, also after a restart. Then I can also ${reach}.`]].join('\n'));
    const care = await ui.yes('Shall I do all that from now on? You can stop it at any time.', false);
    if (care === null) return ui.bye(later);
    if (care) {
      stay = true;
      const l = ui.busy('Looking'), p = await hands.look().catch(() => null), left = p?.search.left ?? 0;
      const agents = p?.rappters.reduce((n, r) => n + r.agents.length, 0) ?? 0, skills = p?.rappters.reduce((n, r) => n + r.skills.length, 0) ?? 0;
      if (!p?.search.whole) l.stop('There is more to look through than I can in this moment. I do it in the background.'); // Nothing is made from half a look.
      else if (!agents && !skills) l.stop(left ? 'None outside Downloads.' : 'None yet. Say "make an agent that…" and I write you one.');
      else {
        l.stop(`You have ${list([...agents ? [many(agents, 'agent')] : [], ...skills ? [many(skills, 'skill')] : []])} here.`);
        try { const { names, first } = hands.build(p); ui.say(first ? `${list(names)} ${names.length === 1 ? 'is' : 'are'} ready. Ask one: raptr estate ask ${first} "What can you do?"` : 'You removed the rappters I made of them before, so I make none again. If you want them after all: raptr estate build'); const wrong = first && await hands.broken(); if (wrong) ui.say(wrong); }
        catch (error) { ui.say(`I could not make rappters of them: ${why(error)}. Any time: raptr estate`); }
      }
      if (left) ui.say(`${left} more ${left === 1 ? 'lies' : 'lie'} in Downloads and may be somebody else's. To see them and choose: raptr estate`);
      try { hands.keep(); keeps = true; } catch (error) { ui.say(`I could not write down that I keep them in order: ${why(error)}. Try: raptr estate keep on`); }
    }
    if (others.length) { const said = care ? hands.joinThem() : hands.notThem(); if (said) ui.say(said); }
  } else if (others.length) {
    const join = await ui.yes(`You also use ${list(others)}. Shall I be at hand there too, and in those you add later? Then each finds what you told the others, once you allowed that.`, false);
    if (join === null) return ui.bye(later);
    if (join) ui.say(hands.joinThem()); else { const wrong = hands.notThem(); if (wrong) ui.say(wrong); }
  }

  // Last, so that it starts with everything that is there by now.
  let runs = on;
  if (!on) {
    stay ||= await ui.yes(`Shall I stay on in the background, also after a restart? Then I can ${reach}.`, false);
    if (stay) {
      const s = ui.busy('Settling in');
      try {
        const wrong = await hands.stayOn(); runs = true;
        s.stop(wrong ? `I run now, but I could not see to it that I come back after a restart: ${wrong}. After one: raptr gateway start` : 'I stay on, also after a restart. To end that: raptr gateway autostart off, then raptr gateway stop');
      } catch (error) { s.stop(`I could not stay on: ${why(error)}. Try: raptr gateway start`); }
    }
  }
  if (keeps) ui.say(`${runs ? 'From now on' : 'As soon as I run in the background,'} I keep your agents and skills in order. Take the last step back and stop: raptr estate undo        Only stop: raptr estate keep off`);
  await hands.done();
  ui.bye(thinker ? 'Talk to me: raptr        More, when you want it: raptr onboard --more' : later);
}

export const lookAtHome = async (root: string, home: string) => plan(withoutDownloads(home, await search(root, { stop: AbortSignal.timeout(20_000), skip: [home], waiting: unchosen(home) })));
