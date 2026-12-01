use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;

use chrono::Utc;
use rusqlite::{params, Connection};

use crate::models::{AppSettings, CreativeOutputRecord, EditRecipe, PickFlag};

#[derive(Debug, Clone)]
pub struct PersistedAssetState {
    pub flag: PickFlag,
    pub rating: u8,
    pub edit_recipe: Option<EditRecipe>,
}

pub enum AssetChange {
    Flag(PickFlag),
    Rating(u8),
    Recipe(Option<EditRecipe>),
}

pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, String> {
        let conn = Connection::open(path)
            .map_err(|e| format!("Failed to open SQLite database {}: {e}", path.display()))?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA busy_timeout = 5000;

            CREATE TABLE IF NOT EXISTS asset_state (
                fingerprint TEXT PRIMARY KEY,
                flag TEXT NOT NULL DEFAULT 'none',
                rating INTEGER NOT NULL DEFAULT 0,
                edit_recipe_json TEXT,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS export_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                fingerprint TEXT NOT NULL,
                source_path TEXT NOT NULL,
                target_path TEXT NOT NULL,
                export_mode TEXT NOT NULL,
                exported_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_export_history_fp
                ON export_history(fingerprint);

            CREATE TABLE IF NOT EXISTS kv_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS creative_outputs (
                id TEXT PRIMARY KEY,
                output_path TEXT NOT NULL UNIQUE,
                mode TEXT NOT NULL,
                source_root TEXT NOT NULL,
                source_stems TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_creative_outputs_root
                ON creative_outputs(source_root);
            ",
        )
        .map_err(|e| format!("Failed to initialize SQLite schema: {e}"))?;

        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn load_asset_states(
        &self,
        fingerprints: &[String],
    ) -> Result<(HashMap<String, PersistedAssetState>, HashSet<String>), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut states = HashMap::new();
        let mut exported = HashSet::new();

        if fingerprints.is_empty() {
            return Ok((states, exported));
        }

        // Load all known rows in chunks of 400 to avoid SQLite parameter limit
        for chunk in fingerprints.chunks(400) {
            let placeholders = vec!["?"; chunk.len()].join(",");

            let sql_state = format!(
                "SELECT fingerprint, flag, rating, edit_recipe_json FROM asset_state WHERE fingerprint IN ({placeholders})"
            );
            let mut stmt = conn.prepare(&sql_state).map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(rusqlite::params_from_iter(chunk.iter()), |row| {
                    let fp: String = row.get(0)?;
                    let flag_s: String = row.get(1)?;
                    let rating: u8 = row.get(2)?;
                    let edit_json: Option<String> = row.get(3)?;
                    Ok((fp, flag_s, rating, edit_json))
                })
                .map_err(|e| e.to_string())?;

            for row in rows.flatten() {
                let edit_recipe = row
                    .3
                    .as_deref()
                    .and_then(|s| serde_json::from_str::<EditRecipe>(s).ok());
                states.insert(
                    row.0,
                    PersistedAssetState {
                        flag: PickFlag::from_str(&row.1),
                        rating: row.2.min(5),
                        edit_recipe,
                    },
                );
            }

            let sql_exp = format!(
                "SELECT DISTINCT fingerprint FROM export_history WHERE fingerprint IN ({placeholders})"
            );
            let mut stmt_exp = conn.prepare(&sql_exp).map_err(|e| e.to_string())?;
            let exp_rows = stmt_exp
                .query_map(rusqlite::params_from_iter(chunk.iter()), |row| {
                    row.get::<_, String>(0)
                })
                .map_err(|e| e.to_string())?;
            for fp in exp_rows.flatten() {
                exported.insert(fp);
            }
        }

        Ok((states, exported))
    }

    pub fn update_assets(&self, keys: &[String], change: &AssetChange) -> Result<(), String> {
        use rusqlite::types::Value;
        let (column, value) = match change {
            AssetChange::Flag(f) => ("flag", Value::Text(f.as_str().into())),
            AssetChange::Rating(r) => ("rating", Value::Integer(i64::from((*r).min(5)))),
            AssetChange::Recipe(r) => (
                "edit_recipe_json",
                match r {
                    Some(r) => Value::Text(serde_json::to_string(r).map_err(|e| e.to_string())?),
                    None => Value::Null,
                },
            ),
        };
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let sql=format!("INSERT INTO asset_state(fingerprint,{column},updated_at) VALUES(?1,?2,?3) ON CONFLICT(fingerprint) DO UPDATE SET {column}=excluded.{column},updated_at=excluded.updated_at");
        {
            let mut stmt = tx.prepare_cached(&sql).map_err(|e| e.to_string())?;
            let now = Utc::now().timestamp();
            for key in keys {
                stmt.execute(params![key, value, now])
                    .map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn record_outputs<'a>(
        &self,
        fingerprint: &str,
        mode: &str,
        outputs: impl Iterator<Item = (&'a str, &'a Path)>,
    ) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        {
            let mut stmt=tx.prepare_cached("INSERT INTO export_history(fingerprint,source_path,target_path,export_mode,exported_at) VALUES(?1,?2,?3,?4,?5)").map_err(|e|e.to_string())?;
            let now = Utc::now().timestamp();
            for (src, dst) in outputs {
                stmt.execute(params![fingerprint, src, dst.to_string_lossy(), mode, now])
                    .map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())
    }
    pub fn has_exported(&self, fingerprint: &str) -> Result<bool, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let count: i64 = conn
            .query_row(
                "SELECT COUNT(1) FROM export_history WHERE fingerprint = ?1",
                params![fingerprint],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        Ok(count > 0)
    }

    pub fn get_settings(&self) -> Result<AppSettings, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let res: Result<String, _> = conn.query_row(
            "SELECT value FROM kv_settings WHERE key = 'app_settings'",
            [],
            |row| row.get(0),
        );
        match res {
            Ok(json) => Ok(serde_json::from_str(&json).unwrap_or_default()),
            Err(_) => Ok(AppSettings::default()),
        }
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let json = serde_json::to_string(settings).map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO kv_settings (key, value) VALUES ('app_settings', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![json],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn push_recent_folder(&self, folder: &str) -> Result<AppSettings, String> {
        let mut settings = self.get_settings()?;
        settings
            .recent_folders
            .retain(|f| !f.eq_ignore_ascii_case(folder));
        settings.recent_folders.insert(0, folder.to_string());
        settings.recent_folders.truncate(8);
        self.save_settings(&settings)?;
        Ok(settings)
    }

    pub fn clear_recent_folders(&self) -> Result<AppSettings, String> {
        let mut settings = self.get_settings()?;
        settings.recent_folders.clear();
        self.save_settings(&settings)?;
        Ok(settings)
    }

    pub fn clear_export_history(&self) -> Result<usize, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let deleted = conn
            .execute("DELETE FROM export_history", [])
            .map_err(|e| e.to_string())?;
        Ok(deleted)
    }

    pub fn reset_settings(&self) -> Result<AppSettings, String> {
        let defaults = AppSettings::default();
        self.save_settings(&defaults)?;
        Ok(defaults)
    }

    pub fn insert_creative_output(&self, rec: &CreativeOutputRecord) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO creative_outputs (id, output_path, mode, source_root, source_stems, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(output_path) DO UPDATE SET
               id = excluded.id,
               mode = excluded.mode,
               source_root = excluded.source_root,
               source_stems = excluded.source_stems,
               created_at = excluded.created_at",
            params![
                rec.id,
                rec.output_path,
                rec.mode,
                rec.source_root,
                rec.source_stems,
                rec.created_at
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_creative_outputs(
        &self,
        source_root: Option<&str>,
    ) -> Result<Vec<CreativeOutputRecord>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        if let Some(root) = source_root {
            let norm = normalize_root_key(root);
            let mut stmt = conn
                .prepare(
                    "SELECT id, output_path, mode, source_root, source_stems, created_at
                     FROM creative_outputs
                     ORDER BY created_at DESC",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |row| {
                    Ok(CreativeOutputRecord {
                        id: row.get(0)?,
                        output_path: row.get(1)?,
                        mode: row.get(2)?,
                        source_root: row.get(3)?,
                        source_stems: row.get(4)?,
                        created_at: row.get(5)?,
                    })
                })
                .map_err(|e| e.to_string())?;
            for row in rows.flatten() {
                if normalize_root_key(&row.source_root) == norm {
                    out.push(row);
                }
            }
        } else {
            let mut stmt = conn
                .prepare(
                    "SELECT id, output_path, mode, source_root, source_stems, created_at
                     FROM creative_outputs
                     ORDER BY created_at DESC",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |row| {
                    Ok(CreativeOutputRecord {
                        id: row.get(0)?,
                        output_path: row.get(1)?,
                        mode: row.get(2)?,
                        source_root: row.get(3)?,
                        source_stems: row.get(4)?,
                        created_at: row.get(5)?,
                    })
                })
                .map_err(|e| e.to_string())?;
            for row in rows.flatten() {
                out.push(row);
            }
        }
        Ok(out)
    }

    pub fn delete_creative_output(&self, id: &str) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let path: Option<String> = conn
            .query_row(
                "SELECT output_path FROM creative_outputs WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .ok();
        conn.execute("DELETE FROM creative_outputs WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(path)
    }
}

fn normalize_root_key(path: &str) -> String {
    path.trim()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    #[test]
    fn legacy_settings_json_deserializes_with_defaults() {
        let legacy = r#"{"defaultExportDir":"D:/Out","externalEditorPath":"","autoAdvanceOnFlag":false,"recentFolders":["E:/"],"cacheLimitMb":1024}"#;
        let parsed: AppSettings = serde_json::from_str(legacy).unwrap();
        assert_eq!(parsed.default_export_dir, "D:/Out");
        assert!(!parsed.auto_advance_on_flag);
        assert_eq!(parsed.cache_limit_mb, 1024);
        assert_eq!(parsed.thumb_fit, "contain");
        assert_eq!(parsed.default_sort_mode, "timeDesc");
        assert_eq!(parsed.loupe_wheel_action, "zoom");
        assert_eq!(parsed.share_jpeg_quality, 92);
        assert_eq!(parsed.creative_output_dir, "");
    }

    #[test]
    fn creative_outputs_sqlite_roundtrip() {
        let root = tempfile::tempdir().unwrap();
        let db = Database::open(&root.path().join("creative.sqlite")).unwrap();
        let rec = CreativeOutputRecord {
            id: "cr_1".into(),
            output_path: "D:\\Creations\\Koma_重曝_1.jpg".into(),
            mode: "doubleExposure".into(),
            source_root: "E:\\".into(),
            source_stems: "DSC00001, DSC00002".into(),
            created_at: 1700000000,
        };
        db.insert_creative_output(&rec).unwrap();
        let list = db.list_creative_outputs(Some("e:/")).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].mode, "doubleExposure");

        let removed = db.delete_creative_output("cr_1").unwrap();
        assert_eq!(removed.as_deref(), Some("D:\\Creations\\Koma_重曝_1.jpg"));
        assert!(db.list_creative_outputs(None).unwrap().is_empty());
    }

    #[test]
    fn batch_failure_rolls_back_all_ratings() {
        let root = tempfile::tempdir().unwrap();
        let db = Database::open(&root.path().join("batch.sqlite")).unwrap();
        db.conn.lock().unwrap().execute_batch("CREATE TRIGGER fail_one BEFORE INSERT ON asset_state WHEN NEW.fingerprint='bad' BEGIN SELECT RAISE(ABORT,'test failure'); END;").unwrap();
        let keys = vec!["good".into(), "bad".into()];
        assert!(db.update_assets(&keys, &AssetChange::Rating(5)).is_err());
        assert!(db.load_asset_states(&keys).unwrap().0.is_empty());
    }
    #[test]
    #[ignore = "local performance comparison"]
    fn compare_1000_rating_updates() {
        let root = tempfile::tempdir().unwrap();
        let keys: Vec<_> = (0..1000).map(|i| format!("img{i}")).collect();
        for batch in [false, true] {
            let db = Database::open(&root.path().join(format!("{batch}.sqlite"))).unwrap();
            let start = std::time::Instant::now();
            if batch {
                db.update_assets(&keys, &AssetChange::Rating(4)).unwrap()
            } else {
                for key in &keys {
                    db.update_assets(std::slice::from_ref(key), &AssetChange::Rating(4))
                        .unwrap()
                }
            }
            println!("1000 ratings batch={batch}: {:?}", start.elapsed());
            assert_eq!(db.load_asset_states(&keys).unwrap().0.len(), 1000);
        }
    }
    #[test]
    fn sqlite_roundtrip_state_and_export_history() {
        let tmp = env::temp_dir().join(format!(
            "photoview_db_test_{}.sqlite",
            Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let db = Database::open(&tmp).unwrap();
        let fp = "fp_dsc01234";

        db.update_assets(&[fp.into()], &AssetChange::Flag(PickFlag::Picked))
            .unwrap();
        db.update_assets(&[fp.into()], &AssetChange::Rating(5))
            .unwrap();
        let recipe = EditRecipe {
            exposure: 0.75,
            temperature: 12.0,
            ..Default::default()
        };
        db.update_assets(&[fp.into()], &AssetChange::Recipe(Some(recipe)))
            .unwrap();
        assert!(!db.has_exported(fp).unwrap());

        db.record_outputs(
            fp,
            "rawAndJpg",
            std::iter::once(("E:/DCIM/DSC01234.ARW", Path::new("D:/Export/DSC01234.ARW"))),
        )
        .unwrap();
        assert!(db.has_exported(fp).unwrap());

        let (states, exported) = db.load_asset_states(&[fp.to_string()]).unwrap();
        let st = states.get(fp).unwrap();
        assert_eq!(st.flag, PickFlag::Picked);
        assert_eq!(st.rating, 5);
        assert_eq!(st.edit_recipe.as_ref().unwrap().exposure, 0.75);
        assert!(exported.contains(fp));

        drop(db);
        let _ = std::fs::remove_file(tmp);
    }
}
