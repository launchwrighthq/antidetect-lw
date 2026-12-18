// The desktop entry. It hands off to the library so the same window logic can be
// reused by a mobile target later (D10).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    antidetect_lw_shell::run();
}
