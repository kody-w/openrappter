"""Clean launch pictures: only the creature's own windows (screencapture -l), placed on a plain dark background
with a drawn notch. Nothing else of the screen is ever captured."""
import json, os, shutil, subprocess, sys, time
from PIL import Image, ImageDraw

WT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))  # the repo root
BIN = WT + '/target/release/openrappter'
S = os.path.dirname(os.path.abspath(__file__)) + '/launch'
OUT = sys.argv[1] if len(sys.argv) > 1 else WT + '/docs/launch'
os.makedirs(OUT, exist_ok=True)

def scene(name, want, card=None, errand=None, opened=True, fake='mic,screen,ax', timeout=200):
    root = f'{S}/{name}'; shutil.rmtree(root, ignore_errors=True); os.makedirs(root + '/needs')
    if opened: open(root + '/opened', 'w').write('opened\n')
    if card: json.dump(card, open(f"{root}/needs/{card['id']}.json", 'w'))
    env = dict(os.environ, OPENRAPPTER_WINDOW_IDS='1', OPENRAPPTER_PERMS_FAKE=fake, OPENRAPPTER_MIND='http://127.0.0.1:7130')
    if errand: env['OPENRAPPTER_ERRAND'] = errand
    p = subprocess.Popen([BIN, '--box', root + '/needs'], env=env, stdout=subprocess.PIPE, text=True, bufsize=1)
    end = time.time() + timeout; got = None
    try:
        for line in p.stdout:
            print(name, '|', line.rstrip())
            if line.startswith('windows:'):
                f = dict(kv.split('=', 1) for kv in line.split()[1:5])
                if want(f):
                    time.sleep(0.6)
                    shots = {}
                    for k in ('dino', 'panel'):
                        if f[k] != '0':
                            path = f'{S}/{name}-{k}.png'
                            subprocess.run(['screencapture', '-x', '-o', '-l', f[k], path], check=True); shots[k] = path
                    got = shots; break
            if time.time() > end: break
    finally:
        p.terminate(); p.wait()
    if not got: sys.exit(f'{name}: never reached the wanted look')
    return got

def compose(name, shots):
    W, H = 1280, 800
    im = Image.new('RGB', (W, H), (24, 25, 28)); d = ImageDraw.Draw(im)
    nw, nh = 300, 56
    d.rounded_rectangle(((W - nw) // 2, -30, (W + nw) // 2, nh), radius=26, fill=(0, 0, 0))
    y = nh + 8
    dino = Image.open(shots['dino']).convert('RGBA')
    im.paste(dino, ((W - dino.width) // 2, y), dino); y += dino.height + 14
    if 'panel' in shots:
        pan = Image.open(shots['panel']).convert('RGBA')
        if pan.width > W - 80 or y + pan.height > H - 20:
            k = min((W - 80) / pan.width, (H - 20 - y) / pan.height); pan = pan.resize((int(pan.width * k), int(pan.height * k)), Image.LANCZOS)
        im.paste(pan, ((W - pan.width) // 2, y), pan)
    path = f'{OUT}/{name}.png'; im.save(path); print('saved', path)

now = time.time()
which = sys.argv[2:] or ['1-asleep', '2-needs-you', '3-receipt']
if '1-asleep' in which:
    compose('1-asleep', scene('1-asleep', lambda f: f['panel'] == '0' and '💤' in f['look']))
if '2-needs-you' in which:
    card = {'id': 'sample-walk', 'title': 'Want me to move your 3 pm walk to 4 pm?', 'ctx': 'It looks like rain at 3 and clear by 4.',
            'opts': [{'label': 'Move it', 'rec': True}, {'label': 'Keep it at 3'}], 'source': 'sample', 'created': now}
    compose('2-needs-you', scene('2-needs-you', lambda f: f['panel'] != '0' and '❗' in f['look'], card=card))
if '3-receipt' in which:
    compose('3-receipt', scene('3-receipt', lambda f: f['panel'] != '0' and '✨' in f['look'], errand=os.environ.get('ERRAND', 'Draft a short post with three ideas for a rainy Saturday and save it')))
if 'open' in which:
    compose('open-the-rappter', scene('open', lambda f: f['panel'] != '0', opened=False, fake='none', timeout=30))
if 'fix' in which:
    compose('fix-one-card', scene('fix', lambda f: f['panel'] != '0', opened=True, fake='mic,ax', timeout=30))
