use std::ffi::OsString;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{Connection, SqliteConnection};
use tauri::{AppHandle, Manager, Runtime};
use tokio::fs;

use crate::db::get_migrations;

const BACKUP_PREFIX: &str = "stundenplaner-";
const KEPT_BACKUPS: usize = 5;

/// The folder the SQL plugin uses for `sqlite:` addresses.
pub fn get_db_path<R: Runtime>(app: &impl Manager<R>) -> tauri::Result<PathBuf> {
    Ok(app.path().app_config_dir()?.join("stundenplaner.db"))
}

/// A file next to the given one, e.g. `stundenplaner.db-wal`.
fn sibling(path: &Path, suffix: &str) -> PathBuf {
    let mut name = OsString::from(path);
    name.push(suffix);
    PathBuf::from(name)
}

async fn remove_if_exists(path: &Path) -> std::io::Result<()> {
    match fs::remove_file(path).await {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// Removes the files with unfinished changes that SQLite keeps next to a database.
async fn remove_journals(path: &Path) -> std::io::Result<()> {
    for suffix in ["-wal", "-shm", "-journal"] {
        remove_if_exists(&sibling(path, suffix)).await?;
    }
    Ok(())
}

async fn remove_db(path: &Path) -> std::io::Result<()> {
    remove_journals(path).await?;
    remove_if_exists(path).await
}

async fn open(path: &Path) -> Result<SqliteConnection, sqlx::Error> {
    SqliteConnection::connect_with(&SqliteConnectOptions::new().filename(path)).await
}

/// Writes a complete copy of the database, which may be in use.
///
/// The latest changes can still be in the `-wal` file, so copying the main file alone would
/// lose them. SQLite does not overwrite files, therefore it writes to a new one first. That
/// also keeps an earlier backup intact if this fails.
async fn export(db_path: &Path, dest: &Path) -> Result<(), String> {
    let partial = sibling(dest, ".partial");
    remove_db(&partial).await.map_err(|e| e.to_string())?;
    let result = async {
        let target = partial.to_str().ok_or("Der Dateiname enthält ungültige Zeichen.")?;
        let mut conn = open(db_path).await.map_err(|e| e.to_string())?;
        sqlx::query("VACUUM INTO ?")
            .bind(target)
            .execute(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
        conn.close().await.map_err(|e| e.to_string())?;
        fs::rename(&partial, dest).await.map_err(|e| e.to_string())
    }
    .await;
    if result.is_err() {
        let _ = remove_db(&partial).await;
    }
    result
}

/// Rejects files that this version of the app could not open and prepares the others.
async fn prepare_backup(path: &Path) -> Result<(), String> {
    let invalid = |_: sqlx::Error| "Die Datei ist keine Datenbank des Stundenplaners.".to_string();
    let mut conn = open(path).await.map_err(invalid)?;
    let version = async {
        sqlx::query("SELECT (SELECT COUNT(*) FROM classes), (SELECT COUNT(*) FROM timetables)")
            .execute(&mut conn)
            .await?;
        sqlx::query_scalar::<_, Option<i64>>("SELECT MAX(version) FROM _sqlx_migrations")
            .fetch_one(&mut conn)
            .await
    }
    .await
    .map_err(invalid);
    let state = sqlx::query_scalar::<_, String>("PRAGMA quick_check(1)").fetch_one(&mut conn).await;
    // Every new database of the app uses this mode, but `VACUUM INTO` does not keep it
    let mode = sqlx::query("PRAGMA journal_mode = WAL").execute(&mut conn).await;
    // The file must be closed before it can be moved or removed
    conn.close().await.map_err(|e| e.to_string())?;

    if version? > get_migrations().last().map(|m| m.version) {
        return Err("Die Datenbank stammt aus einer neueren Version der App. Bitte aktualisieren Sie zuerst die App.".into());
    }
    match state {
        Ok(state) if state == "ok" => mode.map(|_| ()).map_err(|e| e.to_string()),
        _ => Err("Die Datenbank ist beschädigt.".into()),
    }
}

/// Checks a backup and puts it aside until the next start.
///
/// The app has its database open, so replacing it now would mix old and new data.
async fn stage_import(src: &Path, db_path: &Path) -> Result<(), String> {
    let unchecked = sibling(db_path, ".unchecked");
    remove_db(&unchecked).await.map_err(|e| e.to_string())?;
    let result = async {
        fs::copy(src, &unchecked).await.map_err(|e| e.to_string())?;
        prepare_backup(&unchecked).await?;
        fs::rename(&unchecked, sibling(db_path, ".import")).await.map_err(|e| e.to_string())
    }
    .await;
    if result.is_err() {
        let _ = remove_db(&unchecked).await;
    }
    result
}

/// Replaces the database with an imported one. Must run before anything opens it.
pub async fn apply_import(db_path: &Path) -> std::io::Result<()> {
    let import = sibling(db_path, ".import");
    if !fs::try_exists(&import).await? {
        return Ok(());
    }
    // SQLite would apply the changes of the old database to the new one
    remove_journals(db_path).await?;
    fs::rename(&import, db_path).await
}

/// Saves the database next to it, because a newer version of the app may change its structure.
/// There is one backup for each version that was replaced, of which the latest are kept.
async fn back_up(db_path: &Path, version: &str) -> Result<(), String> {
    let dir = db_path.with_file_name("backups");
    fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
    export(db_path, &dir.join(format!("{BACKUP_PREFIX}{version}.db"))).await?;
    // An old backup that cannot be removed is no reason to refuse the update
    let _ = remove_old_backups(&dir).await;
    Ok(())
}

async fn remove_old_backups(dir: &Path) -> std::io::Result<()> {
    let mut backups = Vec::new();
    let mut entries = fs::read_dir(dir).await?;
    while let Some(entry) = entries.next_entry().await? {
        // The user may keep other files here
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(BACKUP_PREFIX) && name.ends_with(".db") {
            backups.push((entry.metadata().await?.modified()?, entry.path()));
        }
    }
    backups.sort();
    for (_, path) in backups.iter().rev().skip(KEPT_BACKUPS) {
        fs::remove_file(path).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn export_database(app: AppHandle, dest_path: String) -> Result<(), String> {
    let db_path = get_db_path(&app).map_err(|e| e.to_string())?;
    export(&db_path, Path::new(&dest_path)).await
}

#[tauri::command]
pub async fn back_up_database(app: AppHandle) -> Result<(), String> {
    let db_path = get_db_path(&app).map_err(|e| e.to_string())?;
    back_up(&db_path, &app.package_info().version.to_string()).await
}

/// Imports a database and restarts the app, which then opens it.
#[tauri::command]
pub async fn import_database(app: AppHandle, src_path: String) -> Result<(), String> {
    let db_path = get_db_path(&app).map_err(|e| e.to_string())?;
    stage_import(Path::new(&src_path), &db_path).await?;
    app.request_restart();
    Ok(())
}

#[tauri::command]
pub async fn save_file(path: String, data: Vec<u8>) -> Result<(), String> {
    fs::write(&path, &data).await.map_err(|e| format!("Fehler beim Speichern: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::tests::migrate;
    use std::future::Future;

    /// Runs a test in its own folder, which is removed afterwards.
    fn in_temp_dir<F: Future<Output = ()>>(name: &str, test: impl FnOnce(PathBuf) -> F) {
        let dir = std::env::temp_dir().join(format!("stundenplaner-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir(&dir).unwrap();
        tauri::async_runtime::block_on(test(dir.clone()));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    async fn run(conn: &mut SqliteConnection, sql: &'static str) {
        sqlx::raw_sql(sql).execute(conn).await.unwrap();
    }

    /// Creates a database that is in use and has changes only in its `-wal` file.
    async fn create_db(path: &Path, class: &'static str) -> SqliteConnection {
        let options = SqliteConnectOptions::new().filename(path).create_if_missing(true);
        let mut conn = SqliteConnection::connect_with(&options).await.unwrap();
        migrate(&mut conn, i64::MAX).await.unwrap();
        run(&mut conn, "PRAGMA journal_mode = WAL").await;
        // Closing moves everything so far to the main file
        conn.close().await.unwrap();
        let mut conn = open(path).await.unwrap();
        sqlx::query("INSERT INTO classes (name) VALUES (?)").bind(class).execute(&mut conn).await.unwrap();
        assert!(std::fs::metadata(sibling(path, "-wal")).unwrap().len() > 0);
        conn
    }

    async fn classes(path: &Path) -> Vec<String> {
        let mut conn = open(path).await.unwrap();
        let names = sqlx::query_scalar("SELECT name FROM classes ORDER BY name").fetch_all(&mut conn).await.unwrap();
        conn.close().await.unwrap();
        names
    }

    fn files(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> =
            std::fs::read_dir(dir).unwrap().map(|f| f.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        names
    }

    #[test]
    fn exports_the_latest_changes_and_replaces_an_earlier_backup() {
        in_temp_dir("export", |dir| async move {
            let (db, backup) = (dir.join("app.db"), dir.join("Sicherung für 'uns'.db"));
            let mut conn = create_db(&db, "1a").await;
            export(&db, &backup).await.unwrap();
            assert_eq!(classes(&backup).await, ["1a"]);

            run(&mut conn, "INSERT INTO classes (name) VALUES ('1b')").await;
            export(&db, &backup).await.unwrap();
            assert_eq!(classes(&backup).await, ["1a", "1b"]);
            conn.close().await.unwrap();
            assert_eq!(files(&dir), ["Sicherung für 'uns'.db", "app.db"]);
        });
    }

    #[test]
    fn keeps_the_earlier_backup_if_the_export_fails() {
        in_temp_dir("export-error", |dir| async move {
            let backup = dir.join("backup.db");
            std::fs::write(&backup, "earlier").unwrap();
            assert!(export(&dir.join("missing.db"), &backup).await.is_err());
            assert_eq!(std::fs::read_to_string(&backup).unwrap(), "earlier");
            assert_eq!(files(&dir), ["backup.db"]);
        });
    }

    #[test]
    fn backs_up_before_an_update_and_keeps_the_latest() {
        in_temp_dir("back-up", |dir| async move {
            let (db, backups) = (dir.join("app.db"), dir.join("backups"));
            let conn = create_db(&db, "1a").await;
            back_up(&db, "1.2.0").await.unwrap();
            back_up(&db, "1.2.0").await.unwrap();
            assert_eq!(files(&backups), ["stundenplaner-1.2.0.db"]);
            assert_eq!(classes(&backups.join("stundenplaner-1.2.0.db")).await, ["1a"]);

            // By age, not by name: 1.10.0 is newer than 1.9.0
            let now = std::time::SystemTime::now();
            for (age, version) in ["1.10.0", "1.9.0", "1.8.0", "1.7.0", "1.6.0"].iter().enumerate() {
                let file = std::fs::File::create(backups.join(format!("stundenplaner-{version}.db"))).unwrap();
                file.set_modified(now - std::time::Duration::from_secs(3600 * (age as u64 + 1))).unwrap();
            }
            std::fs::write(backups.join("eigene.db"), "").unwrap();
            back_up(&db, "1.11.0").await.unwrap();
            conn.close().await.unwrap();
            assert_eq!(
                files(&backups),
                [
                    "eigene.db",
                    "stundenplaner-1.10.0.db",
                    "stundenplaner-1.11.0.db",
                    "stundenplaner-1.2.0.db",
                    "stundenplaner-1.8.0.db",
                    "stundenplaner-1.9.0.db"
                ]
            );
        });
    }

    #[test]
    fn imports_a_backup_at_the_next_start() {
        in_temp_dir("import", |dir| async move {
            let (db, other, backup) = (dir.join("app.db"), dir.join("other.db"), dir.join("backup.db"));
            let source = create_db(&other, "4c").await;
            // A copy of the file, as exported by earlier versions of the app. It is in WAL
            // mode, so SQLite would apply a -wal file that is left over.
            source.close().await.unwrap();
            std::fs::copy(&other, &backup).unwrap();

            let conn = create_db(&db, "1a").await;
            stage_import(&backup, &db).await.unwrap();
            assert_eq!(classes(&db).await, ["1a"]);
            // Leaves the changes in the -wal file, as after a crash
            std::fs::copy(sibling(&db, "-wal"), dir.join("wal")).unwrap();
            conn.close().await.unwrap();
            std::fs::rename(dir.join("wal"), sibling(&db, "-wal")).unwrap();

            apply_import(&db).await.unwrap();
            assert_eq!(classes(&db).await, ["4c"]);
            apply_import(&db).await.unwrap();
            assert_eq!(classes(&db).await, ["4c"]);
            assert_eq!(files(&dir), ["app.db", "backup.db", "other.db"]);
        });
    }

    #[test]
    fn imports_an_exported_backup() {
        in_temp_dir("roundtrip", |dir| async move {
            let (db, backup) = (dir.join("app.db"), dir.join("backup.db"));
            let mut conn = create_db(&db, "1a").await;
            export(&db, &backup).await.unwrap();
            run(&mut conn, "INSERT INTO classes (name) VALUES ('1b')").await;
            stage_import(&backup, &db).await.unwrap();
            conn.close().await.unwrap();

            apply_import(&db).await.unwrap();
            assert_eq!(classes(&db).await, ["1a"]);
            let mut conn = open(&db).await.unwrap();
            let mode: String = sqlx::query_scalar("PRAGMA journal_mode").fetch_one(&mut conn).await.unwrap();
            assert_eq!(mode, "wal");
            conn.close().await.unwrap();
        });
    }

    #[test]
    fn rejects_files_the_app_cannot_open() {
        in_temp_dir("import-error", |dir| async move {
            let (db, file) = (dir.join("app.db"), dir.join("file.db"));
            create_db(&db, "1a").await.close().await.unwrap();

            std::fs::write(&file, "Das ist keine Datenbank, sondern ein Text.".repeat(50)).unwrap();
            assert!(stage_import(&file, &db).await.unwrap_err().contains("keine Datenbank"));

            std::fs::remove_file(&file).unwrap();
            let options = SqliteConnectOptions::new().filename(&file).create_if_missing(true);
            let mut conn = SqliteConnection::connect_with(&options).await.unwrap();
            run(&mut conn, "CREATE TABLE classes (id INTEGER)").await;
            conn.close().await.unwrap();
            assert!(stage_import(&file, &db).await.unwrap_err().contains("keine Datenbank"));

            std::fs::remove_file(&file).unwrap();
            let mut conn = create_db(&file, "4c").await;
            run(&mut conn, "UPDATE _sqlx_migrations SET version = 999 WHERE version = 20").await;
            conn.close().await.unwrap();
            assert!(stage_import(&file, &db).await.unwrap_err().contains("neueren Version"));

            assert!(stage_import(&dir.join("missing.db"), &db).await.is_err());
            assert_eq!(files(&dir), ["app.db", "file.db"]);
            apply_import(&db).await.unwrap();
            assert_eq!(classes(&db).await, ["1a"]);
        });
    }
}
