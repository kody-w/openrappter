"""Real logs stay local without inference. Synthetic prompts exercise Apple or a fake CLI."""
import argparse
import json
import os
import re
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import time


APP = "/Applications/OpenRappter.app/Contents/MacOS/openrappter"
JS = r"""
(async function(){
  const find = (selector, text) => Array.from(document.querySelectorAll(selector))
    .find(b=>!b.disabled && b.textContent.includes(text));
  const until = async (test,label) => {
    await report("CHECKPOINT "+label);
    for(let n=0;n<80;n++) {
      const result=test(); if(result)return result;
      await new Promise(r=>setTimeout(r,250));
    }
    throw Error(label);
  };
  const click = async (selector,text,label) => (await until(()=>find(selector,text),label)).click();
  const report = text => window.__TAURI_INTERNALS__.invoke("chat_request",{raw:JSON.stringify({t:"notify",text})});
  try {
    await click("#who","","open switcher");
    if(REOPEN){
      await click("#helpers button",PROVIDER,"reopen saved chat");
      await until(()=>document.querySelector("#thread").textContent.includes(EXPECTED),"restored content");
    }else{
      if(!LOCAL) {
        await click("#recover button","Import Wingman","Wingman consent");
        await until(()=>find("#helpers button","Atlas · Brainstem") && find("#helpers button","Scout · Grok"),"provider bindings");
      }
      await until(()=>document.querySelector('#recover button[title="'+SESSION+'"]'),"exact session").then(b=>b.click());
      await until(()=>document.querySelector("#recover pre")?.textContent.includes(MARKER),"unfinished task in preview");
      await click("#recover button","All ","local consent");
      await until(()=>document.querySelector(".handoff"),"saved preview");
      if(DEVICE){
        await click("#thread button","Continue on this Mac","on-device consent");
        await until(()=>!document.querySelector(".handoff") &&
          document.querySelector("#thread").textContent.includes(PROVIDER),"on-device result");
      }else if(!LOCAL){
        await click("#thread button","Connect Copilot CLI","connect");
        await click("#thread button","Send preview to Copilot CLI","send consent");
        await until(()=>document.querySelector("#thread").textContent.includes(EXPECTED),"Relay result");
      }
    }
    await click("#exportChat","Export","export");
    await until(()=>document.getElementById("toast").textContent.includes("Saved brainstem.json"),"export done");
    await report("RECOVERY_PASS");
  } catch(e) { await report("RECOVERY_FAIL "+e.message); }
})()
"""


def run(env, binary, home, variables):
    js = "const " + ",".join(f"{k}={json.dumps(v)}" for k, v in variables.items()) + ";" + JS
    log = home / "proof.log"
    with log.open("w") as output, subprocess.Popen(
        [binary], env={**env, "OPENRAPPTER_CHAT_DO": js},
        stdout=output, stderr=subprocess.STDOUT
    ) as app:
        try:
            for _ in range(240):
                time.sleep(.25)
                text = log.read_text(errors="replace")
                if "RECOVERY_PASS" in text:
                    return
                if "RECOVERY_FAIL" in text:
                    raise RuntimeError(text.split("RECOVERY_FAIL")[-1][:100])
                if app.poll() is not None:
                    raise RuntimeError("app exited")
            raise RuntimeError("Tauri proof timed out: "+str([s[:110] for s in text.splitlines() if "CHECKPOINT" in s]))
        finally:
            if app.poll() is None:
                app.terminate()
                app.wait(timeout=8)


def check(args, home):
    root = home / ".openrappter"
    (root / "onboarding").mkdir(parents=True)
    (root / "opened").write_text("opened\n")
    (root / "onboarding/welcomed").write_text("1")
    config = home / ".claude"
    project = config / "projects/local"
    project.mkdir(parents=True)
    session = args.session or "fixture-interruption"
    if args.session:
        sources = list((Path.home()/".claude/projects").glob("*/*.jsonl"))
        source, = [p for p in sources if p.stem == session]
        (project/source.name).symlink_to(source)
        marker, expected, provider = args.marker, args.marker, "Local copy"
    else:
        store = home/"Library/Application Support/Wingman/Wingman.store"
        store.parent.mkdir(parents=True)
        db = sqlite3.connect(store)
        db.executescript("""
            CREATE TABLE ZBOT(Z_PK,ZUUID,ZNAME,ZBRAINRAW);
            CREATE TABLE ZMESSAGE(Z_PK,ZAUTHORRAW,ZTEXT,ZCREATEDAT,ZBOT);
            INSERT INTO ZBOT VALUES(1,'a','Atlas','brainstem'),(2,'b','Scout','grok');
            INSERT INTO ZMESSAGE VALUES(1,'me','private Atlas',0,1),(2,'bot','private Scout',1,2);
        """)
        db.close()
        before = store.read_bytes()
        marker, expected, provider = "draft three titles", "Three titles: North, East, West", "Copilot CLI"
        if args.device:
            marker = "Write two separate POSIX shell lines without chaining. First run orchard-check missing.csv. On the next line use test to assert its nonzero exit status is 17."
            expected, provider = "orchard-check", "Apple Intelligence"
        turns = [("user", marker), ("assistant", "starting now"), ("user","<task-notification>private</task-notification>"),
                 ("assistant", "subscription stopped")]
        (project/f"{session}.jsonl").write_text("".join(json.dumps({
            "type": role, "sessionId":session,"cwd":"/Users/example","message":{"content":text},
            "isApiErrorMessage": i == 3
        })+"\n" for i,(role,text) in enumerate(turns)))
        cli = home/"copilot"
        cli.write_text("#!/bin/sh\ninput=$(cat)\ncase \"$input\" in *private*|*subscription*) exit 1;; "
                       "*'draft three titles'*) echo 'Three titles: North, East, West';; *) exit 1;; esac\n")
        cli.chmod(0o700)
    env = dict(HOME=str(home),PATH=f"{home}:/usr/bin:/bin",CLAUDE_CONFIG_DIR=str(config),
               OPENRAPPTER_NO_UI="1",OPENRAPPTER_MIND="http://127.0.0.1:9")
    for again in (False, True):
        run(env,args.binary,home,dict(REOPEN=again,LOCAL=bool(args.session),DEVICE=args.device,SESSION=session,
                                      MARKER=marker,EXPECTED=expected,PROVIDER=provider))
        path, = (root/"exports").glob("*/brainstem.json")
        content = path.read_bytes()
        turns = json.loads(content)["turns"]
        assert any(expected in t["content"] for t in turns)
        if args.device:
            reply = turns[-1]
            assert reply["role"] == "assistant" and reply.get("relay") == provider
            assert expected in reply["content"] and "17" in reply["content"] and "private" not in reply["content"]
            assert re.search(r'(?m)^orchard-check missing\.csv\s*[;\n]\s*test "?\$\?"? -eq 17$', reply["content"]), reply["content"][:300]
            if not again:
                print("Synthetic task, real on-device reply:",reply["content"][:300])
        if again:
            assert original == content
        else:
            original = content
            path.unlink()
    if args.session or args.device:
        assert not (root/"settings.json").exists() or "relay" not in json.loads((root/"settings.json").read_text())
    if not args.session:
        assert store.read_bytes() == before
        bots = [json.loads(p.read_text()) for p in (root/"chats/helpers").glob("*.json")]
        assert len(bots) == 3
        for name, provider in [("Atlas","Brainstem"), ("Scout","Grok")]:
            bot, = [b for b in bots if b["title"] == name]
            assert bot["provider"] == provider and [t["content"] for t in bot["turns"]] == ["private "+name]
        print("Wingman fixture: both providers and histories isolated; source unchanged")
    print("Local source" if args.session else "Fixture Relay", "cold reopen and re-export:", len(turns), "turns,",len(content),"bytes")
    subprocess.run(["node",str(Path(__file__).with_name("proof-grail.cjs")),str(path),str(len(turns))],check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary",default=APP)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--session")
    source.add_argument("--device",action="store_true")
    parser.add_argument("--marker",default="diag")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="orp-recovery-") as directory:
        check(args,Path(directory))
