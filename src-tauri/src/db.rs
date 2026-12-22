use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use sqlx::migrate::{Migration as SqlxMigration, MigrationType};
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{Connection, SqlSafeStr, SqliteConnection};
use tauri::AppHandle;
use tauri::Manager;
use tauri_plugin_sql::{Migration, MigrationKind};

pub fn get_migrations() -> Vec<Migration> {
    vec![
        Migration {
            version: 1,
            description: "create_subjects_table",
            sql: "
                CREATE TABLE IF NOT EXISTS subjects (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT (datetime('now'))
                );
                CREATE TABLE IF NOT EXISTS subject_grade_configs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
                    grade_level INTEGER NOT NULL,
                    min_hours_per_week INTEGER NOT NULL DEFAULT 0,
                    max_hours_per_week INTEGER NOT NULL DEFAULT 0,
                    UNIQUE(subject_id, grade_level)
                );
                CREATE TABLE IF NOT EXISTS subject_allowed_days (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
                    day INTEGER NOT NULL CHECK(day BETWEEN 1 AND 5),
                    UNIQUE(subject_id, day)
                );
                CREATE TABLE IF NOT EXISTS subject_allowed_slots (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
                    slot INTEGER NOT NULL CHECK(slot >= 1),
                    UNIQUE(subject_id, slot)
                );
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "create_teachers_table",
            sql: "
                CREATE TABLE IF NOT EXISTS teachers (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    first_name TEXT NOT NULL,
                    last_name TEXT NOT NULL,
                    abbreviation TEXT NOT NULL UNIQUE,
                    hours_per_week INTEGER NOT NULL DEFAULT 28,
                    is_class_teacher INTEGER NOT NULL DEFAULT 0 CHECK(is_class_teacher IN (0,1)),
                    has_free_day INTEGER NOT NULL DEFAULT 0 CHECK(has_free_day IN (0,1)),
                    free_days TEXT NOT NULL DEFAULT '[]',
                    own_class_id INTEGER REFERENCES classes(id) ON DELETE SET NULL,
                    created_at TEXT NOT NULL DEFAULT (datetime('now'))
                );
                CREATE TABLE IF NOT EXISTS teacher_core_subjects (
                    teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
                    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
                    PRIMARY KEY (teacher_id, subject_id)
                );
                CREATE TABLE IF NOT EXISTS teacher_allowed_subjects (
                    teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
                    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
                    PRIMARY KEY (teacher_id, subject_id)
                );
                CREATE TABLE IF NOT EXISTS teacher_forbidden_subjects (
                    teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
                    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
                    PRIMARY KEY (teacher_id, subject_id)
                );
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "create_classes_table",
            sql: "
                CREATE TABLE IF NOT EXISTS classes (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL UNIQUE,
                    grade_level INTEGER NOT NULL DEFAULT 1 CHECK(grade_level BETWEEN 1 AND 4),
                    hours_per_week INTEGER NOT NULL DEFAULT 25,
                    max_hours_per_day INTEGER NOT NULL DEFAULT 6,
                    allow_free_periods INTEGER NOT NULL DEFAULT 0 CHECK(allow_free_periods IN (0,1)),
                    created_at TEXT NOT NULL DEFAULT (datetime('now'))
                );
                CREATE TABLE IF NOT EXISTS class_subjects (
                    class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
                    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
                    hours_per_week INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (class_id, subject_id)
                );
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "create_timetable_tables",
            sql: "
                CREATE TABLE IF NOT EXISTS timetables (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    generated_at TEXT NOT NULL DEFAULT (datetime('now')),
                    school_year TEXT NOT NULL DEFAULT ''
                );
                CREATE TABLE IF NOT EXISTS timetable_entries (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    timetable_id INTEGER NOT NULL REFERENCES timetables(id) ON DELETE CASCADE,
                    class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
                    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
                    teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
                    day INTEGER NOT NULL CHECK(day BETWEEN 1 AND 5),
                    slot INTEGER NOT NULL CHECK(slot >= 1),
                    is_double_staffed INTEGER NOT NULL DEFAULT 0 CHECK(is_double_staffed IN (0,1))
                );
                CREATE TABLE IF NOT EXISTS timetable_double_staff (
                    entry_id INTEGER NOT NULL REFERENCES timetable_entries(id) ON DELETE CASCADE,
                    teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
                    PRIMARY KEY (entry_id, teacher_id)
                );
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "simplify_subject_grade_config",
            sql: "
                CREATE TABLE subject_grade_configs_new (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
                    grade_level INTEGER NOT NULL,
                    hours_per_week INTEGER NOT NULL DEFAULT 0,
                    UNIQUE(subject_id, grade_level)
                );
                INSERT INTO subject_grade_configs_new (id, subject_id, grade_level, hours_per_week)
                    SELECT id, subject_id, grade_level, max_hours_per_week FROM subject_grade_configs;
                DROP TABLE subject_grade_configs;
                ALTER TABLE subject_grade_configs_new RENAME TO subject_grade_configs;
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "grade_level_configs_and_simplify_classes",
            sql: "
                CREATE TABLE IF NOT EXISTS grade_level_configs (
                    grade_level INTEGER PRIMARY KEY,
                    min_hours_per_day INTEGER NOT NULL DEFAULT 4,
                    max_hours_per_day INTEGER NOT NULL DEFAULT 6
                );
                INSERT OR IGNORE INTO grade_level_configs (grade_level, min_hours_per_day, max_hours_per_day) VALUES (1, 4, 5);
                INSERT OR IGNORE INTO grade_level_configs (grade_level, min_hours_per_day, max_hours_per_day) VALUES (2, 4, 5);
                INSERT OR IGNORE INTO grade_level_configs (grade_level, min_hours_per_day, max_hours_per_day) VALUES (3, 5, 6);
                INSERT OR IGNORE INTO grade_level_configs (grade_level, min_hours_per_day, max_hours_per_day) VALUES (4, 5, 6);

                PRAGMA foreign_keys = OFF;
                CREATE TABLE classes_new (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL UNIQUE,
                    grade_level INTEGER NOT NULL DEFAULT 1 CHECK(grade_level BETWEEN 1 AND 4),
                    allow_free_periods INTEGER NOT NULL DEFAULT 0 CHECK(allow_free_periods IN (0,1)),
                    created_at TEXT NOT NULL DEFAULT (datetime('now'))
                );
                INSERT INTO classes_new (id, name, grade_level, allow_free_periods, created_at)
                    SELECT id, name, grade_level, allow_free_periods, created_at FROM classes;
                DROP TABLE classes;
                ALTER TABLE classes_new RENAME TO classes;
                PRAGMA foreign_keys = ON;
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 7,
            description: "add_additional_duty_to_teachers",
            sql: "
                ALTER TABLE teachers ADD COLUMN additional_duty_name TEXT;
                ALTER TABLE teachers ADD COLUMN additional_duty_hours INTEGER NOT NULL DEFAULT 0;
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 8,
            description: "drop_class_subjects_table",
            sql: "DROP TABLE IF EXISTS class_subjects;",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 9,
            description: "add_free_slots_to_teachers",
            sql: "
                ALTER TABLE teachers ADD COLUMN has_free_slots INTEGER NOT NULL DEFAULT 0;
                ALTER TABLE teachers ADD COLUMN free_slots TEXT NOT NULL DEFAULT '[]';
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 10,
            description: "add_no_double_periods_to_subjects",
            sql: "ALTER TABLE subjects ADD COLUMN no_double_periods INTEGER NOT NULL DEFAULT 0;",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 11,
            description: "add_no_parallel_classes_to_subjects",
            sql: "ALTER TABLE subjects ADD COLUMN no_parallel_classes INTEGER NOT NULL DEFAULT 0;",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 12,
            description: "replace_core_subjects_with_allowed_subject_classes",
            sql: "
                DROP TABLE IF EXISTS teacher_core_subjects;
                CREATE TABLE IF NOT EXISTS teacher_allowed_subject_classes (
                    teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
                    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
                    class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
                    PRIMARY KEY (teacher_id, subject_id, class_id)
                );
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 13,
            description: "add_subject_no_parallel_with_table",
            sql: "
                CREATE TABLE IF NOT EXISTS subject_no_parallel_with (
                    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
                    other_subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
                    PRIMARY KEY (subject_id, other_subject_id)
                );
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 14,
            description: "add_no_double_staffing_to_subjects",
            sql: "ALTER TABLE subjects ADD COLUMN no_double_staffing INTEGER NOT NULL DEFAULT 0;",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 15,
            description: "add_no_repeat_per_day_to_subjects",
            sql: "ALTER TABLE subjects ADD COLUMN no_repeat_per_day INTEGER NOT NULL DEFAULT 0;",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 16,
            description: "add_warnings_to_timetables",
            sql: "ALTER TABLE timetables ADD COLUMN warnings TEXT NOT NULL DEFAULT '[]';",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 17,
            description: "add_must_be_boundary_to_subjects",
            sql: "ALTER TABLE subjects ADD COLUMN must_be_boundary INTEGER NOT NULL DEFAULT 0;",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 18,
            description: "add_liv_support",
            sql: "
                ALTER TABLE teachers ADD COLUMN is_liv INTEGER NOT NULL DEFAULT 0;
                CREATE TABLE IF NOT EXISTS teacher_liv_subjects (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    teacher_id INTEGER NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
                    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
                    mentor_teacher_id INTEGER REFERENCES teachers(id) ON DELETE SET NULL,
                    substitute_teacher_id INTEGER REFERENCES teachers(id) ON DELETE SET NULL,
                    eu_hours INTEGER NOT NULL DEFAULT 1,
                    hospitation_hours INTEGER NOT NULL DEFAULT 0,
                    anleitung_hours INTEGER NOT NULL DEFAULT 0,
                    eu_class_ids TEXT NOT NULL DEFAULT '[]',
                    UNIQUE(teacher_id, subject_id)
                );
                ALTER TABLE timetable_double_staff ADD COLUMN kind TEXT NOT NULL DEFAULT 'normal';
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 19,
            description: "rename_trainee_columns_to_english",
            sql: "
                ALTER TABLE teachers RENAME COLUMN is_liv TO is_trainee;
                ALTER TABLE teacher_liv_subjects RENAME TO teacher_training_subjects;
                ALTER TABLE teacher_training_subjects RENAME COLUMN eu_hours TO independent_hours;
                ALTER TABLE teacher_training_subjects RENAME COLUMN hospitation_hours TO observation_hours;
                ALTER TABLE teacher_training_subjects RENAME COLUMN anleitung_hours TO guided_hours;
                ALTER TABLE teacher_training_subjects RENAME COLUMN eu_class_ids TO independent_class_ids;
                UPDATE timetable_double_staff SET kind = 'mentored' WHERE kind = 'eu_mentor';
                UPDATE timetable_double_staff SET kind = 'observation' WHERE kind = 'hospitation';
                UPDATE timetable_double_staff SET kind = 'guided' WHERE kind = 'anleitung';
            ",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 20,
            description: "add_prefer_double_periods_to_subject_grade_configs",
            sql: "ALTER TABLE subject_grade_configs ADD COLUMN prefer_double_periods INTEGER NOT NULL DEFAULT 0;",
            kind: MigrationKind::Up,
        },
    ]
}

/// These migrations only create missing tables or add columns, so they can safely be
/// re-applied statement by statement. Later ones rename columns and run only once.
const FIRST_REPEATABLE_VERSION: i64 = 13;
const LAST_REPEATABLE_VERSION: i64 = 18;

/// Repairs a migration history that no longer matches the schema.
///
/// The frontend adds missing tables and columns itself (see `getDb` in
/// `src/services/database.ts`), so a database can contain the changes of a migration that
/// was never recorded, or one recorded with an earlier wording. The regular run then stops
/// with "duplicate column name" or a checksum mismatch and blocks the first database
/// access. This applies such migrations statement by statement, skips columns that already
/// exist and records the current checksum. Matching migrations are left untouched.
pub async fn reconcile_migrations(db_path: &Path) -> Result<(), sqlx::Error> {
    if !db_path.exists() {
        return Ok(());
    }
    let options = SqliteConnectOptions::new().filename(db_path);
    let mut conn = SqliteConnection::connect_with(&options).await?;

    let has_history: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations'",
    )
    .fetch_one(&mut conn)
    .await?;
    if has_history == 0 {
        return conn.close().await;
    }
    let recorded: HashMap<i64, Vec<u8>> =
        sqlx::query_as::<_, (i64, Vec<u8>)>("SELECT version, checksum FROM _sqlx_migrations")
            .fetch_all(&mut conn)
            .await?
            .into_iter()
            .collect();
    // Older databases need the earlier migrations first, which the regular run applies.
    // A later migration can only be recorded if the history was consistent before, and
    // re-applying the repeatable ones would bring back the columns it renamed.
    if !recorded.contains_key(&(FIRST_REPEATABLE_VERSION - 1))
        || recorded.keys().any(|version| *version > LAST_REPEATABLE_VERSION)
    {
        return conn.close().await;
    }

    let mut tx = conn.begin().await?;
    for migration in get_migrations().into_iter().filter(|m| (FIRST_REPEATABLE_VERSION..=LAST_REPEATABLE_VERSION).contains(&m.version)) {
        // Same checksum as the plugin computes, otherwise it rejects the history.
        let checksum = SqlxMigration::new(
            migration.version,
            migration.description.into(),
            MigrationType::ReversibleUp,
            migration.sql.into_sql_str(),
            false,
        )
        .checksum
        .to_vec();
        if recorded.get(&migration.version) == Some(&checksum) {
            continue;
        }
        for statement in migration.sql.split(';').map(str::trim).filter(|s| !s.is_empty()) {
            match sqlx::raw_sql(statement).execute(&mut *tx).await {
                Err(e) if e.to_string().contains("duplicate column name") => {}
                other => {
                    other?;
                }
            }
        }
        sqlx::query(
            "INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time)
             VALUES (?, ?, TRUE, ?, 0)
             ON CONFLICT(version) DO UPDATE SET checksum = excluded.checksum",
        )
        .bind(migration.version)
        .bind(migration.description)
        .bind(checksum)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    conn.close().await
}

fn get_db_path(app: &AppHandle) -> Result<PathBuf, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    Ok(data_dir.join("stundenplaner.db"))
}

#[tauri::command]
pub async fn export_database(app: AppHandle, dest_path: String) -> Result<(), String> {
    let db_path = get_db_path(&app)?;
    fs::copy(&db_path, &dest_path).map_err(|e| format!("Export failed: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn import_database(app: AppHandle, src_path: String) -> Result<(), String> {
    let db_path = get_db_path(&app)?;
    fs::copy(&src_path, &db_path).map_err(|e| format!("Import failed: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn save_file(path: String, data: Vec<u8>) -> Result<(), String> {
    fs::write(&path, &data).map_err(|e| format!("Fehler beim Speichern: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::migrate::Migrator;
    use std::borrow::Cow;

    async fn migrate(conn: &mut SqliteConnection, up_to: i64) -> Result<(), sqlx::migrate::MigrateError> {
        let migrations: Vec<SqlxMigration> = get_migrations()
            .into_iter()
            .filter(|m| m.version <= up_to)
            .map(|m| {
                SqlxMigration::new(
                    m.version,
                    m.description.into(),
                    MigrationType::ReversibleUp,
                    m.sql.into_sql_str(),
                    false,
                )
            })
            .collect();
        Migrator { migrations: Cow::Owned(migrations), ..Migrator::DEFAULT }.run_direct(None, conn, false).await
    }

    async fn open(path: &Path) -> SqliteConnection {
        let options = SqliteConnectOptions::new().filename(path).create_if_missing(true);
        SqliteConnection::connect_with(&options).await.unwrap()
    }

    fn temp_db(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!("stundenplaner-{name}-{}.db", std::process::id()));
        let _ = fs::remove_file(&path);
        path
    }

    #[test]
    fn repairs_history_when_columns_already_exist() {
        tauri::async_runtime::block_on(async {
            let path = temp_db("reconcile");
            let mut conn = open(&path).await;
            migrate(&mut conn, 13).await.unwrap();
            // Column added by the frontend, never recorded as migration 14
            sqlx::raw_sql("ALTER TABLE subjects ADD COLUMN no_double_staffing INTEGER NOT NULL DEFAULT 0")
                .execute(&mut conn)
                .await
                .unwrap();
            assert!(migrate(&mut conn, i64::MAX).await.is_err());
            // Migration 13 recorded with an earlier wording
            sqlx::raw_sql("UPDATE _sqlx_migrations SET checksum = x'00' WHERE version = 13")
                .execute(&mut conn)
                .await
                .unwrap();

            reconcile_migrations(&path).await.unwrap();

            // The regular run accepts the repaired history, and repeating is harmless
            migrate(&mut conn, i64::MAX).await.unwrap();
            reconcile_migrations(&path).await.unwrap();
            let last: i64 = sqlx::query_scalar("SELECT MAX(version) FROM _sqlx_migrations")
                .fetch_one(&mut conn)
                .await
                .unwrap();
            assert_eq!(last, get_migrations().last().unwrap().version);
            sqlx::query("SELECT is_trainee FROM teachers").fetch_all(&mut conn).await.unwrap();
            conn.close().await.unwrap();
            fs::remove_file(&path).unwrap();
        });
    }

    #[test]
    fn renames_trainee_data_without_loss() {
        tauri::async_runtime::block_on(async {
            let path = temp_db("rename");
            let mut conn = open(&path).await;
            migrate(&mut conn, 18).await.unwrap();
            sqlx::raw_sql(
                "INSERT INTO subjects (id, name) VALUES (1, 'Deutsch');
                 INSERT INTO classes (id, name) VALUES (1, '1a');
                 INSERT INTO teachers (id, first_name, last_name, abbreviation, is_liv)
                     VALUES (1, 'A', 'A', 'A', 0), (2, 'B', 'B', 'B', 1);
                 INSERT INTO teacher_liv_subjects
                     (teacher_id, subject_id, mentor_teacher_id, eu_hours, hospitation_hours, anleitung_hours, eu_class_ids)
                     VALUES (2, 1, 1, 5, 2, 3, '[1]');
                 INSERT INTO timetables (id, name) VALUES (1, 'T');
                 INSERT INTO timetable_entries (id, timetable_id, class_id, subject_id, teacher_id, day, slot)
                     VALUES (1, 1, 1, 1, 2, 1, 1), (2, 1, 1, 1, 1, 1, 2), (3, 1, 1, 1, 1, 1, 3), (4, 1, 1, 1, 1, 1, 4);
                 INSERT INTO timetable_double_staff (entry_id, teacher_id, kind)
                     VALUES (1, 1, 'eu_mentor'), (2, 2, 'hospitation'), (3, 2, 'anleitung'), (4, 2, 'normal');",
            )
            .execute(&mut conn)
            .await
            .unwrap();

            reconcile_migrations(&path).await.unwrap();
            migrate(&mut conn, i64::MAX).await.unwrap();
            // The next start must not bring the earlier table or column back
            reconcile_migrations(&path).await.unwrap();
            migrate(&mut conn, i64::MAX).await.unwrap();

            let trainee: i64 = sqlx::query_scalar("SELECT id FROM teachers WHERE is_trainee = 1")
                .fetch_one(&mut conn)
                .await
                .unwrap();
            assert_eq!(trainee, 2);
            sqlx::raw_sql("INSERT INTO subject_grade_configs (subject_id, grade_level, hours_per_week) VALUES (1, 1, 7)")
                .execute(&mut conn)
                .await
                .unwrap();
            let prefers_double: i64 = sqlx::query_scalar("SELECT prefer_double_periods FROM subject_grade_configs")
                .fetch_one(&mut conn)
                .await
                .unwrap();
            assert_eq!(prefers_double, 0);
            let hours: (i64, i64, i64, String) = sqlx::query_as(
                "SELECT independent_hours, observation_hours, guided_hours, independent_class_ids
                 FROM teacher_training_subjects",
            )
            .fetch_one(&mut conn)
            .await
            .unwrap();
            assert_eq!(hours, (5, 2, 3, "[1]".to_string()));
            let kinds: Vec<String> = sqlx::query_scalar("SELECT kind FROM timetable_double_staff ORDER BY entry_id")
                .fetch_all(&mut conn)
                .await
                .unwrap();
            assert_eq!(kinds, ["mentored", "observation", "guided", "normal"]);
            let leftovers: i64 = sqlx::query_scalar(
                "SELECT (SELECT COUNT(*) FROM sqlite_master WHERE name = 'teacher_liv_subjects')
                      + (SELECT COUNT(*) FROM pragma_table_info('teachers') WHERE name = 'is_liv')",
            )
            .fetch_one(&mut conn)
            .await
            .unwrap();
            assert_eq!(leftovers, 0);
            conn.close().await.unwrap();
            fs::remove_file(&path).unwrap();
        });
    }

    #[test]
    fn ignores_missing_database() {
        let path = temp_db("missing");
        tauri::async_runtime::block_on(reconcile_migrations(&path)).unwrap();
        assert!(!path.exists());
    }

    /// Checks a copy of a real database: STUNDENPLANER_DB=<copy> cargo test -- --ignored
    #[test]
    #[ignore]
    fn repairs_database_copy() {
        let path = PathBuf::from(std::env::var("STUNDENPLANER_DB").unwrap());
        tauri::async_runtime::block_on(async {
            reconcile_migrations(&path).await.unwrap();
            let mut conn = open(&path).await;
            migrate(&mut conn, i64::MAX).await.unwrap();
        });
    }
}
