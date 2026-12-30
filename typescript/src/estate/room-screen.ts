/**
 * The pages of a room's computer (raptr-file.ts carries them, so that they are there without OpenRappter): its screen, what each application's page
 * gets along so that it can be recorded, and the film that comes of it. Plain text without backticks and dollar signs, so that it goes in as it is.
 */

/** The screen: each application in a frame of its own, and one bridge from it to its own agent.py. */
export const SCREEN = String.raw`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title></title>
<style>*{box-sizing:border-box}body{margin:0;height:100vh;display:grid;grid-template-rows:auto 1fr auto;font:15px system-ui;background:#f4f3ef;color:#222}
nav,footer{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px 12px;border-bottom:1px solid #d8d5cb}nav b{margin-right:8px}footer{border:0;border-top:1px solid #d8d5cb;font-size:14px;justify-content:space-between}footer:empty{display:none}
button{font:inherit;color:inherit;border:1px solid #c9c5b8;border-radius:8px;background:#fff;padding:5px 11px;cursor:pointer}button[aria-pressed=true]{background:#2b5d4b;border-color:#2b5d4b;color:#fff}#rec{margin-left:auto}#rec[aria-pressed=true]{background:#a3301f;border-color:#a3301f}
main{position:relative}iframe{position:absolute;inset:0;width:100%;height:100%;border:0;background:#fff}[hidden]{display:none}#say{max-width:36em;margin:12vh auto;padding:0 16px;line-height:1.5}code{overflow-wrap:anywhere}
@media(prefers-color-scheme:dark){body{background:#1f1f1d;color:#eee}nav,footer{border-color:#444}button{background:#2c2c29;border-color:#555}}</style>
<nav><b></b><button id="rec" aria-pressed="false" title="Keeps what is done here as one file that plays by itself. It stays in this room.">Record</button></nav><main><p id="say"></p></main><footer role="status"></footer><script>
const key=location.hash.slice(1),nav=document.querySelector('nav'),main=document.querySelector('main'),foot=document.querySelector('footer'),say=document.getElementById('say'),rec=document.getElementById('rec'),open=new Map();let now,who='',film,seen;
const ask=async(at,body)=>{const r=await fetch(at,{method:body?'POST':'GET',headers:{'X-Room':key,'Content-Type':'application/json'},body:body&&JSON.stringify(body)});if(!r.ok)throw new Error(await r.text());return r.json()};
const show=()=>{for(const [id,it] of open){it.button.setAttribute('aria-pressed',id===now);if(it.frame)it.frame.hidden=id!==now}say.hidden=!!now};
const watch=it=>it.frame&&it.frame.contentWindow.postMessage({type:'raptr:watch',on:!!film},'*');
const load=it=>{it.touched=false;it.last=undefined;it.frame.src=it.page};
const enter=id=>{const it=open.get(id);if(!it)return;if(!it.frame){const f=it.frame=document.createElement('iframe');f.title=it.button.textContent;f.setAttribute('sandbox','allow-scripts allow-forms');f.referrerPolicy='no-referrer';f.onload=()=>watch(it);main.append(f);load(it)}else if(film)it.last=undefined,watch(it);now=id;show()};
// Only what changed since the last picture of this page goes into the film.
const step=(more,html,it)=>{if(!film)return;const s={t:Date.now()-film.at,app:now,...more};if(html!==undefined){const was=it.last;let a=0,b=0;if(was!==undefined){const n=Math.min(was.length,html.length);while(a<n&&was[a]===html[a])a++;while(b<n-a&&was[was.length-1-b]===html[html.length-1-b])b++;s.h=[a,b,html.slice(a,html.length-b)]}else s.h=[html];it.last=html}film.steps.push(s)};
const tell=(words,more)=>step({say:String(words).slice(0,300),...more});window.raptr={say:tell};
async function record(){if(!film){film={at:Date.now(),steps:[]};for(const it of open.values()){it.last=undefined;watch(it)}rec.textContent='Stop and keep';rec.setAttribute('aria-pressed',true);foot.textContent='';return}
const it=film,names=Object.fromEntries([...open].map(([id,o])=>[id,o.button.textContent]));film=undefined;for(const o of open.values())watch(o);rec.textContent='Record';rec.setAttribute('aria-pressed',false);
try{const kept=await ask('/film',{steps:it.steps,names,title:window.raptr.title});foot.textContent='Kept as '+kept.file+' ';const a=document.createElement('a');a.href=kept.page;a.target='_blank';a.rel='noopener';a.textContent='Watch it';foot.append(a)}catch(e){foot.textContent=e.message}}
rec.onclick=record;
const short=(t,n)=>{t=String(t).replace(/\s+/g,' ').trim();return t.length>n?t.slice(0,n-1)+'…':t};
const wants=d=>{try{const i=JSON.parse(d.input);return short(typeof i.ask==='string'&&i.ask?i.ask:Object.entries(i).map(([k,v])=>k+': '+(typeof v==='string'?v:JSON.stringify(v))).join(', '),160)}catch{return short(d.input,160)}};
// What its AI does meanwhile: named here, and shown when nobody has begun something in that page.
function news(did){const fresh=seen===undefined?[]:did.filter(d=>d.utc>seen);if(did.length)seen=did[did.length-1].utc;else seen=seen||'';for(const d of fresh){const it=open.get(d.app);if(!it)continue;const words=who+' in '+it.button.textContent+': '+wants(d);foot.textContent=words+' → '+short(d.result,160);
if(it.frame&&!it.touched)load(it);if(film||!now||!open.get(now).touched)enter(d.app);tell(words,{by:who,got:short(d.result,300)})}}
async function look(){let all;try{all=await ask('/apps')}catch(e){say.textContent=open.size?'This screen was closed. Open it anew.':'This address is not complete. Open the one that was shown to you.';now=undefined;return show()}
document.title=nav.firstChild.textContent=all.name;who=all.who;const there=new Map(all.apps.map(a=>[a.id,a]));
for(const [id,it] of open)if(!there.has(id)){it.button.remove();it.frame?.remove();open.delete(id);if(now===id)now=undefined}
for(const a of all.apps)if(!open.has(a.id)){const b=document.createElement('button');b.textContent=a.name;b.title=a.summary;b.onclick=()=>enter(a.id);rec.before(b);open.set(a.id,{button:b,page:a.page})}
rec.hidden=!all.apps.length;if(!now){say.replaceChildren(all.apps.length?'Choose an application above. Copy more of them into this folder, and they appear here: ':'There is no application in this room yet. Copy one into this folder, and it appears here: ');const c=document.createElement('code');c.textContent=all.folder;say.append(c);
for(const [n,why] of Object.entries(all.left)){const d=document.createElement('div');d.textContent=n+' is not used: '+why;say.append(d)}}news(all.did);show();setTimeout(look,2000)}
addEventListener('message',async e=>{const [id,it]=[...open].find(([,it])=>it.frame&&it.frame.contentWindow===e.source)||[],d=e.data;if(!it||!d||typeof d!=='object')return;const back=m=>e.source.postMessage(m,'*');
if(d.type==='rapp:get_cartridge')back({type:'rapp:cartridge',schema:'rapp-cartridge/1.0',rapp_id:id,rapp:{id},context:{tether:{active:true},user:null,env:'room',workspace:{available:false}}});
else if(d.type==='rapp:invoke'){try{back({type:'rapp:invoke:result',id:d.id,ok:true,...await ask('/invoke',{app:id,args:d.args})})}catch(x){back({type:'rapp:invoke:result',id:d.id,ok:false,error:String(x.message||x)})}}
else if(d.type==='rapp:close'){it.frame.remove();it.frame=undefined;if(now===id)now=undefined;show()}
else if(d.type==='raptr:touched')it.touched=true;
else if(d.type==='raptr:seen'&&film&&id===now&&typeof d.html==='string'&&d.html.length<4e6)step({w:+d.w||800,z:+d.z||600,...(d.x>=0?{x:+d.x,y:+d.y,on:String(d.on||'').slice(0,80)}:{})},d.html,it)});
look()</script>`;

/** Goes along in each application's page. It is still until the screen records, and then shows how the page looks after each change. */
export const WATCHES = String.raw`<script>(()=>{let on=false,due=0,last='';const up=parent,send=m=>up.postMessage(m,'*');if(up===window)return;
const look=()=>{const from=document.documentElement,all=from.cloneNode(true),was=from.querySelectorAll('*'),now=all.querySelectorAll('*');
was.forEach((a,i)=>{const b=now[i];if(a.scrollTop||a.scrollLeft)b.setAttribute('data-raptr-at',a.scrollTop+' '+a.scrollLeft);if(a===document.activeElement&&a!==document.body)b.setAttribute('data-raptr-in','');
if(a instanceof HTMLInputElement){if(a.type==='password')b.setAttribute('value','•'.repeat(a.value.length));else if(a.type!=='file')b.setAttribute('value',a.value);if(a.checked)b.setAttribute('checked','');else b.removeAttribute('checked')}
else if(a instanceof HTMLTextAreaElement)b.textContent=a.value;else if(a instanceof HTMLOptionElement){if(a.selected)b.setAttribute('selected','');else b.removeAttribute('selected')}
else if(a instanceof HTMLCanvasElement)try{const p=document.createElement('img'),s=getComputedStyle(a);for(const t of a.attributes)if(t.name!=='width'&&t.name!=='height')p.setAttribute(t.name,t.value);p.style.width=s.width;p.style.height=s.height;p.src=a.toDataURL();b.replaceWith(p)}catch{}});
for(const e of all.querySelectorAll('script,noscript,template,iframe,object,embed,link,base,meta'))e.remove();return all.outerHTML};
const say=more=>{if(!on||!document.documentElement)return;const html=look();if(html===last&&!more)return;last=html;send({type:'raptr:seen',html,w:innerWidth,z:innerHeight,...more})};
const soon=()=>{if(on&&!due)due=setTimeout(()=>{due=0;say()},90)};
addEventListener('message',e=>{if(e.source!==up||e.data?.type!=='raptr:watch')return;e.stopImmediatePropagation();on=!!e.data.on;last='';if(on)say()},true);
addEventListener('pointerdown',e=>{send({type:'raptr:touched'});if(!on)return;const t=e.target.closest?.('button,a,input,textarea,select,label,td,th,[role],[aria-label]')||e.target;say({x:e.clientX,y:e.clientY,on:(t.getAttribute?.('aria-label')||t.placeholder||t.innerText||'').trim().slice(0,80)})},true);
addEventListener('keydown',()=>send({type:'raptr:touched'}),true);for(const k of ['input','change','focusin','scroll'])addEventListener(k,soon,true);
new MutationObserver(soon).observe(document,{subtree:true,childList:true,attributes:true,characterData:true})})()</script>`;

/** The film: one file that needs nothing. The pages in it are pictures made of HTML; nothing of the applications runs. */
export const FILM = String.raw`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:"><title>What was done in this room</title>
<style>*{box-sizing:border-box}html,body{height:100%}body{margin:0;background:#17201d;color:#f2efe6;font:16px/1.45 system-ui;display:grid;grid-template-rows:1fr auto auto;overflow:hidden}
#stage{position:relative;overflow:hidden;min-height:0}#set{position:absolute;left:0;top:0;transform-origin:0 0;border-radius:10px;overflow:hidden;background:#fff;box-shadow:0 14px 44px #0008;transition:transform .7s cubic-bezier(.3,.1,.2,1)}
iframe{position:absolute;inset:0;width:100%;height:100%;border:0;opacity:0;pointer-events:none}iframe.on{opacity:1}
#dot{position:absolute;left:0;top:0;width:26px;height:26px;margin:-3px 0 0 -4px;transition:transform .5s cubic-bezier(.3,.1,.2,1);filter:drop-shadow(0 2px 3px #0007);opacity:0}#dot.on{opacity:1}#dot i{position:absolute;left:-14px;top:-15px;width:36px;height:36px;border-radius:50%;border:3px solid #d2552f;opacity:0}#dot.hit i{animation:hit .5s ease-out}@keyframes hit{0%{transform:scale(.3);opacity:.95}100%{transform:scale(1.3);opacity:0}}
#words{height:74px;padding:4px 16px;display:grid;align-content:center;justify-items:center;overflow:hidden;text-align:center;opacity:0;transition:opacity .25s}#words>*{max-width:62em}#words.on{opacity:1}#words small{color:#b9c9bf;font-size:.88em}
#card{position:absolute;inset:0;display:grid;place-content:center;gap:6px;text-align:center;background:#17201d;opacity:0;transition:opacity .45s;pointer-events:none;padding:24px}#card.on{opacity:1}#card h1{margin:0;font-size:clamp(26px,4.6vw,50px);line-height:1.12;letter-spacing:-.02em;text-wrap:balance}#card p{margin:0;color:#b9c9bf;white-space:pre-line}
#bar{display:flex;gap:12px;align-items:center;padding:10px 14px;background:#101714}button{font:inherit;color:inherit;background:none;border:1px solid #4b5b54;border-radius:8px;min-width:76px;padding:5px 10px;cursor:pointer}button:focus-visible,input:focus-visible{outline:2px solid #e9a37f;outline-offset:2px}#line{position:relative;flex:1}#line input{width:100%;accent-color:#d2552f;margin:0;display:block}#marks span{position:absolute;top:-3px;width:2px;height:8px;background:#b9c9bf}#at{min-width:9ch;text-align:right;color:#b9c9bf;font-variant-numeric:tabular-nums}
@media(prefers-reduced-motion:reduce){#set,#dot{transition:none}}@media(max-width:560px){#at{display:none}}</style>
<div id="stage"><div id="set"><div id="dot"><i></i><svg viewBox="0 0 26 26" width="26" height="26"><path d="M4 2l17 10-8 1.6L9 21z" fill="#fff" stroke="#17201d" stroke-width="1.6" stroke-linejoin="round"/></svg></div></div><div id="card"><h1></h1><p></p></div></div><div id="words" aria-live="polite"></div>
<div id="bar"><button id="play">Pause</button><div id="line"><div id="marks"></div><input type="range" min="0" value="0" aria-label="Where in the film"></div><button id="fast" title="How fast">1×</button><span id="at"></span></div>
<script type="text/plain" id="data">@FILM@</script><script>(async()=>{const g=id=>document.getElementById(id),bytes=Uint8Array.from(atob(g('data').textContent),c=>c.charCodeAt(0));
const it=JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text()),stage=g('stage'),set=g('set'),dot=g('dot'),words=g('words'),card=g('card'),range=document.querySelector('input'),calm=matchMedia('(prefers-reduced-motion:reduce)').matches;
const name=a=>it.names[a]||a||'',place=it.room?it.who+' in the room '+it.room:it.who;document.title=it.title||place;
// Cut: waiting goes, a press and a sentence get their time.
const cut=[{card:[it.title||'What was done in this room',place+'\n'+it.day],d:2600}],last={},frames={};let app,size=[1000,620],done=[];
for(const [i,s] of it.steps.entries()){const next=it.steps[i+1],gap=next?next.t-s.t:900;if(s.h){const p=last[s.app]||'';last[s.app]=s.h.length===1?s.h[0]:p.slice(0,s.h[0])+s.h[2]+p.slice(p.length-s.h[1])}if(s.w)size=[s.w,s.z];
const one={app:s.app,html:last[s.app],size,mark:s.app!==app&&s.app};app=s.app;if(s.say){one.say=[s.say,s.got];one.d=Math.min(5200,1500+45*(s.say.length+(s.got||'').length));if(s.by)done.push(s.say.replace(it.who,'').replace(/^.*? in (?=[^:]*:)/,''))}else if(s.x!==undefined){one.x=s.x;one.y=s.y;one.d=Math.max(650,Math.min(1100,gap))}else one.d=Math.max(60,Math.min(450,gap));cut.push(one)}
const marks=cut.filter(c=>c.mark).length;cut.push({card:['Done',[...new Set(cut.filter(c=>c.app).map(c=>name(c.app)))].join(' · ')+'\nIt lies in the folder of this room, as files.'],d:3200});let total=0;for(const c of cut){c.at=total;total+=c.d}range.max=total;
for(const c of cut)if(c.mark&&marks>1){const m=document.createElement('span');m.style.left=100*c.at/total+'%';m.title=name(c.mark);g('marks').append(m)}
const frame=a=>{if(frames[a])return frames[a];const f=document.createElement('iframe');f.setAttribute('sandbox','allow-same-origin');f.title=name(a);f.tabIndex=-1;set.prepend(f);const d=f.contentDocument;d.open();d.write('<!doctype html><html></html>');d.close();return frames[a]={f,d}};
const paint=c=>{const {d}=frame(c.app),was=frames[c.app];for(const [a,o] of Object.entries(frames))o.f.classList.toggle('on',a===c.app);if(c.html===undefined||was.html===c.html)return;was.html=c.html;const page=new DOMParser().parseFromString(c.html,'text/html'),root=d.documentElement;
for(const a of [...root.attributes])root.removeAttribute(a.name);for(const a of page.documentElement.attributes)root.setAttribute(a.name,a.value);
if(!was.head||was.head!==page.head.innerHTML){was.head=page.head.innerHTML;d.head.innerHTML=was.head;const s=d.createElement('style');s.textContent='*{animation:none!important;transition:none!important;caret-color:transparent}[data-raptr-in]{outline:2px solid #d2552f;outline-offset:1px}';d.head.append(s)}
d.body.replaceWith(d.adoptNode(page.body));for(const e of d.querySelectorAll('[data-raptr-at]')){const [y,x]=e.getAttribute('data-raptr-at').split(' ');e.scrollTop=y;e.scrollLeft=x}};
let n=-1,near;const fit=()=>{const c=cut[Math.max(n,0)],[w,h]=c.size||size,W=stage.clientWidth,H=stage.clientHeight,k=Math.min((W-28)/w,(H-28)/h);let z=1,x=(W-w*k)/2,y=(H-h*k)/2;if(near&&!calm){z=1.12;const lim=(v,a,b)=>Math.max(Math.min(v,b),a);x=lim(W/2-near[0]*k*z,W-14-w*k*z,14);y=lim(H/2-near[1]*k*z,H-14-h*k*z,14);if(w*k*z<W-28)x=(W-w*k*z)/2;if(h*k*z<H-28)y=(H-h*k*z)/2}
set.style.width=w+'px';set.style.height=h+'px';set.style.transform='translate('+x+'px,'+y+'px) scale('+k*z+')'};
const go=i=>{if(i===n)return;const jump=i!==n+1;n=i;const c=cut[i];card.classList.toggle('on',!!c.card);if(c.card){card.children[0].textContent=c.card[0];card.children[1].textContent=c.card[1];words.classList.remove('on');near=undefined}else{paint(c);
if(c.x!==undefined){dot.classList.add('on');dot.style.transform='translate('+c.x+'px,'+c.y+'px)';near=[c.x,c.y];dot.classList.remove('hit');void dot.offsetWidth;if(!jump)setTimeout(()=>dot.classList.add('hit'),calm?0:420/speed)}else if(c.mark||jump){near=undefined;dot.classList.remove('on')}
if(c.say){near=undefined;dot.classList.remove('on');const line=document.createElement('span');line.textContent=c.say[0];words.replaceChildren(line);if(c.say[1]){const s=document.createElement('small');s.textContent=c.say[1];words.append(s)}words.classList.add('on')}else if(!cut.slice(Math.max(0,i-6),i).some(o=>o.say)||c.mark)words.classList.remove('on')}fit()};
const clock=ms=>Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0');let speed=1,t=0,runs=true,was;
const at=()=>{let i=cut.findIndex(c=>c.at+c.d>t);if(i<0)i=cut.length-1;go(i);range.value=t;g('at').textContent=clock(t)+' / '+clock(total)};
const tick=now=>{if(runs&&was!==undefined){t=Math.min(total,t+Math.min(250,now-was)*speed);at();if(t>=total){runs=false;g('play').textContent='Again'}}was=now;requestAnimationFrame(tick)};
const play=()=>{if(t>=total)t=0;runs=!runs;g('play').textContent=runs?'Pause':'Play'};g('play').onclick=play;g('fast').onclick=()=>{speed=speed===4?1:speed*2;g('fast').textContent=speed+'×'};range.oninput=()=>{t=+range.value;if(!runs)g('play').textContent='Play';at()};
addEventListener('keydown',e=>{if(e.key===' '&&e.target.tagName!=='BUTTON'){e.preventDefault();play()}});addEventListener('resize',fit);window.film={total,seek:ms=>{runs=false;g('play').textContent='Play';t=ms;at()}};at();requestAnimationFrame(tick)})()</script></html>`;
