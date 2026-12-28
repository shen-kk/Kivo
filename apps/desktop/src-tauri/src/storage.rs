use rusqlite::{params, Connection, OptionalExtension};
use std::{collections::BTreeMap, path::PathBuf, sync::Mutex};
use tauri::{Manager, PhysicalPosition, PhysicalSize, Webview};

type Entries = BTreeMap<String, String>;
pub struct Device(Mutex<Connection>);
pub struct Service(pub String);

pub fn service() -> Result<Service, String> {
    let raw = std::env::var("KIVO_API_ORIGIN").unwrap_or_else(|_| {
        option_env!("KIVO_API_ORIGIN")
            .unwrap_or("http://127.0.0.1:3100")
            .into()
    });
    let url = tauri::Url::parse(raw.trim()).map_err(|_| "KIVO_API_ORIGIN 地址无效")?;
    if !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
        || !(url.scheme() == "https"
            || (url.scheme() == "http"
                && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))))
    {
        return Err("KIVO_API_ORIGIN 需要 HTTPS 服务地址或本机 HTTP 地址".into());
    }
    Ok(Service(url.origin().ascii_serialization()))
}

fn valid(key: &str) -> bool {
    key.len() <= 1024
        && (matches!(key, "kit.prefs" | "kivo.language")
            || ["kit.desktop.", "kit.cols.", "kit.local."]
                .iter()
                .any(|p| key.starts_with(p)))
}

fn open(dir: PathBuf) -> Result<Connection, Box<dyn std::error::Error>> {
    std::fs::create_dir_all(&dir)?;
    let db = Connection::open(dir.join("device.sqlite"))?;
    db.execute_batch("PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY,value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS geometry (id INTEGER PRIMARY KEY,x INTEGER,y INTEGER,w INTEGER,h INTEGER);")?;
    Ok(db)
}

pub fn setup(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let dir = std::env::var_os("KIVO_DEVICE_DIR")
        .map(PathBuf::from)
        .unwrap_or(app.path().app_local_data_dir()?);
    let db = open(dir)?;
    let bounds = db
        .query_row("SELECT x,y,w,h FROM geometry WHERE id=1", [], |row| {
            Ok((
                row.get::<_, i32>(0)?,
                row.get::<_, i32>(1)?,
                row.get::<_, u32>(2)?,
                row.get::<_, u32>(3)?,
            ))
        })
        .optional()?;
    if let (Some(win), Some((x, y, w, h))) = (app.get_window("main"), bounds) {
        for m in win.available_monitors().unwrap_or_default() {
            let a = m.work_area();
            if x >= a.position.x
                && y >= a.position.y
                && i64::from(x) + i64::from(w) <= i64::from(a.position.x) + i64::from(a.size.width)
                && i64::from(y) + i64::from(h) <= i64::from(a.position.y) + i64::from(a.size.height)
            {
                let _ = win.set_size(PhysicalSize::new(w, h));
                let _ = win.set_position(PhysicalPosition::new(x, y));
                break;
            }
        }
    }
    app.manage(Device(Mutex::new(db)));
    app.manage(service()?);
    Ok(())
}

pub fn remember(win: &tauri::Window) {
    if win.label() != "main"
        || win.is_maximized().unwrap_or(true)
        || win.is_minimized().unwrap_or(true)
    {
        return;
    }
    if let (Ok(pos), Ok(size), Some(state)) = (
        win.outer_position(),
        win.inner_size(),
        win.try_state::<Device>(),
    ) {
        if let Ok(db) = state.0.lock() {
            let _ = db.execute(
                "INSERT OR REPLACE INTO geometry VALUES(1,?1,?2,?3,?4)",
                params![pos.x, pos.y, size.width, size.height],
            );
        }
    }
}

fn migrate(db: &mut Connection, legacy: Entries) -> rusqlite::Result<Entries> {
    let tx = db.transaction()?;
    for (key, value) in legacy {
        if valid(&key) {
            tx.execute(
                "INSERT OR IGNORE INTO settings VALUES(?1,?2)",
                params![key, value],
            )?;
        }
    }
    let rows = tx
        .prepare("SELECT key,value FROM settings")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<Entries>>()?;
    tx.commit()?;
    Ok(rows)
}

#[tauri::command]
pub fn device_load(
    webview: Webview,
    db: tauri::State<Device>,
    api: tauri::State<Service>,
    legacy: Entries,
) -> Result<(String, Entries), String> {
    let mut conn = db.0.lock().map_err(|_| "设备数据库不可用")?;
    let result = match webview.label() {
        "main" => migrate(&mut conn, legacy),
        "pet" => conn
            .query_row(
                "SELECT key,value FROM settings WHERE key='kit.desktop.preferences.v1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map(|row| row.into_iter().collect()),
        _ => return Err("无效窗口".into()),
    };
    Ok((api.0.clone(), result.map_err(|_| "读取设备数据失败")?))
}

#[tauri::command]
pub fn device_set(
    webview: Webview,
    db: tauri::State<Device>,
    key: String,
    value: String,
) -> Result<(), String> {
    if webview.label() != "main" || !valid(&key) {
        return Err("无效存储请求".into());
    }
    db.0.lock()
        .map_err(|_| "设备数据库不可用")?
        .execute(
            "INSERT OR REPLACE INTO settings VALUES(?1,?2)",
            params![key, value],
        )
        .map_err(|_| "写入设备数据失败")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_import_never_replaces_newer_rows() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE settings (key TEXT PRIMARY KEY,value TEXT NOT NULL)")
            .unwrap();
        let key = "kit.desktop.sites.v1";
        let rows = migrate(
            &mut db,
            Entries::from([
                (key.into(), "new".into()),
                ("token".into(), "ignored".into()),
            ]),
        )
        .unwrap();
        assert_eq!(rows.len(), 1);
        let rows = migrate(&mut db, Entries::from([(key.into(), "old".into())])).unwrap();
        assert_eq!(rows[key], "new");
    }
}
