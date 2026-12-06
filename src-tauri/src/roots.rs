use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use tauri::State;

#[derive(Debug, thiserror::Error)]
pub enum FsError {
    #[error("No access to {0}. Choose its folder again.")]
    Denied(String),
    #[error("{0}")]
    Io(String),
}

impl serde::Serialize for FsError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

pub type FsResult<T> = Result<T, FsError>;

#[derive(Default)]
pub struct Roots(pub Mutex<Vec<PathBuf>>);

fn strip_verbatim(p: &Path) -> PathBuf {
    let s = p.to_string_lossy();
    match s.strip_prefix(r"\\?\") {
        Some(rest) => PathBuf::from(rest),
        None => p.to_path_buf(),
    }
}

fn lexical(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn eq_ignore_case(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
}

fn is_within(candidate: &Path, root: &Path) -> bool {
    if eq_ignore_case(candidate, root) {
        return true;
    }
    let c = candidate.to_string_lossy().to_lowercase().replace('\\', "/");
    let r = root.to_string_lossy().to_lowercase().replace('\\', "/");
    let r = r.trim_end_matches('/');
    c.starts_with(&format!("{r}/"))
}

pub fn grant(state: &State<'_, Roots>, path: &str) -> FsResult<String> {
    let raw = PathBuf::from(path);
    let canon = std::fs::canonicalize(&raw)
        .map(|p| strip_verbatim(&p))
        .unwrap_or_else(|_| lexical(&raw));
    let logical = lexical(&raw);

    let mut roots = state.0.lock().unwrap();
    for p in [&canon, &logical] {
        if !roots.iter().any(|r| eq_ignore_case(r, p)) {
            roots.push(p.clone());
        }
    }

    if let Ok(rd) = std::fs::read_dir(&canon) {
        for entry in rd.flatten() {
            let child = entry.path();
            if let Ok(target) = std::fs::canonicalize(&child) {
                let target = strip_verbatim(&target);
                if !is_within(&target, &canon) && !roots.iter().any(|r| eq_ignore_case(r, &target)) {
                    roots.push(target);
                }
            }
        }
    }
    Ok(canon.to_string_lossy().to_string())
}

pub fn guard(state: &State<'_, Roots>, path: &str) -> FsResult<PathBuf> {
    let raw = PathBuf::from(path);
    let logical = lexical(&raw);
    let canon = std::fs::canonicalize(&raw).map(|p| strip_verbatim(&p)).ok();

    let roots = state.0.lock().unwrap();
    let ok = roots.iter().any(|r| {
        is_within(&logical, r) || canon.as_deref().map(|c| is_within(c, r)).unwrap_or(false)
    });
    if ok {
        Ok(logical)
    } else {
        Err(FsError::Denied(path.to_string()))
    }
}
