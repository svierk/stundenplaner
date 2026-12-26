
mod backup;
mod db;

use tauri::plugin::{Builder as PluginBuilder, TauriPlugin};
use tauri::{AppHandle, Runtime};

/// Starts the app again, after an update in its new version.
#[tauri::command]
fn restart_app(app: AppHandle) {
    app.request_restart();
}

/// Applies an import and repairs the migration history before the SQL plugin opens the
/// database. Runs as a plugin because plugins are initialised before any window can access
/// the database.
fn prepare_database_plugin<R: Runtime>() -> TauriPlugin<R> {
    PluginBuilder::new("prepare-database")
        .setup(|app, _| {
            let db_path = backup::get_db_path(app)?;
            if let Err(e) = tauri::async_runtime::block_on(backup::apply_import(&db_path)) {
                eprintln!("Could not apply the imported database: {e}");
            }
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
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(prepare_database_plugin())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:stundenplaner.db", migrations)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            backup::back_up_database,
            backup::export_database,
            backup::import_database,
            backup::save_file,
            restart_app,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
