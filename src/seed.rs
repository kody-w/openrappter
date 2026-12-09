//! The controllers that come with every OpenRappter, carried inside the app and laid down on first start.
//! Made from controllers/ by listing its files; a folder already there is never touched.
//! The five built-ins keep one promise each: find, tidy, record, switch, teach. Older names stay as aliases.
pub const KALEIDOSCOPE: &[(&str, &[u8])] = &[
    ("1/index.html", include_bytes!("../controllers/kaleidoscope/1/index.html")),
    ("1/judge.json", include_bytes!("../controllers/kaleidoscope/1/judge.json")),
    ("1/meta.json", include_bytes!("../controllers/kaleidoscope/1/meta.json")),
    ("1/shot.jpg", include_bytes!("../controllers/kaleidoscope/1/shot.jpg")),
    ("10/index.html", include_bytes!("../controllers/kaleidoscope/10/index.html")),
    ("10/judge.json", include_bytes!("../controllers/kaleidoscope/10/judge.json")),
    ("10/meta.json", include_bytes!("../controllers/kaleidoscope/10/meta.json")),
    ("10/shot.jpg", include_bytes!("../controllers/kaleidoscope/10/shot.jpg")),
    ("11/index.html", include_bytes!("../controllers/kaleidoscope/11/index.html")),
    ("11/judge.json", include_bytes!("../controllers/kaleidoscope/11/judge.json")),
    ("11/meta.json", include_bytes!("../controllers/kaleidoscope/11/meta.json")),
    ("11/shot.jpg", include_bytes!("../controllers/kaleidoscope/11/shot.jpg")),
    ("12/index.html", include_bytes!("../controllers/kaleidoscope/12/index.html")),
    ("12/judge.json", include_bytes!("../controllers/kaleidoscope/12/judge.json")),
    ("12/meta.json", include_bytes!("../controllers/kaleidoscope/12/meta.json")),
    ("12/shot.jpg", include_bytes!("../controllers/kaleidoscope/12/shot.jpg")),
    ("16/index.html", include_bytes!("../controllers/kaleidoscope/16/index.html")),
    ("16/judge.json", include_bytes!("../controllers/kaleidoscope/16/judge.json")),
    ("16/meta.json", include_bytes!("../controllers/kaleidoscope/16/meta.json")),
    ("16/shot.jpg", include_bytes!("../controllers/kaleidoscope/16/shot.jpg")),
    ("4/index.html", include_bytes!("../controllers/kaleidoscope/4/index.html")),
    ("4/judge.json", include_bytes!("../controllers/kaleidoscope/4/judge.json")),
    ("4/meta.json", include_bytes!("../controllers/kaleidoscope/4/meta.json")),
    ("4/shot.jpg", include_bytes!("../controllers/kaleidoscope/4/shot.jpg")),
    ("9/index.html", include_bytes!("../controllers/kaleidoscope/9/index.html")),
    ("9/judge.json", include_bytes!("../controllers/kaleidoscope/9/judge.json")),
    ("9/meta.json", include_bytes!("../controllers/kaleidoscope/9/meta.json")),
    ("9/shot.jpg", include_bytes!("../controllers/kaleidoscope/9/shot.jpg")),
    ("chain.jsonl", include_bytes!("../controllers/kaleidoscope/chain.jsonl")),
    ("controller.json", include_bytes!("../controllers/kaleidoscope/controller.json")),
    ("index.html", include_bytes!("../controllers/kaleidoscope/index.html")),
    ("kaleidoscope_agent.py", include_bytes!("../controllers/kaleidoscope/kaleidoscope_agent.py")),
    ("proof/self-check.json", include_bytes!("../controllers/kaleidoscope/proof/self-check.json")),
    ("tests.json", include_bytes!("../controllers/kaleidoscope/tests.json")),
];
pub const FIND: &[(&str, &[u8])] = &[
    ("chain.jsonl", include_bytes!("../controllers/find/chain.jsonl")),
    ("controller.json", include_bytes!("../controllers/find/controller.json")),
    ("find_agent.py", include_bytes!("../controllers/find/find_agent.py")),
    ("index.html", include_bytes!("../controllers/find/index.html")),
    ("proof/self-check.json", include_bytes!("../controllers/find/proof/self-check.json")),
    ("test_find.py", include_bytes!("../controllers/find/test_find.py")),
    ("tests.json", include_bytes!("../controllers/find/tests.json")),
];
pub const TIDY: &[(&str, &[u8])] = &[
    ("chain.jsonl", include_bytes!("../controllers/tidy/chain.jsonl")),
    ("controller.json", include_bytes!("../controllers/tidy/controller.json")),
    ("index.html", include_bytes!("../controllers/tidy/index.html")),
    ("lungs.py", include_bytes!("../controllers/tidy/lungs.py")),
    ("memory_watch.py", include_bytes!("../controllers/tidy/memory_watch.py")),
    ("proof/self-check.json", include_bytes!("../controllers/tidy/proof/self-check.json")),
    ("test_lungs.py", include_bytes!("../controllers/tidy/test_lungs.py")),
    ("test_memory_watch.py", include_bytes!("../controllers/tidy/test_memory_watch.py")),
    ("test_usage_left.py", include_bytes!("../controllers/tidy/test_usage_left.py")),
    ("tests.json", include_bytes!("../controllers/tidy/tests.json")),
    ("tidy_agent.py", include_bytes!("../controllers/tidy/tidy_agent.py")),
    ("usage_left.py", include_bytes!("../controllers/tidy/usage_left.py")),
];
pub const RECORD: &[(&str, &[u8])] = &[
    ("chain.jsonl", include_bytes!("../controllers/record/chain.jsonl")),
    ("controller.json", include_bytes!("../controllers/record/controller.json")),
    ("index.html", include_bytes!("../controllers/record/index.html")),
    ("proof/self-check.json", include_bytes!("../controllers/record/proof/self-check.json")),
    ("record_agent.py", include_bytes!("../controllers/record/record_agent.py")),
    ("test_record.py", include_bytes!("../controllers/record/test_record.py")),
    ("tests.json", include_bytes!("../controllers/record/tests.json")),
];
pub const SWITCH: &[(&str, &[u8])] = &[
    ("chain.jsonl", include_bytes!("../controllers/switch/chain.jsonl")),
    ("controller.json", include_bytes!("../controllers/switch/controller.json")),
    ("index.html", include_bytes!("../controllers/switch/index.html")),
    ("on_device.py", include_bytes!("../controllers/switch/on_device.py")),
    ("proof/self-check.json", include_bytes!("../controllers/switch/proof/self-check.json")),
    ("switch_agent.py", include_bytes!("../controllers/switch/switch_agent.py")),
    ("test_on_device.py", include_bytes!("../controllers/switch/test_on_device.py")),
    ("test_switch.py", include_bytes!("../controllers/switch/test_switch.py")),
    ("tests.json", include_bytes!("../controllers/switch/tests.json")),
];
pub const TEACH: &[(&str, &[u8])] = &[
    ("ERGONOMICS.md", include_bytes!("../controllers/teach/ERGONOMICS.md")),
    ("chain.jsonl", include_bytes!("../controllers/teach/chain.jsonl")),
    ("controller.json", include_bytes!("../controllers/teach/controller.json")),
    ("ergonomics.py", include_bytes!("../controllers/teach/ergonomics.py")),
    ("index.html", include_bytes!("../controllers/teach/index.html")),
    ("proof/self-check.json", include_bytes!("../controllers/teach/proof/self-check.json")),
    ("teach_agent.py", include_bytes!("../controllers/teach/teach_agent.py")),
    ("teach_me.py", include_bytes!("../controllers/teach/teach_me.py")),
    ("test_ergonomics.py", include_bytes!("../controllers/teach/test_ergonomics.py")),
    ("test_teach.py", include_bytes!("../controllers/teach/test_teach.py")),
    ("test_teach_me.py", include_bytes!("../controllers/teach/test_teach_me.py")),
    ("tests.json", include_bytes!("../controllers/teach/tests.json")),
];
/// The five built-ins: name, the line people read, the files.
pub const BUILT_INS: &[(&str, &str, &[(&str, &[u8])])] = &[
    ("find", "Finds the assistants, tools and accounts on this computer and makes each one a controller.", FIND),
    ("tidy", "Keeps this computer healthy. It fixes things only with your yes.", TIDY),
    ("record", "Keeps every run, lesson and version, so you can replay any of them.", RECORD),
    ("switch", "Picks who answers you. It falls back to a helper on this computer when free help runs out.", SWITCH),
    ("teach", "Learns a new job from one chat and fits your controllers to how you work.", TEACH),
];
/// Older names kept working: each points at the built-in that now keeps its promise.
pub const ALIASES: &[(&str, &str)] = &[
    ("lungs", "tidy"), ("memory-watch", "tidy"), ("usage-left", "tidy"),
    ("set-one-up", "switch"), ("teach-me", "teach"), ("ergonomics", "teach"),
];
