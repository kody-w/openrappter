//! OpenRappter in Rust. Carried over from the Mac app piece by piece; each piece keeps the same files on disk
//! (`~/.openrappter/...`) and passes the Mac app's own tests, rewritten here.
pub mod needs;
pub mod doors;
pub mod creature;
pub mod line;
pub mod mind;
pub mod words;
pub mod driver;
pub mod device;
pub mod jobs;
pub mod nightly;
pub mod jobs_cli;
pub mod skills;
pub mod version;
pub mod perms;
pub mod find;
pub mod tidy;
pub mod started;
pub mod record;
