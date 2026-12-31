//! One member on its own, for trying two versions together: `hive_one <home> <port>`; then lines on standard input.
use openrappter::hive::*;
use std::{io::BufRead, sync::Arc, time::Duration};
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let h = Hive::load(a[1].as_ref(), Arc::new(|_, j| Ok(format!("new did: {j}")))).unwrap();
    h.listen(a[2].parse().unwrap()).unwrap(); h.check_in(); println!("new listens");
    for l in std::io::stdin().lock().lines().map_while(Result::ok) {
        let (h, w) = (h.clone(), l.split(' ').map(String::from).collect::<Vec<_>>());
        std::thread::spawn(move || println!("{:?}", match w[0].as_str() {
            "join" => h.join(&Address { host: "127.0.0.1".into(), port: w[1].parse().unwrap(), id: None }, Duration::from_secs(30), &|t| println!("{t}"), &|_, _| Ok(())),
            _ => h.send(&w[1], &w[2..].join(" "), Duration::from_secs(40)) }));
    }
}
