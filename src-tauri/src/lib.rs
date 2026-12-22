
mod db;

use tauri::plugin::{Builder as PluginBuilder, TauriPlugin};
use tauri::{Manager, Runtime};

/// Repairs the migration history before the SQL plugin opens the database. Runs as a
/// plugin because plugins are initialised before any window can access the database.
fn reconcile_plugin<R: Runtime>() -> TauriPlugin<R> {
    PluginBuilder::new("reconcile-migrations")
        .setup(|app, _| {
            let db_path = app.path().app_config_dir()?.join("stundenplaner.db");
            if let Err(e) = tauri::async_runtime::block_on(db::reconcile_migrations(&db_path)) {
                eprintln!("Could not reconcile database migrations: {e}");
            }
            Ok(())
        })
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let migrations = db::get_migrations();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(reconcile_plugin())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:stundenplaner.db", migrations)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            db::export_database,
            db::import_database,
            db::save_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
