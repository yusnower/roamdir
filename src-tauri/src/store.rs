use crate::error::AppResult;
use crate::models::{Preferences, Root};
use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;

/// Upper bound on the number of retained operation rows.
///
/// The operations table is an audit trail, not an archive: without a cap it
/// grows forever and every insert makes the table slower to read.
const MAX_OPERATIONS: usize = 500;

const SCHEMA: &str = r#"
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;

CREATE TABLE IF NOT EXISTS roots (
  id             TEXT PRIMARY KEY,
  path           TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  created_at     INTEGER NOT NULL,
  last_opened_at INTEGER,
  sort_order     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS preferences (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS operations (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,
  target_path TEXT,
  status      TEXT NOT NULL,
  detail      TEXT,
  created_at  INTEGER NOT NULL
);

-- The history is always read newest first, so `created_at` needs an index.
-- `IF NOT EXISTS` keeps this working on databases created by older builds.
CREATE INDEX IF NOT EXISTS idx_operations_created_at ON operations(created_at DESC);
"#;

pub fn open(path: &Path) -> AppResult<Connection> {
    let conn = Connection::open(path)?;
    conn.execute_batch(SCHEMA)?;
    Ok(conn)
}

pub fn load_roots(conn: &Connection) -> AppResult<Vec<Root>> {
    let mut stmt = conn.prepare(
        "SELECT id, path, name, created_at, last_opened_at, sort_order
         FROM roots ORDER BY sort_order ASC, created_at ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(Root {
            id: row.get(0)?,
            path: row.get(1)?,
            name: row.get(2)?,
            created_at: row.get(3)?,
            last_opened_at: row.get(4)?,
            sort_order: row.get(5)?,
        })
    })?;
    let mut roots = vec![];
    for row in rows {
        roots.push(row?);
    }
    Ok(roots)
}

pub fn insert_root(conn: &Connection, root: &Root) -> AppResult<()> {
    conn.execute(
        "INSERT INTO roots (id, path, name, created_at, last_opened_at, sort_order)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            root.id,
            root.path,
            root.name,
            root.created_at,
            root.last_opened_at,
            root.sort_order
        ],
    )?;
    Ok(())
}

pub fn delete_root(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM roots WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn rename_root(conn: &Connection, id: &str, name: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE roots SET name = ?1 WHERE id = ?2",
        params![name, id],
    )?;
    Ok(())
}

pub fn touch_root(conn: &Connection, id: &str, opened_at: i64) -> AppResult<()> {
    conn.execute(
        "UPDATE roots SET last_opened_at = ?1 WHERE id = ?2",
        params![opened_at, id],
    )?;
    Ok(())
}

pub fn save_preferences(conn: &Connection, prefs: &Preferences) -> AppResult<()> {
    let value = serde_json::to_string(prefs)?;
    conn.execute(
        "INSERT INTO preferences (key, value) VALUES ('prefs', ?1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![value],
    )?;
    Ok(())
}

pub fn load_preferences(conn: &Connection) -> AppResult<Preferences> {
    let value: Option<String> = conn
        .query_row(
            "SELECT value FROM preferences WHERE key = 'prefs'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    match value {
        Some(json) => {
            let Ok(value) = serde_json::from_str::<serde_json::Value>(&json) else {
                return Ok(Preferences::default());
            };
            let migrate_system_names = value.get("ignoreSystemNames").is_none();
            let Ok(prefs) = serde_json::from_value::<Preferences>(value) else {
                return Ok(Preferences::default());
            };
            if migrate_system_names {
                // Persist the seeded list immediately; later explicit empty or
                // partial lists are authoritative and must never be re-seeded.
                save_preferences(conn, &prefs)?;
            }
            Ok(prefs)
        }
        None => Ok(Preferences::default()),
    }
}

pub fn record_operation(
    conn: &Connection,
    operation: &crate::models::OperationRecord,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO operations (id, kind, target_path, status, detail, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            operation.id,
            operation.kind,
            operation.target_path,
            operation.status,
            operation.detail,
            operation.created_at
        ],
    )?;
    trim_operations(conn)?;
    Ok(())
}

/// Drop everything but the newest `MAX_OPERATIONS` rows.
///
/// The sub-select walks the `created_at` index, so the trim stays cheap even
/// for a table that grew unbounded in an older build. `rowid` breaks ties
/// between rows written within the same millisecond.
fn trim_operations(conn: &Connection) -> AppResult<()> {
    conn.execute(
        "DELETE FROM operations WHERE rowid NOT IN (
             SELECT rowid FROM operations ORDER BY created_at DESC, rowid DESC LIMIT ?1
         )",
        params![MAX_OPERATIONS as i64],
    )?;
    Ok(())
}

pub fn list_operations(
    conn: &Connection,
    limit: u32,
) -> AppResult<Vec<crate::models::OperationRecord>> {
    let mut stmt = conn.prepare(
        "SELECT id, kind, target_path, status, detail, created_at
         FROM operations ORDER BY created_at DESC LIMIT ?1",
    )?;
    let rows = stmt.query_map([limit.max(1)], |row| {
        Ok(crate::models::OperationRecord {
            id: row.get(0)?,
            kind: row.get(1)?,
            target_path: row.get(2)?,
            status: row.get(3)?,
            detail: row.get(4)?,
            created_at: row.get(5)?,
        })
    })?;
    let mut out = vec![];
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

#[cfg(test)]
mod preferences_tests {
    use super::*;
    use crate::models::default_system_ignore_names;

    #[test]
    fn existing_preferences_seed_system_names_once_and_preserve_user_edits() {
        let temp = tempfile::tempdir().unwrap();
        let db = open(&temp.path().join("test.db")).unwrap();
        let mut old = serde_json::to_value(Preferences::default()).unwrap();
        let obj = old.as_object_mut().unwrap();
        obj.remove("ignoreSystemNames");
        obj.insert("ignoreNames".into(), serde_json::json!(["my-folder"]));
        obj.insert("ignoreGlobs".into(), serde_json::json!(["**/generated"]));
        db.execute(
            "INSERT INTO preferences (key, value) VALUES ('prefs', ?1)",
            [old.to_string()],
        )
        .unwrap();

        let mut prefs = load_preferences(&db).unwrap();
        assert_eq!(prefs.ignore_system_names, default_system_ignore_names());
        assert_eq!(prefs.ignore_names, vec!["my-folder"]);
        assert_eq!(prefs.ignore_globs, vec!["**/generated"]);

        let persisted: String = db
            .query_row(
                "SELECT value FROM preferences WHERE key = 'prefs'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(serde_json::from_str::<serde_json::Value>(&persisted)
            .unwrap()
            .get("ignoreSystemNames")
            .is_some());

        prefs.ignore_system_names = vec!["custom-system-entry".into()];
        save_preferences(&db, &prefs).unwrap();
        assert_eq!(
            load_preferences(&db).unwrap().ignore_system_names,
            vec!["custom-system-entry"]
        );
        prefs.ignore_system_names.clear();
        save_preferences(&db, &prefs).unwrap();
        let reopened = load_preferences(&db).unwrap();
        assert!(reopened.ignore_system_names.is_empty());
        assert_eq!(reopened.ignore_names, vec!["my-folder"]);
    }
}
