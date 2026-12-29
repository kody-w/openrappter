// Embedded verbatim in both standalone installers. Node is already bootstrapped.
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { execFileSync } = require('node:child_process');
const dir = resolve(process.argv[2]);
const url = process.argv[3];
const flags = process.argv.slice(3);
const option = name => flags.includes(name) ? flags[flags.indexOf(name) + 1] : undefined;
const home = resolve(process.env.OPENRAPPTER_HOME || join(require('node:os').homedir(), '.openrappter'));
const root = dir === join(home, 'source') ? home : dir;
const stat = p => fs.lstatSync(p, { throwIfNoEntry: false });
// A checkout kept outside the home (a release folder) is still governed by the home's leases and cards.
for (const leases of [...new Set([join(root, 'leases'), join(home, 'leases')])]) {
  if (!stat(dir)?.isDirectory() || !stat(leases)?.isDirectory()) continue;
  for (const thing of ['install', 'gateway']) {
    const file = join(leases, `${thing}.json`);
    if (!stat(file)?.isFile()) continue;
    const l = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (l.until <= Date.now() || (option('--holder') && l.who === option('--holder'))) continue;
    const decision = flags.includes('--force') ? 'forced' : 'refused';
    const action = flags.includes('--check-leases') ? 'install preflight' : 'install update';
    fs.appendFileSync(join(leases, 'journal.jsonl'), JSON.stringify({ ...l, at: Date.now(), action, decision }) + '\n', { mode: 0o600 });
    if (decision === 'refused') {
      console.error(`${thing} held by ${l.who} until ${new Date(l.until).toISOString()}${l.why ? `: ${l.why}` : ''}`);
      process.exit(75);
    }
  }
}
const tilde = p => p.replace(/^~(?=\/|$)/, require('node:os').homedir());
const cardFolders = process.env.OPENRAPPTER_NEEDS_DIR ? [tilde(process.env.OPENRAPPTER_NEEDS_DIR)]
  : [...new Set([join(root, 'needs'), join(home, 'needs')])];
// A whole file without a numbered choice is somebody's note, not an answer (needs/index.ts). Any other file closes the card.
const closed = (needs, id) => {
  try {
    const a = JSON.parse(fs.readFileSync(join(needs, `${id}.answer.json`), 'utf8'));
    return a === null || (a.id === id && Number.isInteger(a.choice));
  } catch (e) { return e.code !== 'ENOENT'; }
};
for (const needs of cardFolders) {
  if (flags.includes('--force') || !stat(needs)?.isDirectory()) continue;
  for (const file of fs.readdirSync(needs)) {
    if (!/^[\w.-]{1,80}\.json$/.test(file) || file.endsWith('.answer.json')) continue;
    if (!stat(join(needs, file))?.isFile()) continue;
    let card;
    try { card = JSON.parse(fs.readFileSync(join(needs, file), 'utf8')); }
    catch (e) { if (e instanceof SyntaxError || e.code === 'ENOENT') continue; throw e; }
    if (card?.v !== 1 || card.gateway !== true || `${card.id}.json` !== file || !Number.isFinite(card.created) ||
        (card.expires != null && card.expires <= Date.now() / 1000) || closed(needs, card.id)) continue;
    // `openrappter update` restarts the gateway, and these questions are resumed from files alone (lan/repos.ts).
    if (option('--to') !== undefined || option('--holder') !== undefined) {
      if (card.source === 'absorb' && /^(owner|repos)-[0-9a-f]{64}$/.test(card.id)) continue;
      if (card.source === 'doors' && /^door-[0-9a-f]{64}$/.test(card.id)) continue;
      if (typeof card.source === 'string' && card.source.startsWith('relay:') && card.expires == null &&
        /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(card.id)) continue;
    }
    console.error(`Gateway card ${card.id} open since ${new Date(card.created * 1000).toISOString()}`);
    process.exit(75);
  }
}
if (flags.includes('--check-leases')) process.exit(0);
const git = (args, env = {}, input) => execFileSync('git', ['--no-optional-locks', ...args], {
  cwd: dir, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, ...env }, input,
}).trim();

function preserve(head, dirty) {
  let wip;
  if (dirty) {
    const tmp = fs.mkdtempSync(join(require('node:os').tmpdir(), 'openrappter-index-'));
    try {
      const env = { GIT_INDEX_FILE: join(tmp, 'index'), GIT_AUTHOR_NAME: 'OpenRappter',
        GIT_COMMITTER_NAME: 'OpenRappter', GIT_AUTHOR_EMAIL: 'local@invalid', GIT_COMMITTER_EMAIL: 'local@invalid',
        GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z' };
      fs.copyFileSync(git(['rev-parse', '--path-format=absolute', '--git-path', 'index']), env.GIT_INDEX_FILE);
      const staged = git(['commit-tree', git(['write-tree'], env), '-p', head, '-m', 'Index'], env);
      git(['add', '-A', '--', '.'], env);
      wip = git(['commit-tree', git(['write-tree'], env), '-p', head, '-p', staged, '-m', 'Unsaved work'], env);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  const previous = git(['for-each-ref', '--format=%(objectname) %(refname)', 'refs/absorbed/local']).split('\n');
  const kept = previous.find(line => line.startsWith(`${wip || head} `) && line.endsWith('-wip') === !!wip);
  const ref = kept ? kept.split(' ')[1].replace(/-wip$/, '') : `refs/absorbed/local/${Date.now()}`;
  if (!kept) git(['update-ref', '--stdin'], {}, `create ${ref} ${head}\n` + (wip ? `create ${ref}-wip ${wip}\n` : ''));
  console.log(`kept your local changes as ${ref}${wip ? ` and ${ref}-wip` : ''}`);
}

if (!fs.existsSync(join(dir, '.git'))) {
  if (!url || fs.lstatSync(dir).isSymbolicLink()) throw new Error('Expected an installation directory');
  const fresh = fs.mkdtempSync(`${dir}.install-`);
  execFileSync('git', ['clone', '--quiet', '--', url, fresh]);
  const meta = join(fresh, '.git');
  const edits = git([`--git-dir=${meta}`, `--work-tree=${dir}`, 'diff', '--name-only', 'HEAD', '--']);
  if (!edits) {
    fs.renameSync(meta, join(dir, '.git'));
    fs.rmSync(fresh, { recursive: true, force: true });
    console.log(`Adopted ${dir} in place`);
  } else {
    const beside = `${dir}.kept-${Date.now()}`;
    fs.renameSync(dir, beside);
    console.log(`Kept your folder beside the install at ${beside}`);
    fs.renameSync(fresh, dir);
    for (const name of ['node', 'tools', 'logs/brainstem-installer.log']) {
      const src = join(beside, name);
      if (fs.existsSync(src) && !fs.existsSync(join(dir, name))) fs.cpSync(src, join(dir, name), { recursive: true });
    }
  }
} else {
  const head = git(['rev-parse', 'HEAD']);
  const dirty = git(['status', '--porcelain', '--untracked-files=all']);
  const branch = git(['branch', '--show-current']);
  const upstream = branch && git(['for-each-ref', '--format=%(upstream)', `refs/heads/${branch}`]);
  if (dirty || !upstream || git(['rev-list', '-1', head, '--not', upstream])) preserve(head, dirty);
  git(['fetch', '--no-tags', ...(git(['rev-parse', '--is-shallow-repository']) === 'true' ? ['--unshallow'] : []),
    ...(upstream ? [] : ['origin', 'main'])]);
  // `openrappter update` names the exact commit it built and checked.
  const next = git(['rev-parse', '--verify', `${option('--to') || upstream || 'FETCH_HEAD'}^{commit}`]);
  if (head === next) console.log('Already up to date');
  else if (!branch || git(['rev-list', '-1', head, '--not', next])) {
    console.log(`Update fetched as ${next}; local history stays active`);
  } else if (dirty && git(['diff', '--name-only', '-z', head, next]).split('\0')
    .some(path => path && git(['status', '--porcelain', '--', `:(literal)${path}`]))) {
    console.log(`Update fetched as ${next}; local history stays active with unsaved work`);
  } else {
    git(['merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', next]);
    console.log(`Updated to ${next}`);
  }
}
