#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if koma_lib::updater::helper_main() {
        return;
    }
    koma_lib::run();
}
