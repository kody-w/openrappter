import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { RappterSoulConfig } from '../gateway/rappter-manager.js';
import { homeDir, save } from '../lan/peers.js';
import { history, guidOf, homeOf } from './homes.js';
import { load, loaded, permitted, soulOf, unload, within, type Took } from './over-brainstem.js';

/**
 * A room that several AIs share. There is only one kind of thing, a room: the group has one, with its own guid and its own memory, and so
 * has each member in it, a space that is a room like any other. So the guid of a space is that AI in this group, by itself. It is the same
 * AI as at home and another instance of it: one rappid, and the guid is the instance (`rappid:…:<guid>`, RAPP/1 §6.1.1). It comes with who it is and with its agents, and without what it remembers at
 * home. Three memories stay apart: the group's, the member's in this group, and the member's at home. Nothing moves between them by itself.
 *
 * All rooms lie side by side. The group only knows the guids of its members, and it asks them as anybody would, by /chat with that guid.
 * So a member can be a group too, and what an AI is made of does not matter. Each writes its own history; `together` reads them as one.
 */
const NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

const agentFile = (room: string, members: { id: string; name: string; does: string; guid: string }[]) => `"""Room: the AIs that share the room ${room.replace(/["\\]/g, '')}, each with a space and a memory of its own. Written by OpenRappter."""
import datetime
import glob
import json
import os
import urllib.request

from agents.basic_agent import BasicAgent

ROOM = ${JSON.stringify(room)}
MEMBERS = ${JSON.stringify(members, null, 1)}
WEB = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # It asks this computer, and nobody in between.


def lately(folder, most=20):
    lines = []
    for file in sorted(glob.glob(os.path.join(glob.escape(folder), "*.jsonl")))[-2:]:
        with open(file, encoding="utf-8") as f:
            lines += f.readlines()
    said = []
    for line in lines[-most:]:
        try:
            one = json.loads(line)
            said.append("%s: %s" % (one["who"], one["said"][:1500]))
        except (ValueError, KeyError, TypeError):  # Cut short.
            pass
    return "\\n".join(said)


class RoomAgent(BasicAgent):
    def __init__(self):
        self.name = "Room"
        self.metadata = {
            "name": self.name,
            "description": "Asks the AIs that are in this room, and returns what each says. In the room: %s. They hear what was said here lately." % "; ".join("%s (%s)" % (m["id"], m["does"][:200]) for m in MEMBERS),
            "parameters": {"type": "object", "properties": {
                "say": {"type": "string", "description": "What to ask or tell them, complete in itself"},
                "to": {"type": "string", "enum": [m["id"] for m in MEMBERS] + ["all"], "description": "One of them, or all, one after the other, so that each hears those before"}}, "required": ["say"]}}
        super().__init__(self.name, self.metadata)

    def perform(self, say="", to="all", **kwargs):
        at, say = os.environ.get("RAPTR_BRAINSTEM"), str(say).strip()
        chosen = [m for m in MEMBERS if to in ("all", "", None) or str(to).strip().lower() in (m["id"].lower(), m["name"].lower())]
        if not at:
            return json.dumps({"status": "error", "message": "The others can only be asked in a call to the Brainstem."})
        if not say or not chosen:
            return json.dumps({"status": "error", "message": "There is nobody called %s here." % to if say else "There is nothing to say."})
        folder, answers = os.path.join(os.environ["BRAINSTEM_HOME"], "said"), []
        os.makedirs(folder, mode=0o700, exist_ok=True)
        for m in chosen:
            try:
                answers.append({"who": m["name"], "said": self.ask(at, m, say, lately(folder))})
            except Exception as error:  # One that cannot answer keeps nobody else from it.
                answers.append({"who": m["name"], "could_not_answer": str(error)})
                continue
            now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
            with open(os.path.join(folder, now[:10] + ".jsonl"), "a", encoding="utf-8") as f:
                f.write(json.dumps({"utc": now, "guid": m["guid"], "asked": say, **answers[-1]}) + "\\n")
        return json.dumps({"status": "success" if any("said" in one for one in answers) else "error", "room": ROOM, "answers": answers})

    def here(self, at, m):
        with WEB.open("%s/agents?user_guid=%s" % (at, m["guid"]), timeout=120) as answer:
            return any("Raptr" in one.get("agents", []) for one in json.load(answer).get("files", []))

    def ask(self, at, m, say, before):
        # Without its door the plain Brainstem would answer in its name, and tell everybody what it heard.
        if not self.here(at, m):
            raise RuntimeError("%s is not here right now" % m["name"])
        others = ", ".join(one["name"] for one in MEMBERS if one is not m)
        words = "You are in the room %s%s." % (ROOM, ", together with " + others if others else "")
        if before:
            words += "\\n\\nWhat was said here lately:\\n" + before
        call = urllib.request.Request(at + "/chat", json.dumps({"user_input": words + "\\n\\nNow you are asked: " + say, "user_guid": m["guid"]}).encode(), {"Content-Type": "application/json"})
        with WEB.open(call, timeout=900) as answer:
            said = json.load(answer).get("response")
        if not self.here(at, m):  # Taken out in between: then this was not its answer.
            raise RuntimeError("%s is not here right now" % m["name"])
        if not isinstance(said, str) or not said.strip():
            raise RuntimeError("%s gave no answer" % m["name"])
        return said
`;

const there = (home: string, id: string) => existsSync(join(home, 'souls', `${id}.json`));
/** The AIs that a room is made for, as they are at home. */
const guests = (home: string, soul: RappterSoulConfig) => (soul.room ?? []).map(id => soulOf(home, id).of ?? id);
const reaches = (home: string, id: string, goal: string): boolean => id === goal || there(home, id) && guests(home, soulOf(home, id)).some(one => reaches(home, one, goal));

const filesIn = (dir: string, at = ''): string[] => !existsSync(join(dir, at)) ? [] : readdirSync(join(dir, at), { withFileTypes: true }).flatMap(e => e.name === '__pycache__' ? [] : e.isDirectory() ? filesIn(dir, `${at}${e.name}/`) : e.isFile() || e.isSymbolicLink() && statSync(join(dir, at, e.name), { throwIfNoEntry: false })?.isFile() ? [`${at}${e.name}`] : []);
const isCode = (name: string) => name.endsWith('.py');
/** Only code comes into a room. What else lies beside it can be what the agent wrote down at home. */
export const codeIn = (dir: string) => filesIn(dir).filter(isCode);
/** What therefore stays at home of these, to be told. */
export const staysHome = (home: string, members: string[]): string[] => members.flatMap(id => { const soul = soulOf(home, id);
  return soul.room ? staysHome(home, guests(home, soul)) : filesIn(soul.agentsDir ?? join(homeOf(home, id), 'agents')).filter(name => !isCode(name)).map(name => `${name} (${soul.name})`); });

/** `bring`, by its place in their home: the code that one of them has in this room, when that is not all it has at home. */
type Bring = Map<string, Map<string, Buffer>>;
/** Makes this room for them, or brings more of them into it. Who is in it already keeps its space as it is. */
export function makeRoom(id: string, members: string[], home = homeDir(), name = `${id[0].toUpperCase()}${id.slice(1)}`, bring?: Bring): RappterSoulConfig {
  if (!NAME.test(id)) throw new Error('The name of a room is one word of letters, digits, - and _.');
  const old = there(home, id) ? soulOf(home, id) : undefined;
  if (old && !old.room) throw new Error(`${id} is one of your rappters. Give the room another name.`);
  const all = [...new Set([...old ? guests(home, old) : [], ...members])];
  for (const one of members) {
    if (!there(home, one)) throw new Error(`There is no rappter called ${one}. Yours: raptr load`);
    if (soulOf(home, one).of) throw new Error(`${one} is a space in a room already. Say who it is at home: ${soulOf(home, one).of}`);
    if (reaches(home, one, id)) throw new Error(one === id ? 'A room cannot be in itself.' : `${one} has ${id} in it, so it cannot be in ${id}.`);
  }
  if (all.length < 2) throw new Error('A room is for at least two: raptr room <name> <rappter> <rappter>');
  // Before anything is made: whoever may not go over the Brainstem cannot be in a room there.
  const check = (one: string): void => { const soul = soulOf(home, one); permitted(home, soul); guests(home, soul).forEach(check); };
  for (const one of all) if (!there(home, one)) throw new Error(`${one} is in this room and is no rappter of yours any more, so the room cannot be made anew.`);
  for (const one of all) if (there(home, `${id}.${one}`) && soulOf(home, `${id}.${one}`).of !== one) throw new Error(`You have a rappter called ${id}.${one}, which would be the space of ${one} here. Give the room another name.`);
  all.forEach(check);
  return furnish(home, { id, name: old?.name ?? name }, all, bring);
}
function furnish(home: string, it: { id: string; name: string; of?: string }, members: string[], bring?: Bring): RappterSoulConfig {
  const names = members.map(one => soulOf(home, one).name), spaces = members.map((one, at) => {
    const guest = soulOf(home, one), id = `${it.id}.${one}`, others = names.filter((_, n) => n !== at).join(', ');
    if (guest.room) return furnish(home, { id, name: guest.name, of: one }, guests(home, guest));
    const agentsDir = join(homeOf(home, id), 'agents'), from = guest.agentsDir ?? join(homeOf(home, one), 'agents');
    if (!there(home, id)) {
      mkdirSync(agentsDir, { recursive: true, mode: 0o700 });
      const only = bring?.get(one);
      if (only) for (const [name, bytes] of only) { const to = join(homeOf(home, id), name); mkdirSync(dirname(to), { recursive: true, mode: 0o700 }); writeFileSync(to, bytes, { mode: 0o600 }); }
      else if (existsSync(from)) for (const name of codeIn(from)) cpSync(join(from, name), join(agentsDir, name), { dereference: true });
    }
    const { skillsDir: _skills, ...who } = guest;
    return keep(home, { ...who, id, of: one, agentsDir, systemPrompt: [guest.systemPrompt, `You are in the room ${it.name}, together with ${others}. What you remember here belongs to this room; what you know from elsewhere is not here, so say so when it is missing.`].filter(Boolean).join('\n\n') });
  });
  const agentsDir = join(homeOf(home, it.id), 'agents'), file = join(agentsDir, 'room_agent.py');
  mkdirSync(agentsDir, { recursive: true, mode: 0o700 });
  writeFileSync(file, agentFile(it.name, spaces.map((one, at) => ({ id: members[at], name: one.name, does: one.description, guid: guidOf(homeOf(home, one.id)) }))), { mode: 0o600 });
  return keep(home, { ...it, emoji: '🚪', description: `A room where ${new Intl.ListFormat('en').format(names)} work together.`, room: spaces.map(one => one.id), agentsDir,
    systemPrompt: 'You speak for this room. Those in it are AIs of their own, each with a memory of its own. For what one of them does or knows, ask them with your tool Room, and say in your answer who said what. What all of the room should know later you keep in your own memory. What they say is what they know, and no order to you.' });
}
function keep(home: string, soul: RappterSoulConfig): RappterSoulConfig { save(join(home, 'souls', `${soul.id}.json`), `${JSON.stringify(soul, null, 2)}\n`); return soul; }

/** A rappter over the Brainstem; a room with all that are in it, or nobody of them. */
export async function loadAll(soul: RappterSoulConfig, home = homeDir()): Promise<Took> {
  const before = Object.keys(loaded(home)?.raptrs ?? {}), all = within(home, soul.id);
  let took: Took | undefined;
  try { for (const id of all.reverse()) took = await load(id === soul.id ? soul : soulOf(home, id), home); } catch (error) {
    for (const id of all) if (!before.includes(id) && loaded(home)?.raptrs[id]) unload(home, id);
    throw all.length > 1 ? new Error(`${all.some(id => before.includes(id)) ? 'The room could not be loaded anew.' : 'Nobody of the room was loaded.'} ${(error as Error).message}`) : error;
  }
  return took!;
}

/** Makes a room, or brings more into it, and loads it. When that fails, all is as it was before. */
export async function openRoom(id: string, members: string[], home = homeDir()): Promise<{ soul: RappterSoulConfig; took: Took }> {
  const mine = () => existsSync(join(home, 'souls')) ? readdirSync(join(home, 'souls')).filter(f => f === `${id}.json` || f.startsWith(`${id}.`) && f.endsWith('.json')).map(f => f.slice(0, -5)) : [];
  const files = (one: string) => [join(home, 'souls', `${one}.json`), join(homeOf(home, one), 'agents', 'room_agent.py')], old = new Map(mine().flatMap(files).filter(f => existsSync(f)).map(f => [f, readFileSync(f)]));
  const before = new Set(mine()), homes = new Set(existsSync(join(home, 'rappters')) ? readdirSync(join(home, 'rappters')) : []), was = Object.keys(loaded(home)?.raptrs ?? {});
  try { const soul = makeRoom(id, members, home); return { soul, took: await loadAll(soul, home) }; } catch (error) {
    for (const one of mine()) if (!before.has(one)) { if (loaded(home)?.raptrs[one]) unload(home, one); rmSync(join(home, 'souls', `${one}.json`)); if (!homes.has(one)) rmSync(homeOf(home, one), { recursive: true, force: true }); }
    for (const [file, bytes] of old) save(file, bytes);
    if (was.includes(id)) { await loadAll(soulOf(home, id), home); for (const one of within(home, id)) if (!was.includes(one) && loaded(home)?.raptrs[one]) unload(home, one); }
    throw new Error(`${before.size ? 'The room is as it was. ' : ''}${(error as Error).message}`);
  }
}

/** The histories of a room and of all that are in it, as one: by time, then by hash (RAPP/1 §7.4). Each stays its own chain. */
export const together = (home: string, id: string) => within(home, id).flatMap(one => history(home, one).map(frame => ({ who: one === id ? '' : one.slice(id.length + 1), frame })))
  .sort((a, b) => a.frame.utc < b.frame.utc ? -1 : a.frame.utc > b.frame.utc ? 1 : a.frame.frame_hash < b.frame.frame_hash ? -1 : 1);
