use crate::roots::{FsError, FsResult, Roots};
use std::path::PathBuf;
use tauri::State;

fn link_root() -> Option<PathBuf> {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))?;
    Some(base.join("rcpz-link"))
}

#[tauri::command]
pub fn link_dir(state: State<'_, Roots>) -> FsResult<String> {
    let dir = link_root().ok_or_else(|| FsError::Io("No application data folder to share with Survivor Studio.".into()))?;
    std::fs::create_dir_all(&dir).map_err(|e| FsError::Io(e.to_string()))?;
    crate::roots::grant(&state, &dir.to_string_lossy())
}

#[tauri::command]
pub fn survivor_app() -> Option<String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let out = std::process::Command::new("reg")
            .args(["query", r"HKCU\Software\Classes\pz-survivor-studio\shell\open\command", "/ve"])
            .creation_flags(0x0800_0000)
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let text = String::from_utf8_lossy(&out.stdout);
        let line = text.lines().find(|l| l.contains("REG_SZ"))?;
        let cmd = line.split("REG_SZ").nth(1).map(|s| s.trim().to_string()).filter(|s| !s.is_empty())?;
        let exe = match cmd.strip_prefix('"') {
            Some(rest) => rest.split('"').next().unwrap_or(""),
            None => cmd.split_whitespace().next().unwrap_or(""),
        };
        if exe.is_empty() || !std::path::Path::new(exe).exists() {
            return None;
        }
        return Some(cmd);
    }
    #[cfg(not(windows))]
    {
        None
    }
}
