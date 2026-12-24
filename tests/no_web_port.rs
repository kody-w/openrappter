//! Rule 3935: the launch build opens nothing for websites on its own. Every place that starts a listener a web page
//! could reach (Summon from RAR) runs only from the person's own menu pick or an explicit command, never at start-up.
#[test]
fn nothing_listens_for_websites_unless_the_person_asks() {
    let face = include_str!("../src/mac_face.rs").replace("\r\n", "\n");
    let calls: Vec<usize> = face.match_indices("summon::serve(").map(|(i, _)| i).collect();
    assert!(!calls.is_empty(), "Summon from RAR is no longer offered");
    for i in calls {
        let before = &face[..i];
        let f = before.rfind("fn ").unwrap();
        let name: String = before[f + 3..].chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
        assert_eq!(name, "summon_from_rar", "summon::serve starts only when the person asks for it by name, not from {name}");
    }
    let main = include_str!("../src/bin/openrappter.rs").replace("\r\n", "\n");
    for (i, _) in main.match_indices("summon::serve(") {
        let line_start = main[..i].rfind('\n').map(|x| x + 1).unwrap_or(0);
        assert!(main[line_start..i].contains("--summon-serve"), "the command line starts it only when asked by name");
    }
}
