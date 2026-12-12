use crate::{
    commands::AppState,
    models::{AssetKind, MediaAsset, PickFlag},
};
use chrono::{DateTime, NaiveDateTime};
use serde::Serialize;
use std::collections::HashMap;

#[derive(Serialize)]
pub struct Stack {
    ids: Vec<String>,
    cover: String,
}

fn time(s: &str) -> Option<i64> {
    if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
        return Some(dt.timestamp_millis());
    }
    ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%d %H:%M:%S%.f"]
        .iter()
        .find_map(|fmt| {
            NaiveDateTime::parse_from_str(s, fmt)
                .ok()
                .map(|dt| dt.and_utc().timestamp_millis())
        })
}

fn groups(ids: &[String], assets: &HashMap<String, MediaAsset>) -> Vec<Stack> {
    let mut stacks = vec![];
    let mut start = 0;
    while start < ids.len() {
        let Some(first) = assets.get(&ids[start]) else {
            start += 1;
            continue;
        };
        let mut end = start + 1;
        let mut prev = time(&first.captured_at);
        let score = |a: &MediaAsset| {
            let flag = match a.flag {
                PickFlag::Picked => 100,
                PickFlag::Rejected => -10,
                _ => 0,
            };
            flag + i32::from(a.rating) * 10
        };
        let mut best = first;
        while first.kind != AssetKind::Video && end < ids.len() {
            let Some(next) = assets.get(&ids[end]) else {
                break;
            };
            let t = time(&next.captured_at);
            if next.kind == AssetKind::Video
                || next.date_group != first.date_group
                || next.exif.camera_model != first.exif.camera_model
                || !prev.zip(t).is_some_and(|(p, n)| p.abs_diff(n) <= 1500)
            {
                break;
            }
            if score(next) > score(best) {
                best = next
            }
            prev = t;
            end += 1;
        }
        if end - start > 1 {
            stacks.push(Stack {
                ids: ids[start..end].to_vec(),
                cover: best.id.clone(),
            })
        }
        start = end;
    }
    stacks
}
#[tauri::command]
pub async fn burst_groups(
    ids: Vec<String>,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<Stack>, String> {
    let registry = state.registry.clone();
    let epoch = registry.epoch();
    tokio::task::spawn_blocking(move || {
        let assets = registry.assets.read().map_err(|e| e.to_string())?;
        let result = groups(&ids, &assets);
        if epoch != registry.epoch() {
            return Err("图库已切换".into());
        }
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn same_camera_consecutive_times_and_stable_cover() {
        let mut assets = HashMap::new();
        let mut ids = vec![];
        for (i, t) in [
            "00.000", "00.400", "01.100", "02.600", "03.400", "03.500", "03.800", "08.100",
        ]
        .iter()
        .enumerate()
        {
            let mut a = crate::camera_studio::tests::source_asset(
                Some(std::path::Path::new("p.jpg")),
                None,
            );
            a.id = i.to_string();
            a.captured_at = format!("2026-12-06T10:00:{t}");
            if i == 1 {
                a.flag = PickFlag::Picked
            }
            if i == 2 {
                a.rating = 5
            }
            if i == 4 {
                a.exif.camera_model = Some("Other".into())
            }
            if i == 5 {
                a.kind = AssetKind::Video
            }
            ids.push(a.id.clone());
            assets.insert(a.id.clone(), a);
        }
        let rows = groups(&ids, &assets);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].ids, ids[..4]);
        assert_eq!(rows[0].cover, "1");
    }
}
