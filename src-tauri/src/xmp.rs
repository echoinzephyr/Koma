use std::fs;
use std::path::Path;

use crate::models::{MediaAsset, PickFlag};

/// Returns true if the asset carries photographer culling/rating/edit metadata worth exporting to XMP.
pub fn asset_has_xmp_metadata(asset: &MediaAsset) -> bool {
    asset.rating > 0
        || asset.flag != PickFlag::None
        || asset
            .edit_recipe
            .as_ref()
            .is_some_and(|r| !r.is_identity())
}

/// Builds a standards-compliant Adobe XMP sidecar XML document readable by
/// Adobe Lightroom Classic, Adobe Bridge, Camera Raw, and Capture One.
pub fn build_xmp_xml(asset: &MediaAsset) -> String {
    let mut attrs: Vec<String> = Vec::new();
    attrs.push(format!("   xmp:Rating=\"{}\"", asset.rating.min(5)));

    match asset.flag {
        PickFlag::Picked => attrs.push("   xmp:Label=\"Green\"".to_string()),
        PickFlag::Rejected => attrs.push("   xmp:Label=\"Red\"".to_string()),
        PickFlag::None => {}
    }

    if let Some(recipe) = asset.edit_recipe.as_ref().filter(|r| !r.is_identity()) {
        attrs.push("   crs:HasSettings=\"True\"".to_string());
        if recipe.exposure.abs() >= 0.001 {
            attrs.push(format!("   crs:Exposure2012=\"{:+.2}\"", recipe.exposure));
        }
        if recipe.contrast.abs() >= 0.1 {
            attrs.push(format!("   crs:Contrast2012=\"{}\"", recipe.contrast.round() as i32));
        }
        if recipe.highlights.abs() >= 0.1 {
            attrs.push(format!("   crs:Highlights2012=\"{}\"", recipe.highlights.round() as i32));
        }
        if recipe.shadows.abs() >= 0.1 {
            attrs.push(format!("   crs:Shadows2012=\"{}\"", recipe.shadows.round() as i32));
        }
        if recipe.saturation.abs() >= 0.1 {
            attrs.push(format!("   crs:Saturation=\"{}\"", recipe.saturation.round() as i32));
        }
    }

    format!(
        "<x:xmpmeta xmlns:x=\"adobe:ns:meta/\" x:xmptk=\"Koma 0.1\">\n\
 <rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\">\n\
  <rdf:Description rdf:about=\"\"\n\
    xmlns:xmp=\"http://ns.adobe.com/xap/1.0/\"\n\
    xmlns:crs=\"http://ns.adobe.com/camera-raw-settings/1.0/\"\n\
{}\n\
  />\n\
 </rdf:RDF>\n\
</x:xmpmeta>\n",
        attrs.join("\n")
    )
}

/// Safely merges `xmp:Rating` and `xmp:Label` into an existing XMP document without discarding
/// Lightroom masks, tone curves, or other third-party tags.
pub fn merge_into_existing_xmp(existing: &str, asset: &MediaAsset) -> String {
    let mut doc = existing.to_string();
    let rating_val = asset.rating.min(5).to_string();
    doc = upsert_xml_attr(&doc, "xmp:Rating", &rating_val);

    match asset.flag {
        PickFlag::Picked => {
            doc = upsert_xml_attr(&doc, "xmp:Label", "Green");
        }
        PickFlag::Rejected => {
            doc = upsert_xml_attr(&doc, "xmp:Label", "Red");
        }
        PickFlag::None => {}
    }
    doc
}

fn upsert_xml_attr(xml: &str, attr_name: &str, value: &str) -> String {
    let needle = format!("{attr_name}=\"");
    if let Some(start) = xml.find(&needle) {
        let val_start = start + needle.len();
        if let Some(rel_end) = xml[val_start..].find('"') {
            let mut out = String::with_capacity(xml.len() + value.len());
            out.push_str(&xml[..val_start]);
            out.push_str(value);
            out.push_str(&xml[val_start + rel_end..]);
            return out;
        }
    }

    // Insert attribute right after `<rdf:Description`
    if let Some(desc_pos) = xml.find("<rdf:Description") {
        let insert_at = desc_pos + "<rdf:Description".len();
        let mut out = String::with_capacity(xml.len() + attr_name.len() + value.len() + 8);
        out.push_str(&xml[..insert_at]);
        out.push_str(&format!(" {attr_name}=\"{value}\""));
        out.push_str(&xml[insert_at..]);
        return out;
    }

    xml.to_string()
}

/// Writes or safely updates an `.xmp` sidecar file at `xmp_path`.
pub fn write_xmp_sidecar(xmp_path: &Path, asset: &MediaAsset) -> Result<u64, String> {
    let content = if xmp_path.exists() {
        match fs::read_to_string(xmp_path) {
            Ok(existing) if existing.contains("<rdf:Description") => {
                merge_into_existing_xmp(&existing, asset)
            }
            _ => build_xmp_xml(asset),
        }
    } else {
        build_xmp_xml(asset)
    };

    fs::write(xmp_path, content.as_bytes())
        .map_err(|e| format!("写入 XMP 失败 {}: {e}", xmp_path.display()))?;
    Ok(content.len() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AssetKind, EditRecipe, ExifSummary};

    fn sample_asset() -> MediaAsset {
        MediaAsset {
            id: "a1".into(),
            fingerprint: "fp1".into(),
            stem: "DSC03999".into(),
            folder: "E:\\DCIM".into(),
            kind: AssetKind::PairedRawJpg,
            raw_path: Some("E:\\DCIM\\DSC03999.ARW".into()),
            jpg_path: Some("E:\\DCIM\\DSC03999.JPG".into()),
            hif_path: None,
            video_path: None,
            sidecar_xml: None,
            raw_size_bytes: 38_000_000,
            jpg_size_bytes: 12_000_000,
            total_size_bytes: 50_000_000,
            captured_at: "2026-11-29T11:19:22".into(),
            date_group: "2026-11-29".into(),
            exif: ExifSummary::default(),
            flag: PickFlag::Picked,
            rating: 4,
            edit_recipe: Some(EditRecipe {
                exposure: 0.65,
                shadows: 25.0,
                ..Default::default()
            }),
            exported_before: false,
            is_creative: false,
            creative_mode: None,
        }
    }

    #[test]
    fn generates_valid_adobe_xmp_with_rating_label_and_crs() {
        let asset = sample_asset();
        let xml = build_xmp_xml(&asset);
        assert!(xml.contains("xmp:Rating=\"4\""));
        assert!(xml.contains("xmp:Label=\"Green\""));
        assert!(xml.contains("crs:Exposure2012=\"+0.65\""));
        assert!(xml.contains("crs:Shadows2012=\"25\""));
    }

    #[test]
    fn updates_existing_xmp_without_losing_custom_tags() {
        let existing = "<x:xmpmeta xmlns:x=\"adobe:ns:meta/\">\n\
 <rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\">\n\
  <rdf:Description rdf:about=\"\" xmp:Rating=\"1\" crs:ToneCurveName2012=\"Custom\"/>\n\
 </rdf:RDF>\n\
</x:xmpmeta>";
        let asset = sample_asset();
        let merged = merge_into_existing_xmp(existing, &asset);
        assert!(merged.contains("xmp:Rating=\"4\""));
        assert!(merged.contains("xmp:Label=\"Green\""));
        assert!(merged.contains("crs:ToneCurveName2012=\"Custom\""));
    }
}
