mod fsbridge;
mod link;
mod roots;
mod update;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    std::env::remove_var("ELECTRON_RUN_AS_NODE");
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(roots::Roots::default())
        .invoke_handler(tauri::generate_handler![
            fsbridge::grant_root,
            fsbridge::pz_read_dir,
            fsbridge::pz_read_text,
            fsbridge::pz_read_bytes,
            fsbridge::pz_read_range,
            fsbridge::pz_stat,
            fsbridge::pz_mkdirp,
            fsbridge::pz_remove,
            fsbridge::pz_walk_dir,
            fsbridge::pz_write_file,
            link::link_dir,
            link::survivor_app,
            update::update_mode,
        ])
        .run(tauri::generate_context!())
        .expect("error while running PZ Gunworks Studio");
}
