use openrappter::tidy::*;

fn served(port: u16, folder: &str, pid: u32) -> Served { Served { port, folder: folder.into(), pid } }

#[test]
fn scratch_folders() {
    assert!(is_scratch("/private/tmp/claude-501/x/scratchpad/turbo/stem"));
    assert!(is_scratch("/var/folders/kr/abc/T/tidyhome/stem"));
    assert!(is_scratch("/Users/k/work/scratchpad/stem"));
    assert!(!is_scratch("/Users/k/.brainstem/src/rapp_brainstem"));
}

#[test]
fn the_first_brainstem_per_folder_stays_and_temporary_ones_are_listed() {
    let list = vec![served(7090, "/home/a", 3), served(7071, "/home/a", 1), served(7074, "/home/a", 1), served(7105, "/home/b", 4), served(7195, "/tmp/x", 5)];
    let c = copies(&list);
    let ports: Vec<u16> = c.iter().map(|(s, _)| s.port).collect();
    assert_eq!(ports, vec![7090, 7195]);   // 7074 is the same program as 7071; 7105 is alone in its folder
    assert!(c[0].1.contains("Another copy"));
    assert!(c[1].1.contains("Temporary folders"));
}

#[test]
fn only_sustained_use_is_a_hog() {
    let s = |pid, cpu, gb: f64| Sample { pid, cpu, rss_kb: (gb * 1024.0 * 1024.0) as u64 };
    let looks = vec![
        vec![s(1, 50.0, 0.1), s(2, 90.0, 0.1), s(3, 1.0, 2.0), s(4, 1.0, 0.1)],
        vec![s(1, 45.0, 0.1), s(2, 5.0, 0.1), s(3, 1.0, 2.5), s(4, 1.0, 0.1)],
        vec![s(1, 40.0, 0.1), s(2, 90.0, 0.1), s(3, 1.0, 2.2), s(4, 1.0, 0.1)],
    ];
    let h = hogs(&looks);
    assert_eq!(h.iter().map(|x| x.0).collect::<Vec<_>>(), vec![1, 3]);   // 2 was a burst, 4 is quiet
    assert_eq!(h[0].1, "It keeps using a lot of the computer's power (about 45%).");
    assert_eq!(h[1].1, "It keeps using a lot of memory (2.5 GB).");
    assert!(hogs(&[]).is_empty());
}

#[test]
fn reads_the_kernels_record_of_a_program() {
    let mut b = 2i32.to_ne_bytes().to_vec();
    b.extend_from_slice(b"/usr/bin/python3\0\0\0\0python3\0brainstem.py\0PORT=7333\0HOME=/tmp/h\0\0junk");
    let (argv, env) = parse_procargs(&b).unwrap();
    assert_eq!(argv, ["python3", "brainstem.py"]);
    assert_eq!(env, [("PORT".to_string(), "7333".to_string()), ("HOME".to_string(), "/tmp/h".to_string())]);
    assert!(parse_procargs(&[1, 0]).is_none());
    let mut short = 3i32.to_ne_bytes().to_vec(); short.extend_from_slice(b"/x\0a\0");
    assert!(parse_procargs(&short).is_none());
}

fn item(cwd: &str) -> Item {
    Item { id: "copy-7333".into(), name: "RAPP Brainstem".into(), what: String::new(), ticked: true, why: "x".into(), pid: 1, port: Some(7333), folder: None,
        restore: Restore { argv: vec!["python3".into()], env: vec![], cwd: cwd.into(), port: Some(7333) } }
}

#[test]
fn only_a_test_home_or_live_may_switch_off() {
    assert!(may_touch(&item("/Users/k/.brainstem"), "/Users/k", false).is_err());
    assert!(may_touch(&item("/Users/k/.brainstem"), "/Users/k", true).is_ok());
    assert!(may_touch(&item("/private/var/folders/x/T/home/stem"), "/var/folders/x/T/home", false).is_ok());
    assert!(may_touch(&item("/private/tmp/other/stem"), "/var/folders/x/T/home", false).is_err());
}

#[test]
fn only_what_can_be_restarted_exactly_is_offered() {
    let dir = std::env::temp_dir().to_string_lossy().into_owned();
    let r = |argv: Vec<&str>, cwd: &str| Restore { argv: argv.into_iter().map(String::from).collect(), env: vec![], cwd: cwd.into(), port: None };
    assert!(restorable(&r(vec!["python3"], &dir), "??"));
    assert!(!restorable(&r(vec!["python3"], &dir), "ttys003"));   // lives in a terminal window
    assert!(!restorable(&r(vec![], &dir), "??"));
    assert!(!restorable(&r(vec!["python3"], "/no/such/folder"), "??"));
}

#[test]
fn card_words() {
    assert_eq!(headline(0), "Nothing to tidy up.");
    assert_eq!(headline(3), "Tidy up: 3 things could be switched off");
    assert_eq!(item_id("copy", Some(7195), 9), "copy-7195");
    assert_eq!(item_id("hog", None, 9), "hog-9");
}

const LAUNCHCTL: &str = "PID\tStatus\tLabel\n-\t0\tcom.apple.SafariHistoryServiceAgent\n7074\t0\tcom.example.brainstem-journal\n7090\t0\tcom.rapp.crispy-twin\n7271\t-9\tcom.example.recorder-main\n";

#[test]
fn what_the_mac_manages_is_never_offered() {
    let managed = openrappter::find::parse_launchctl(LAUNCHCTL);
    assert_eq!(managed.len(), 3);   // "-" means not running
    assert_eq!(managed[&7074], "com.example.brainstem-journal");
    // pids standing in for 7071 (first), 7074/7090/7271 (system services, same folder) and 7195 (a leftover)
    let list = vec![served(7071, "/home/a", 1), served(7074, "/home/a", 7074), served(7090, "/home/a", 7090), served(7271, "/home/a", 7271), served(7195, "/tmp/x", 5)];
    let offered = unmanaged(copies(&list).into_iter().map(|(s, w)| (s.pid, (s, w))).collect(), &managed);
    assert_eq!(offered.iter().map(|(_, (s, _))| s.port).collect::<Vec<_>>(), vec![7195]);
    let hogs_seen = unmanaged(vec![(7090, "busy"), (42, "busy")], &managed);
    assert_eq!(hogs_seen.iter().map(|x| x.0).collect::<Vec<_>>(), vec![42]);
}

#[test]
fn services_get_plain_names_on_the_details_page() {
    assert_eq!(openrappter::find::plain_label("com.example.brainstem-journal"), "brainstem journal");
    assert_eq!(openrappter::find::plain_label("com.example.recorder-main"), "recorder main");
    assert_eq!(openrappter::find::plain_label("solo"), "solo");
}

#[test]
fn each_item_is_named_and_only_leftovers_start_ticked() {
    assert_eq!(what_it_is("copy", "RAPP Brainstem", true), ("A test Brainstem left running from a temporary folder".to_string(), true));
    let (w, t) = what_it_is("copy", "RAPP Brainstem", false);
    assert!(w.starts_with("An extra copy of a Brainstem") && !t);
    assert!(!what_it_is("hog", "Ollama", false).1);
}

#[test]
fn how_long_it_has_been_on() {
    assert_eq!(plain_age("2-03:04:05").as_deref(), Some("2 days"));
    assert_eq!(plain_age("01:30:00").as_deref(), Some("1 hour"));
    assert_eq!(plain_age("12:01").as_deref(), Some("12 minutes"));
    assert_eq!(plain_age("00:20").as_deref(), Some("1 minute"));
    assert!(plain_age("").is_none());
}

#[test]
fn a_copy_that_is_also_busy_says_both_once() {
    let w = also_busy("Temporary folders are for tests, so it was probably left on.", "It keeps using a lot of the computer's power (about 98%).");
    assert_eq!(w, "Temporary folders are for tests, so it was probably left on. It keeps using a lot of the computer's power (about 98%).");
    assert_eq!(also_busy(&w, "It keeps using a lot of the computer's power (about 98%)."), w);
}

#[test]
fn windows_temp_folders_are_scratch() {
    assert!(is_scratch(r"C:\Users\pat\AppData\Local\Temp\tidyhome\stem"));
    assert!(is_scratch(r"C:\Windows\Temp\x"));
    assert!(!is_scratch(r"C:\Users\pat\.brainstem\src"));
}

#[test]
fn windows_restore_uses_the_full_program_path_and_the_served_folder() {
    let p = openrappter::started::Proc { pid: 40, ppid: 4, name: "python.exe".into(), exe: Some(r"C:\Python311\python.exe".into()),
        cmdline: Some(r#"python -m http.server 7377 --bind 127.0.0.1"#.into()) };
    let r = windows_restore(&p, Some(7377), r"C:\T\home\stem").unwrap();
    assert_eq!(r.argv, [r"C:\Python311\python.exe", "-m", "http.server", "7377", "--bind", "127.0.0.1"]);
    assert_eq!(r.cwd, r"C:\T\home\stem");
    assert!(r.env.is_empty());
    assert!(windows_restore(&openrappter::started::Proc { cmdline: None, ..p }, None, "x").is_none());
}

#[test]
fn a_switch_off_that_partly_failed_says_so() {
    use openrappter::tidy::switched_words;
    assert_eq!(switched_words(0, 2), "Nothing could be switched off.");
    assert_eq!(switched_words(1, 1), "Switched off 1 thing. Undo turns it back on.");
    assert_eq!(switched_words(3, 3), "Switched off 3 things. Undo turns them back on.");
    assert_eq!(switched_words(1, 3), "Switched off 1 thing. Undo turns it back on. 2 could not be switched off and are still on.");
    assert_eq!(switched_words(2, 3), "Switched off 2 things. Undo turns them back on. 1 could not be switched off and is still on.");
}

#[test]
fn a_call_helper_is_listed_only_when_busy_and_no_microphone_is_in_use() {
    use openrappter::tidy::idle_helper;
    let w = idle_helper("Krisp", "cancelling call noise", &[90.0, 95.0, 96.0], Some(false)).unwrap();
    assert!(w.starts_with("Krisp is cancelling call noise with no call on, keeping about 0.9 of the computer"), "{w}");
    assert!(idle_helper("Krisp", "x", &[90.0, 95.0, 96.0], Some(true)).is_none(), "on a call: never listed");
    assert!(idle_helper("Krisp", "x", &[90.0, 95.0, 96.0], None).is_none(), "cannot tell: never listed");
    assert!(idle_helper("Krisp", "x", &[90.0, 3.0, 96.0], Some(false)).is_none(), "a short burst does not count");
}
