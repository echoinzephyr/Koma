use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};

use crate::camera_studio::{CameraModelSpec, CameraPhotoOverride, StudioDraft};
use crate::models::{AppSettings, ColorLabel, EditRecipe, MediaAsset, PickFlag};

#[derive(Debug, Clone)]
pub struct PersistedAssetState {
    pub flag: PickFlag,
    pub rating: u8,
    pub color_label: ColorLabel,
    pub edit_recipe: Option<EditRecipe>,
}

pub enum AssetChange {
    Flag(PickFlag),
    Rating(u8),
    ColorLabel(ColorLabel),
    Recipe(Option<EditRecipe>),
}

pub struct Database {
    conn: Mutex<Connection>,
    // Keep Studio photo file operations and their metadata updates in the same order.
    pub(crate) camera_images: Mutex<()>,
}

#[derive(Debug, Clone)]
pub struct AlbumRecord {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub serial_code: String,
    pub cover_fingerprint: Option<String>,
    pub cover_cache_file: Option<String>,
    pub sort_order: i64,
    pub item_count: usize,
    pub book_style: String,
    pub cover_layout: i64,
    pub paper_tone: String,
    pub cloth_color: Option<String>,
    pub chapters_json: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlbumItemMeta {
    pub caption: Option<String>,
    pub focal_x: Option<f64>,
    pub focal_y: Option<f64>,
    pub fit_mode: Option<String>,
}

const SCHEMA_VERSION: i64 = 5;
const SCAN_METADATA_RETENTION_SECS: i64 = 30 * 24 * 60 * 60;

impl Database {
    pub fn open(path: &Path) -> Result<Self, String> {
        let conn = Connection::open(path)
            .map_err(|e| format!("Failed to open SQLite database {}: {e}", path.display()))?;
        conn.execute_batch(
            "
            PRAGMA busy_timeout = 5000;
            PRAGMA foreign_keys = ON;
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;

            CREATE TABLE IF NOT EXISTS asset_state (
                fingerprint TEXT PRIMARY KEY,
                flag TEXT NOT NULL DEFAULT 'none',
                rating INTEGER NOT NULL DEFAULT 0,
                color_label TEXT NOT NULL DEFAULT 'none',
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

            CREATE TABLE IF NOT EXISTS scan_metadata (
                root TEXT NOT NULL,
                signature TEXT NOT NULL,
                asset_json TEXT NOT NULL,
                saved_at INTEGER NOT NULL,
                PRIMARY KEY(root, signature)
            );

            CREATE INDEX IF NOT EXISTS idx_scan_metadata_saved_at
                ON scan_metadata(saved_at);

            CREATE TABLE IF NOT EXISTS custom_cameras (
                id TEXT PRIMARY KEY,
                spec_json TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS camera_overrides (
                camera_id TEXT PRIMARY KEY,
                image_path TEXT NOT NULL,
                aspect_ratio REAL NOT NULL,
                screen_quad_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS studio_drafts (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                asset_id TEXT NOT NULL,
                template_id TEXT NOT NULL,
                camera_id TEXT NOT NULL,
                state_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_studio_drafts_updated_at
                ON studio_drafts(updated_at DESC, id);

            CREATE TABLE IF NOT EXISTS albums (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                subtitle TEXT NOT NULL DEFAULT '',
                serial_code TEXT NOT NULL DEFAULT '',
                cover_fingerprint TEXT,
                cover_cache_file TEXT,
                sort_order INTEGER NOT NULL DEFAULT 0,
                book_style TEXT NOT NULL DEFAULT 'spread',
                cover_layout INTEGER NOT NULL DEFAULT 1,
                paper_tone TEXT NOT NULL DEFAULT 'warm',
                cloth_color TEXT,
                chapters_json TEXT,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS album_items (
                album_id TEXT NOT NULL,
                fingerprint TEXT NOT NULL,
                asset_json TEXT NOT NULL,
                position INTEGER NOT NULL,
                added_at INTEGER NOT NULL,
                caption TEXT,
                focal_x REAL,
                focal_y REAL,
                fit_mode TEXT,
                PRIMARY KEY (album_id, fingerprint),
                FOREIGN KEY (album_id) REFERENCES albums(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_album_items_order
                ON album_items(album_id, position ASC, added_at ASC);
            ",
        )
        .map_err(|e| format!("Failed to initialize SQLite schema: {e}"))?;

        let current_version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap_or(0);
        if current_version < 2 {
            // Migrate v0/v1 databases that lack `color_label` on `asset_state`
            let _ = conn.execute(
                "ALTER TABLE asset_state ADD COLUMN color_label TEXT NOT NULL DEFAULT 'none'",
                [],
            );
        }
        if current_version < 5 {
            // Migrate v4 databases that lack photobook metadata columns on `albums` / `album_items`
            let _ = conn.execute(
                "ALTER TABLE albums ADD COLUMN book_style TEXT NOT NULL DEFAULT 'spread'",
                [],
            );
            let _ = conn.execute(
                "ALTER TABLE albums ADD COLUMN cover_layout INTEGER NOT NULL DEFAULT 1",
                [],
            );
            let _ = conn.execute(
                "ALTER TABLE albums ADD COLUMN paper_tone TEXT NOT NULL DEFAULT 'warm'",
                [],
            );
            let _ = conn.execute("ALTER TABLE albums ADD COLUMN cloth_color TEXT", []);
            let _ = conn.execute("ALTER TABLE albums ADD COLUMN chapters_json TEXT", []);
            let _ = conn.execute("ALTER TABLE album_items ADD COLUMN caption TEXT", []);
            let _ = conn.execute("ALTER TABLE album_items ADD COLUMN focal_x REAL", []);
            let _ = conn.execute("ALTER TABLE album_items ADD COLUMN focal_y REAL", []);
            let _ = conn.execute("ALTER TABLE album_items ADD COLUMN fit_mode TEXT", []);
        }
        if current_version < SCHEMA_VERSION {
            conn.pragma_update(None, "user_version", SCHEMA_VERSION)
                .map_err(|e| format!("Failed to update SQLite schema version: {e}"))?;
        }

        let db = Self {
            conn: Mutex::new(conn),
            camera_images: Mutex::new(()),
        };
        let _ = db.prune_stale_scan_metadata(SCAN_METADATA_RETENTION_SECS);
        Ok(db)
    }

    pub fn schema_version(&self) -> Result<i64, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|e| e.to_string())
    }

    pub fn list_custom_cameras(&self) -> Result<Vec<CameraModelSpec>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT spec_json FROM custom_cameras ORDER BY created_at DESC, id")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.map(|row| {
            let json = row.map_err(|e| e.to_string())?;
            serde_json::from_str(&json).map_err(|e| e.to_string())
        })
        .collect()
    }

    pub fn upsert_custom_camera(&self, spec: &CameraModelSpec) -> Result<(), String> {
        let json = serde_json::to_string(spec).map_err(|e| e.to_string())?;
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO custom_cameras (id, spec_json, created_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(id) DO UPDATE SET spec_json = excluded.spec_json",
            params![spec.id, json, Utc::now().timestamp_millis()],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub(crate) fn get_custom_camera(&self, id: &str) -> Result<Option<CameraModelSpec>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let json = conn
            .query_row(
                "SELECT spec_json FROM custom_cameras WHERE id = ?1",
                [id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        json.map(|json| serde_json::from_str(&json).map_err(|e| e.to_string()))
            .transpose()
    }

    pub fn delete_custom_camera(&self, id: &str) -> Result<Option<String>, String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let json = tx
            .query_row(
                "SELECT spec_json FROM custom_cameras WHERE id = ?1",
                [id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let path = if let Some(json) = json {
            let spec: CameraModelSpec = serde_json::from_str(&json).map_err(|e| e.to_string())?;
            tx.execute("DELETE FROM custom_cameras WHERE id = ?1", [id])
                .map_err(|e| e.to_string())?;
            spec.custom_image_path
        } else {
            None
        };
        tx.commit().map_err(|e| e.to_string())?;
        Ok(path)
    }

    pub fn list_camera_overrides(&self) -> Result<Vec<CameraPhotoOverride>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT camera_id, image_path, aspect_ratio, screen_quad_json, updated_at
                 FROM camera_overrides ORDER BY camera_id",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get::<_, String>(3)?,
                    row.get(4)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        rows.map(|row| {
            let (camera_id, image_path, aspect_ratio, quad, updated_at) =
                row.map_err(|e| e.to_string())?;
            Ok(CameraPhotoOverride {
                camera_id,
                image_path,
                aspect_ratio,
                screen_quad: serde_json::from_str(&quad).map_err(|e| e.to_string())?,
                updated_at,
            })
        })
        .collect()
    }

    pub fn upsert_camera_override(&self, ov: &CameraPhotoOverride) -> Result<(), String> {
        let quad = serde_json::to_string(&ov.screen_quad).map_err(|e| e.to_string())?;
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO camera_overrides (camera_id, image_path, aspect_ratio, screen_quad_json, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(camera_id) DO UPDATE SET image_path = excluded.image_path,
                 aspect_ratio = excluded.aspect_ratio, screen_quad_json = excluded.screen_quad_json,
                 updated_at = excluded.updated_at",
            params![ov.camera_id, ov.image_path, ov.aspect_ratio, quad, ov.updated_at],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_camera_override(&self, camera_id: &str) -> Result<Option<String>, String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let path = tx
            .query_row(
                "DELETE FROM camera_overrides WHERE camera_id = ?1 RETURNING image_path",
                [camera_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(path)
    }

    pub fn list_studio_drafts(&self) -> Result<Vec<StudioDraft>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, asset_id, template_id, camera_id, state_json, updated_at
                 FROM studio_drafts ORDER BY updated_at DESC, id LIMIT 50",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(StudioDraft {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    asset_id: row.get(2)?,
                    template_id: row.get(3)?,
                    camera_id: row.get(4)?,
                    state_json: row.get(5)?,
                    updated_at: row.get(6)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn save_studio_draft(&self, draft: &StudioDraft) -> Result<StudioDraft, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO studio_drafts (id, name, asset_id, template_id, camera_id, state_json, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET
                 name = excluded.name, asset_id = excluded.asset_id, template_id = excluded.template_id,
                 camera_id = excluded.camera_id, state_json = excluded.state_json, updated_at = excluded.updated_at",
            params![
                draft.id,
                draft.name,
                draft.asset_id,
                draft.template_id,
                draft.camera_id,
                draft.state_json,
                draft.updated_at,
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(draft.clone())
    }

    pub fn delete_studio_draft(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM studio_drafts WHERE id = ?1", [id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Evicts stale `scan_metadata` rows older than `max_age_secs` so SQLite does not grow unbounded.
    pub fn prune_stale_scan_metadata(&self, max_age_secs: i64) -> Result<usize, String> {
        let cutoff = Utc::now().timestamp().saturating_sub(max_age_secs.max(0));
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM scan_metadata WHERE saved_at < ?1", params![cutoff])
            .map_err(|e| e.to_string())
    }

    pub fn scan_metadata(&self, root: &str) -> Result<HashMap<String, MediaAsset>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn.prepare("SELECT signature, asset_json FROM scan_metadata WHERE root = ?1")
            .map_err(|e| e.to_string())?;
        let rows = stmt.query_map([root], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?;
        Ok(rows.flatten().filter_map(|(key, data)| serde_json::from_str(&data).ok().map(|asset| (key, asset))).collect())
    }

    pub fn save_scan_metadata(&self, root: &str, items: &[(String, MediaAsset)]) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        {
            let mut stmt = tx.prepare("INSERT OR IGNORE INTO scan_metadata (root, signature, asset_json, saved_at) VALUES (?1, ?2, ?3, ?4)")
                .map_err(|e| e.to_string())?;
            let time = Utc::now().timestamp();
            for (key, asset) in items {
                let data = serde_json::to_string(asset).map_err(|e| e.to_string())?;
                stmt.execute(params![root, key, data, time]).map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())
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
                "SELECT fingerprint, flag, rating, color_label, edit_recipe_json FROM asset_state WHERE fingerprint IN ({placeholders})"
            );
            let mut stmt = conn.prepare(&sql_state).map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(rusqlite::params_from_iter(chunk.iter()), |row| {
                    let fp: String = row.get(0)?;
                    let flag_s: String = row.get(1)?;
                    let rating: u8 = row.get(2)?;
                    let color_s: String = row.get(3).unwrap_or_else(|_| "none".to_string());
                    let edit_json: Option<String> = row.get(4)?;
                    Ok((fp, flag_s, rating, color_s, edit_json))
                })
                .map_err(|e| e.to_string())?;

            for row in rows.flatten() {
                let edit_recipe = row
                    .4
                    .as_deref()
                    .and_then(|s| serde_json::from_str::<EditRecipe>(s).ok());
                states.insert(
                    row.0,
                    PersistedAssetState {
                        flag: PickFlag::from_str(&row.1),
                        rating: row.2.min(5),
                        color_label: ColorLabel::from_str(&row.3),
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
            AssetChange::ColorLabel(c) => ("color_label", Value::Text(c.as_str().into())),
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

    // A batch preview can retain a different crop and rotation per frame.
    // Commit every recipe together so a failed write leaves the selection intact.
    pub fn save_recipes(&self, recipes: &[(&str, &Option<EditRecipe>)]) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        {
            let mut stmt = tx.prepare_cached(
                "INSERT INTO asset_state(fingerprint,edit_recipe_json,updated_at) VALUES(?1,?2,?3)
                 ON CONFLICT(fingerprint) DO UPDATE SET edit_recipe_json=excluded.edit_recipe_json,
                 updated_at=excluded.updated_at",
            ).map_err(|e| e.to_string())?;
            let now = Utc::now().timestamp();
            for (key, recipe) in recipes {
                let json = recipe.as_ref().map(serde_json::to_string).transpose()
                    .map_err(|e| e.to_string())?;
                stmt.execute(params![key, json, now]).map_err(|e| e.to_string())?;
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

    // The snapshot doubles as a one-time marker. Only the desktop app migrates.
    pub fn migrate_archive_colors(&self) -> Result<(), String> {
        let mut db = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let get = |key: &str| tx.query_row(
            "SELECT value FROM kv_settings WHERE key=?1", [key], |r| r.get::<_, String>(0)
        ).optional().map_err(|e| e.to_string());
        if get("archive.colors.v1")?.is_some() { return Ok(()); }
        let mut snapshot = serde_json::Value::Null;
        if let Some(raw) = get("app_settings")? {
            let mut settings: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
            if !settings.is_object() { return Err("Invalid preferences".into()); }
            snapshot = serde_json::json!({
                "surfaceTone":settings["surfaceTone"].as_str().unwrap_or("graphite"),
                "accentTheme":settings["accentTheme"].as_str().unwrap_or("amber"),
                "customAccentColor":settings["customAccentColor"].as_str().unwrap_or("#38BDF8")
            });
            settings["surfaceTone"] = "paper".into();
            settings["accentTheme"] = "signal".into();
            tx.execute("UPDATE kv_settings SET value=?1 WHERE key='app_settings'", [settings.to_string()])
                .map_err(|e| e.to_string())?;
        }
        tx.execute("INSERT INTO kv_settings(key,value) VALUES ('archive.colors.v1',?1)", [snapshot.to_string()])
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn previous_colors(&self) -> Result<serde_json::Value, String> {
        let db = self.conn.lock().map_err(|e| e.to_string())?;
        let s: String = db.query_row("SELECT value FROM kv_settings WHERE key='archive.colors.v1'", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        serde_json::from_str(&s).map_err(|e| e.to_string())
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

    pub fn list_album_records(&self) -> Result<Vec<AlbumRecord>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT a.id, a.title, a.subtitle, a.serial_code, a.cover_fingerprint,
                        a.cover_cache_file, a.sort_order, a.created_at, a.updated_at,
                        COUNT(i.fingerprint) AS item_count,
                        a.book_style, a.cover_layout, a.paper_tone, a.cloth_color, a.chapters_json
                 FROM albums a
                 LEFT JOIN album_items i ON i.album_id = a.id
                 GROUP BY a.id
                 ORDER BY a.sort_order ASC, a.created_at ASC, a.id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(AlbumRecord {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    subtitle: row.get(2)?,
                    serial_code: row.get(3)?,
                    cover_fingerprint: row.get(4)?,
                    cover_cache_file: row.get(5)?,
                    sort_order: row.get(6)?,
                    created_at: row.get(7)?,
                    updated_at: row.get(8)?,
                    item_count: row.get::<_, i64>(9)?.max(0) as usize,
                    book_style: row.get::<_, Option<String>>(10)?.unwrap_or_else(|| "spread".into()),
                    cover_layout: row.get::<_, Option<i64>>(11)?.unwrap_or(1),
                    paper_tone: row.get::<_, Option<String>>(12)?.unwrap_or_else(|| "warm".into()),
                    cloth_color: row.get(13)?,
                    chapters_json: row.get(14)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn get_album_record(&self, album_id: &str) -> Result<Option<AlbumRecord>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT a.id, a.title, a.subtitle, a.serial_code, a.cover_fingerprint,
                    a.cover_cache_file, a.sort_order, a.created_at, a.updated_at,
                    COUNT(i.fingerprint) AS item_count,
                    a.book_style, a.cover_layout, a.paper_tone, a.cloth_color, a.chapters_json
             FROM albums a
             LEFT JOIN album_items i ON i.album_id = a.id
             WHERE a.id = ?1
             GROUP BY a.id",
            [album_id],
            |row| {
                Ok(AlbumRecord {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    subtitle: row.get(2)?,
                    serial_code: row.get(3)?,
                    cover_fingerprint: row.get(4)?,
                    cover_cache_file: row.get(5)?,
                    sort_order: row.get(6)?,
                    created_at: row.get(7)?,
                    updated_at: row.get(8)?,
                    item_count: row.get::<_, i64>(9)?.max(0) as usize,
                    book_style: row.get::<_, Option<String>>(10)?.unwrap_or_else(|| "spread".into()),
                    cover_layout: row.get::<_, Option<i64>>(11)?.unwrap_or(1),
                    paper_tone: row.get::<_, Option<String>>(12)?.unwrap_or_else(|| "warm".into()),
                    cloth_color: row.get(13)?,
                    chapters_json: row.get(14)?,
                })
            },
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    pub fn next_album_serial_number(&self) -> Result<usize, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let count: i64 = conn
            .query_row("SELECT COUNT(1) FROM albums", [], |row| row.get(0))
            .unwrap_or(0);
        Ok((count.max(0) as usize) + 1)
    }

    pub fn create_album_record(
        &self,
        id: &str,
        title: &str,
        subtitle: &str,
        serial_code: &str,
        cover_fingerprint: Option<&str>,
        cover_cache_file: Option<&str>,
        assets: &[MediaAsset],
    ) -> Result<AlbumRecord, String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let now = Utc::now().timestamp_millis();
        let next_order: i64 = tx
            .query_row(
                "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM albums",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);
        tx.execute(
            "INSERT INTO albums (id, title, subtitle, serial_code, cover_fingerprint, cover_cache_file, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                id,
                title,
                subtitle,
                serial_code,
                cover_fingerprint,
                cover_cache_file,
                next_order,
                now,
                now,
            ],
        )
        .map_err(|e| e.to_string())?;

        let mut inserted = 0usize;
        {
            let mut stmt = tx
                .prepare(
                    "INSERT OR IGNORE INTO album_items (album_id, fingerprint, asset_json, position, added_at)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                )
                .map_err(|e| e.to_string())?;
            for (idx, asset) in assets.iter().enumerate() {
                let mut clean = asset.clone();
                clean.offline = false;
                let json = serde_json::to_string(&clean).map_err(|e| e.to_string())?;
                let changed = stmt
                    .execute(params![id, asset.fingerprint, json, idx as i64, now])
                    .map_err(|e| e.to_string())?;
                inserted += changed;
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(AlbumRecord {
            id: id.to_string(),
            title: title.to_string(),
            subtitle: subtitle.to_string(),
            serial_code: serial_code.to_string(),
            cover_fingerprint: cover_fingerprint.map(str::to_string),
            cover_cache_file: cover_cache_file.map(str::to_string),
            sort_order: next_order,
            item_count: inserted,
            book_style: "spread".to_string(),
            cover_layout: 1,
            paper_tone: "warm".to_string(),
            cloth_color: None,
            chapters_json: None,
            created_at: now,
            updated_at: now,
        })
    }

    pub fn update_album_record(
        &self,
        album_id: &str,
        title: Option<&str>,
        subtitle: Option<&str>,
        cover_fingerprint: Option<Option<&str>>,
        cover_cache_file: Option<Option<&str>>,
    ) -> Result<AlbumRecord, String> {
        let now = Utc::now().timestamp_millis();
        {
            let conn = self.conn.lock().map_err(|e| e.to_string())?;
            let existing = conn
                .query_row(
                    "SELECT title, subtitle, cover_fingerprint, cover_cache_file FROM albums WHERE id = ?1",
                    [album_id],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, Option<String>>(2)?,
                            row.get::<_, Option<String>>(3)?,
                        ))
                    },
                )
                .optional()
                .map_err(|e| e.to_string())?
                .ok_or_else(|| format!("影集不存在: {album_id}"))?;

            let next_title = title.unwrap_or(&existing.0);
            let next_subtitle = subtitle.unwrap_or(&existing.1);
            let next_cover_fp = match cover_fingerprint {
                Some(v) => v.map(str::to_string),
                None => existing.2,
            };
            let next_cover_file = match cover_cache_file {
                Some(v) => v.map(str::to_string),
                None => existing.3,
            };

            conn.execute(
                "UPDATE albums SET title = ?2, subtitle = ?3, cover_fingerprint = ?4, cover_cache_file = ?5, updated_at = ?6
                 WHERE id = ?1",
                params![
                    album_id,
                    next_title,
                    next_subtitle,
                    next_cover_fp,
                    next_cover_file,
                    now,
                ],
            )
            .map_err(|e| e.to_string())?;
        }
        self.get_album_record(album_id)?
            .ok_or_else(|| format!("影集不存在: {album_id}"))
    }

    pub fn delete_album_record(&self, album_id: &str) -> Result<Option<String>, String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let cover_file: Option<String> = tx
            .query_row(
                "SELECT cover_cache_file FROM albums WHERE id = ?1",
                [album_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .flatten();
        tx.execute("DELETE FROM album_items WHERE album_id = ?1", [album_id])
            .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM albums WHERE id = ?1", [album_id])
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(cover_file)
    }

    pub fn reorder_albums(&self, album_ids: &[String]) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let mut stmt = tx
            .prepare("UPDATE albums SET sort_order = ?2 WHERE id = ?1")
            .map_err(|e| e.to_string())?;
        for (idx, id) in album_ids.iter().enumerate() {
            stmt.execute(params![id, idx as i64])
                .map_err(|e| e.to_string())?;
        }
        drop(stmt);
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn add_album_items(&self, album_id: &str, assets: &[MediaAsset]) -> Result<usize, String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let exists: i64 = tx
            .query_row(
                "SELECT COUNT(1) FROM albums WHERE id = ?1",
                [album_id],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        if exists == 0 {
            return Err(format!("影集不存在: {album_id}"));
        }
        let mut next_pos: i64 = tx
            .query_row(
                "SELECT COALESCE(MAX(position) + 1, 0) FROM album_items WHERE album_id = ?1",
                [album_id],
                |row| row.get(0),
            )
            .unwrap_or(0);
        let now = Utc::now().timestamp_millis();
        let mut added = 0usize;
        {
            let mut stmt = tx
                .prepare(
                    "INSERT OR IGNORE INTO album_items (album_id, fingerprint, asset_json, position, added_at)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                )
                .map_err(|e| e.to_string())?;
            for asset in assets {
                let mut clean = asset.clone();
                clean.offline = false;
                let json = serde_json::to_string(&clean).map_err(|e| e.to_string())?;
                let changed = stmt
                    .execute(params![album_id, asset.fingerprint, json, next_pos, now])
                    .map_err(|e| e.to_string())?;
                if changed > 0 {
                    added += changed;
                    next_pos += 1;
                }
            }
        }
        tx.execute(
            "UPDATE albums SET updated_at = ?2 WHERE id = ?1",
            params![album_id, now],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(added)
    }

    pub fn remove_album_items(
        &self,
        album_id: &str,
        fingerprints: &[String],
    ) -> Result<usize, String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let mut removed = 0usize;
        {
            let mut stmt = tx
                .prepare("DELETE FROM album_items WHERE album_id = ?1 AND fingerprint = ?2")
                .map_err(|e| e.to_string())?;
            for fp in fingerprints {
                removed += stmt
                    .execute(params![album_id, fp])
                    .map_err(|e| e.to_string())?;
            }
        }
        let now = Utc::now().timestamp_millis();
        tx.execute(
            "UPDATE albums SET updated_at = ?2 WHERE id = ?1",
            params![album_id, now],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(removed)
    }

    pub fn load_album_items(&self, album_id: &str) -> Result<Vec<MediaAsset>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT asset_json FROM album_items
                 WHERE album_id = ?1
                 ORDER BY position ASC, added_at ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([album_id], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            let json = row.map_err(|e| e.to_string())?;
            if let Ok(asset) = serde_json::from_str::<MediaAsset>(&json) {
                out.push(asset);
            }
        }
        Ok(out)
    }

    pub fn update_album_book_prefs(
        &self,
        album_id: &str,
        book_style: Option<&str>,
        cover_layout: Option<i64>,
        paper_tone: Option<&str>,
        cloth_color: Option<Option<&str>>,
        chapters_json: Option<Option<&str>>,
    ) -> Result<AlbumRecord, String> {
        let now = Utc::now().timestamp_millis();
        {
            let conn = self.conn.lock().map_err(|e| e.to_string())?;
            let existing = conn
                .query_row(
                    "SELECT book_style, cover_layout, paper_tone, cloth_color, chapters_json FROM albums WHERE id = ?1",
                    [album_id],
                    |row| {
                        Ok((
                            row.get::<_, Option<String>>(0)?.unwrap_or_else(|| "spread".into()),
                            row.get::<_, Option<i64>>(1)?.unwrap_or(1),
                            row.get::<_, Option<String>>(2)?.unwrap_or_else(|| "warm".into()),
                            row.get::<_, Option<String>>(3)?,
                            row.get::<_, Option<String>>(4)?,
                        ))
                    },
                )
                .optional()
                .map_err(|e| e.to_string())?
                .ok_or_else(|| format!("影集不存在: {album_id}"))?;

            let next_style = book_style.unwrap_or(&existing.0);
            let next_layout = cover_layout.unwrap_or(existing.1).clamp(1, 4);
            let next_paper = paper_tone.unwrap_or(&existing.2);
            let next_cloth = match cloth_color {
                Some(v) => v.map(str::to_string),
                None => existing.3,
            };
            let next_chapters = match chapters_json {
                Some(v) => v.map(str::to_string),
                None => existing.4,
            };

            conn.execute(
                "UPDATE albums
                 SET book_style = ?2, cover_layout = ?3, paper_tone = ?4, cloth_color = ?5, chapters_json = ?6, updated_at = ?7
                 WHERE id = ?1",
                params![
                    album_id,
                    next_style,
                    next_layout,
                    next_paper,
                    next_cloth,
                    next_chapters,
                    now,
                ],
            )
            .map_err(|e| e.to_string())?;
        }
        self.get_album_record(album_id)?
            .ok_or_else(|| format!("影集不存在: {album_id}"))
    }

    pub fn reorder_album_items(
        &self,
        album_id: &str,
        fingerprints: &[String],
    ) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        {
            let mut stmt = tx
                .prepare(
                    "UPDATE album_items SET position = ?3
                     WHERE album_id = ?1 AND fingerprint = ?2",
                )
                .map_err(|e| e.to_string())?;
            for (idx, fp) in fingerprints.iter().enumerate() {
                stmt.execute(params![album_id, fp, idx as i64])
                    .map_err(|e| e.to_string())?;
            }
        }
        let now = Utc::now().timestamp_millis();
        tx.execute(
            "UPDATE albums SET updated_at = ?2 WHERE id = ?1",
            params![album_id, now],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn load_album_item_metas(
        &self,
        album_id: &str,
    ) -> Result<HashMap<String, AlbumItemMeta>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT fingerprint, caption, focal_x, focal_y, fit_mode
                 FROM album_items
                 WHERE album_id = ?1",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([album_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    AlbumItemMeta {
                        caption: row.get(1)?,
                        focal_x: row.get(2)?,
                        focal_y: row.get(3)?,
                        fit_mode: row.get(4)?,
                    },
                ))
            })
            .map_err(|e| e.to_string())?;
        let mut out = HashMap::new();
        for row in rows {
            let (fp, meta) = row.map_err(|e| e.to_string())?;
            if meta.caption.is_some()
                || meta.focal_x.is_some()
                || meta.focal_y.is_some()
                || meta.fit_mode.is_some()
            {
                out.insert(fp, meta);
            }
        }
        Ok(out)
    }

    pub fn update_album_item_meta(
        &self,
        album_id: &str,
        fingerprint: &str,
        caption: Option<Option<&str>>,
        focal_x: Option<Option<f64>>,
        focal_y: Option<Option<f64>>,
        fit_mode: Option<Option<&str>>,
    ) -> Result<AlbumItemMeta, String> {
        let now = Utc::now().timestamp_millis();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let existing = conn
            .query_row(
                "SELECT caption, focal_x, focal_y, fit_mode
                 FROM album_items
                 WHERE album_id = ?1 AND fingerprint = ?2",
                params![album_id, fingerprint],
                |row| {
                    Ok(AlbumItemMeta {
                        caption: row.get(0)?,
                        focal_x: row.get(1)?,
                        focal_y: row.get(2)?,
                        fit_mode: row.get(3)?,
                    })
                },
            )
            .optional()
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("影集条目不存在: {album_id}/{fingerprint}"))?;

        let next = AlbumItemMeta {
            caption: match caption {
                Some(v) => v.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string),
                None => existing.caption,
            },
            focal_x: match focal_x {
                Some(v) => v.map(|x| x.clamp(0.0, 100.0)),
                None => existing.focal_x,
            },
            focal_y: match focal_y {
                Some(v) => v.map(|y| y.clamp(0.0, 100.0)),
                None => existing.focal_y,
            },
            fit_mode: match fit_mode {
                Some(v) => v.map(str::to_string),
                None => existing.fit_mode,
            },
        };

        conn.execute(
            "UPDATE album_items
             SET caption = ?3, focal_x = ?4, focal_y = ?5, fit_mode = ?6
             WHERE album_id = ?1 AND fingerprint = ?2",
            params![
                album_id,
                fingerprint,
                next.caption,
                next.focal_x,
                next.focal_y,
                next.fit_mode,
            ],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE albums SET updated_at = ?2 WHERE id = ?1",
            params![album_id, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(next)
    }

    pub fn lookup_latest_exported_paths(
        &self,
        fingerprints: &[String],
    ) -> Result<HashMap<String, Vec<String>>, String> {
        let mut map: HashMap<String, Vec<String>> = HashMap::new();
        if fingerprints.is_empty() {
            return Ok(map);
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        for chunk in fingerprints.chunks(400) {
            let placeholders = vec!["?"; chunk.len()].join(",");
            let sql = format!(
                "SELECT fingerprint, target_path FROM export_history
                 WHERE fingerprint IN ({placeholders})
                 ORDER BY exported_at DESC, id DESC"
            );
            let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(rusqlite::params_from_iter(chunk.iter()), |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                })
                .map_err(|e| e.to_string())?;
            for row in rows {
                let (fp, target) = row.map_err(|e| e.to_string())?;
                let list = map.entry(fp).or_default();
                if !list.iter().any(|existing| existing.eq_ignore_ascii_case(&target)) {
                    list.push(target);
                }
            }
        }
        Ok(map)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    #[test]
    fn legacy_settings_json_deserializes_with_defaults() {
        let legacy = r#"{"defaultExportDir":"D:/Out","creativeOutputDir":"D:/Frames","creativeDefaultFormat":"png","creativeDefaultQuality":90,"externalEditorPath":"","autoAdvanceOnFlag":false,"recentFolders":["E:/"],"cacheLimitMb":1024}"#;
        let parsed: AppSettings = serde_json::from_str(legacy).unwrap();
        assert_eq!(parsed.default_export_dir, "D:/Out");
        assert!(!parsed.auto_advance_on_flag);
        assert_eq!(parsed.cache_limit_mb, 1024);
        assert_eq!(parsed.thumb_fit, "contain");
        assert_eq!(parsed.default_sort_mode, "timeDesc");
        assert_eq!(parsed.loupe_wheel_action, "zoom");
        assert_eq!(parsed.share_jpeg_quality, 92);
        assert_eq!(parsed.frame_output_dir, "D:/Frames");
        assert_eq!(parsed.custom_accent_color, "#38BDF8");
        assert_eq!(parsed.focus_peaking_color, "lime");
        assert!(parsed.default_inspector_open);
        assert!(parsed.show_loupe_exif_bar);
        assert!(!parsed.default_hide_rejected);
        assert_eq!(parsed.frame_default_format, "png");
        assert_eq!(parsed.frame_default_quality, 90);
        assert_eq!(parsed.default_export_mode, "rawAndJpg");
        assert!(parsed.default_include_xmp);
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

    #[test]
    fn tracks_schema_version_and_prunes_stale_scan_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(&dir.path().join("hygiene.sqlite")).unwrap();
        assert_eq!(db.schema_version().unwrap(), SCHEMA_VERSION);

        {
            let conn = db.conn.lock().unwrap();
            let old_ts = Utc::now().timestamp() - 40 * 24 * 60 * 60;
            let fresh_ts = Utc::now().timestamp();
            conn.execute(
                "INSERT INTO scan_metadata (root, signature, asset_json, saved_at) VALUES (?1, ?2, ?3, ?4)",
                params!["E:/old", "sig_old", "{}", old_ts],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO scan_metadata (root, signature, asset_json, saved_at) VALUES (?1, ?2, ?3, ?4)",
                params!["E:/new", "sig_new", "{}", fresh_ts],
            )
            .unwrap();
        }

        let removed = db.prune_stale_scan_metadata(30 * 24 * 60 * 60).unwrap();
        assert_eq!(removed, 1);

        let remaining: i64 = db
            .conn
            .lock()
            .unwrap()
            .query_row("SELECT COUNT(1) FROM scan_metadata", [], |row| row.get(0))
            .unwrap();
        assert_eq!(remaining, 1);
    }

    #[test]
    fn migrates_v4_albums_and_persists_photobook_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("legacy_v4.sqlite");
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "
                PRAGMA user_version = 4;
                CREATE TABLE albums (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    subtitle TEXT NOT NULL DEFAULT '',
                    serial_code TEXT NOT NULL DEFAULT '',
                    cover_fingerprint TEXT,
                    cover_cache_file TEXT,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE TABLE album_items (
                    album_id TEXT NOT NULL,
                    fingerprint TEXT NOT NULL,
                    asset_json TEXT NOT NULL,
                    position INTEGER NOT NULL,
                    added_at INTEGER NOT NULL,
                    PRIMARY KEY (album_id, fingerprint)
                );
                INSERT INTO albums (id, title, subtitle, serial_code, sort_order, created_at, updated_at)
                VALUES ('alb_v4', '旧影集', '2026', 'KM-0001', 0, 100, 100);
                ",
            )
            .unwrap();
        }

        let db = Database::open(&db_path).unwrap();
        assert_eq!(db.schema_version().unwrap(), 5);
        let rec = db.get_album_record("alb_v4").unwrap().unwrap();
        assert_eq!(rec.book_style, "spread");
        assert_eq!(rec.cover_layout, 1);
        assert_eq!(rec.paper_tone, "warm");

        let updated = db
            .update_album_book_prefs(
                "alb_v4",
                Some("hardcover"),
                Some(4),
                Some("dark"),
                Some(Some("#52453b")),
                Some(Some(r#"{"1":"海岸"}"#)),
            )
            .unwrap();
        assert_eq!(updated.book_style, "hardcover");
        assert_eq!(updated.cover_layout, 4);
        assert_eq!(updated.paper_tone, "dark");
        assert_eq!(updated.cloth_color.as_deref(), Some("#52453b"));
        assert_eq!(updated.chapters_json.as_deref(), Some(r#"{"1":"海岸"}"#));

        // Reorder & item meta persistence
        let a1 = MediaAsset {
            id: "1".into(),
            fingerprint: "fp_a".into(),
            stem: "DSC0001".into(),
            folder: "D:/".into(),
            kind: crate::models::AssetKind::JpgOnly,
            raw_path: None,
            jpg_path: Some("D:/DSC0001.JPG".into()),
            hif_path: None,
            video_path: None,
            sidecar_xml: None,
            raw_size_bytes: 0,
            jpg_size_bytes: 100,
            total_size_bytes: 100,
            captured_at: "2026-07-05T18:00:00".into(),
            date_group: "2026-07-05".into(),
            exif: crate::models::ExifSummary::default(),
            flag: PickFlag::Picked,
            rating: 0,
            color_label: ColorLabel::None,
            edit_recipe: None,
            exported_before: false,
            offline: false,
        };
        let mut a2 = a1.clone();
        a2.id = "2".into();
        a2.fingerprint = "fp_b".into();
        a2.stem = "DSC0002".into();

        db.add_album_items("alb_v4", &[a1, a2]).unwrap();
        db.reorder_album_items("alb_v4", &["fp_b".into(), "fp_a".into()])
            .unwrap();
        let items = db.load_album_items("alb_v4").unwrap();
        assert_eq!(items[0].fingerprint, "fp_b");
        assert_eq!(items[1].fingerprint, "fp_a");

        db.update_album_item_meta(
            "alb_v4",
            "fp_b",
            Some(Some("江之电")),
            Some(Some(35.0)),
            Some(Some(42.0)),
            Some(Some("contain")),
        )
        .unwrap();
        let metas = db.load_album_item_metas("alb_v4").unwrap();
        let meta = metas.get("fp_b").unwrap();
        assert_eq!(meta.caption.as_deref(), Some("江之电"));
        assert_eq!(meta.focal_x, Some(35.0));
        assert_eq!(meta.fit_mode.as_deref(), Some("contain"));
    }
}
