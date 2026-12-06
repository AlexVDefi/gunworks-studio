#[tauri::command]
pub fn update_mode() -> &'static str {
    let Ok(exe) = std::env::current_exe() else { return "manual" };
    let installed = if cfg!(windows) {
        exe.with_file_name("uninstall.exe").exists()
    } else if cfg!(target_os = "linux") {
        std::env::var_os("APPIMAGE").is_some() || exe.starts_with("/usr")
    } else {
        true
    };
    if installed { "install" } else { "manual" }
}
