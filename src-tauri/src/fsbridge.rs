use crate::roots::{guard, FsError, FsResult, Roots};
use serde::Serialize;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::State;
use walkdir::WalkDir;

fn io<E: std::fmt::Display>(e: E) -> FsError {
    FsError::Io(e.to_string())
}

#[derive(Serialize)]
pub struct DirEntry {
    name: String,
    dir: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeStat {
    size: u64,
    mtime_ms: f64,
    dir: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WalkEntry {
    rel: String,
    dir: bool,
    size: u64,
}

fn mtime_ms(md: &std::fs::Metadata) -> f64 {
    md.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as f64)
        .unwrap_or(0.0)
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[tauri::command]
pub fn grant_root(state: State<'_, Roots>, path: String) -> FsResult<String> {
    crate::roots::grant(&state, &path)
}

#[tauri::command]
pub fn pz_read_dir(state: State<'_, Roots>, path: String) -> FsResult<Vec<DirEntry>> {
    let p = guard(&state, &path)?;
    let rd = match std::fs::read_dir(&p) {
        Ok(rd) => rd,
        Err(_) => return Ok(vec![]),
    };
    let mut out = Vec::new();
    for e in rd.flatten() {
        out.push(DirEntry {
            name: e.file_name().to_string_lossy().to_string(),
            dir: entry_is_dir(&e),
        });
    }
    Ok(out)
}

fn entry_is_dir(e: &std::fs::DirEntry) -> bool {
    match std::fs::metadata(e.path()) {
        Ok(md) => md.is_dir(),
        Err(_) => e.file_type().map(|t| t.is_dir()).unwrap_or(false),
    }
}

#[tauri::command]
pub fn pz_read_text(state: State<'_, Roots>, path: String) -> FsResult<String> {
    let p = guard(&state, &path)?;
    let bytes = std::fs::read(&p).map_err(io)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[tauri::command]
pub fn pz_read_bytes(state: State<'_, Roots>, path: String) -> FsResult<Response> {
    let p = guard(&state, &path)?;
    Ok(Response::new(std::fs::read(&p).map_err(io)?))
}

#[tauri::command]
pub fn pz_read_range(state: State<'_, Roots>, path: String, offset: u64, length: u64) -> FsResult<Response> {
    use std::io::{Read, Seek, SeekFrom};
    let p = guard(&state, &path)?;
    let mut f = std::fs::File::open(&p).map_err(io)?;
    let size = f.metadata().map_err(io)?.len();
    let start = offset.min(size);
    let len = length.min(size - start) as usize;
    f.seek(SeekFrom::Start(start)).map_err(io)?;
    let mut buf = vec![0u8; len];
    f.read_exact(&mut buf).map_err(io)?;
    Ok(Response::new(buf))
}

#[tauri::command]
pub fn pz_stat(state: State<'_, Roots>, path: String) -> FsResult<Option<NativeStat>> {
    let p = guard(&state, &path)?;
    Ok(std::fs::metadata(&p).ok().map(|md| NativeStat {
        size: md.len(),
        mtime_ms: mtime_ms(&md),
        dir: md.is_dir(),
    }))
}

#[tauri::command]
pub fn pz_mkdirp(state: State<'_, Roots>, path: String) -> FsResult<()> {
    let p = guard(&state, &path)?;
    std::fs::create_dir_all(&p).map_err(io)
}

#[tauri::command]
pub fn pz_remove(state: State<'_, Roots>, path: String) -> FsResult<()> {
    let p = guard(&state, &path)?;
    let md = match std::fs::metadata(&p) {
        Ok(md) => md,
        Err(_) => return Ok(()),
    };
    if md.is_dir() {
        std::fs::remove_dir_all(&p).map_err(io)
    } else {
        std::fs::remove_file(&p).map_err(io)
    }
}

#[tauri::command]
pub fn pz_walk_dir(state: State<'_, Roots>, path: String, max_depth: usize) -> FsResult<Vec<WalkEntry>> {
    let root = guard(&state, &path)?;
    let mut w = WalkDir::new(&root).follow_links(true);
    if max_depth > 0 {
        w = w.max_depth(max_depth);
    }
    let mut out = Vec::new();
    for e in w.into_iter().filter_map(|e| e.ok()) {
        let rel = match e.path().strip_prefix(&root) {
            Ok(r) => r.to_string_lossy().replace('\\', "/"),
            Err(_) => continue,
        };
        if rel.is_empty() {
            continue;
        }
        let dir = e.file_type().is_dir();
        out.push(WalkEntry {
            rel,
            dir,
            size: if dir { 0 } else { e.metadata().map(|m| m.len()).unwrap_or(0) },
        });
    }
    Ok(out)
}

#[tauri::command]
pub fn pz_write_file(state: State<'_, Roots>, request: Request<'_>) -> FsResult<String> {
    let raw = request
        .headers()
        .get("x-path")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| FsError::Io("pz_write_file: missing x-path header".into()))?;
    let path = percent_decode(raw);
    let p = guard(&state, &path)?;
    let bytes: &[u8] = match request.body() {
        InvokeBody::Raw(b) => b,
        InvokeBody::Json(_) => {
            return Err(FsError::Io("pz_write_file: expected a raw body".into()))
        }
    };
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent).map_err(io)?;
    }
    std::fs::write(&p, bytes).map_err(io)?;
    Ok(p.to_string_lossy().to_string())
}
