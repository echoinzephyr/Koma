use std::fs;
use std::path::Path;

use crate::models::{ColorLabel, EditRecipe, MediaAsset, PickFlag};

/// Parsed photographer culling and lightweight adjustment metadata imported from an `.xmp` sidecar.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct XmpMetadata {
    pub rating: Option<u8>,
    pub flag: Option<PickFlag>,
    pub color_label: Option<ColorLabel>,
    pub edit_recipe: Option<EditRecipe>,
}

/// Returns true if the asset carries photographer culling/rating/edit metadata worth exporting to XMP.
pub fn asset_has_xmp_metadata(asset: &MediaAsset) -> bool {
    asset.rating > 0
        || asset.flag != PickFlag::None
        || asset.color_label != ColorLabel::None
        || asset
            .edit_recipe
            .as_ref()
            .is_some_and(|r| !r.is_identity())
}

/// Reads and parses an `.xmp` sidecar file from disk. Returns `None` if unreadable or empty.
pub fn read_xmp_sidecar(xmp_path: &Path) -> Option<XmpMetadata> {
    let content = fs::read_to_string(xmp_path).ok()?;
    parse_xmp_xml(&content)
}

/// Parses standard Adobe XMP metadata (both attribute and element syntax, single or double quotes).
pub fn parse_xmp_xml(xml: &str) -> Option<XmpMetadata> {
    let mut meta = XmpMetadata::default();
    let mut any = false;

    if let Some(raw_rating) = read_xmp_value(xml, "xmp:Rating") {
        if let Ok(parsed) = raw_rating.trim().parse::<i32>() {
            if parsed < 0 {
                meta.flag = Some(PickFlag::Rejected);
                meta.rating = Some(0);
                any = true;
            } else {
                meta.rating = Some((parsed as u8).min(5));
                any = true;
            }
        }
    }

    if let Some(raw_label) = read_xmp_value(xml, "xmp:Label") {
        let label = raw_label.trim();
        let parsed_color = ColorLabel::from_str(label);
        if parsed_color != ColorLabel::None {
            meta.color_label = Some(parsed_color);
            any = true;
        }
        if label.eq_ignore_ascii_case("Green") && meta.flag.is_none() {
            meta.flag = Some(PickFlag::Picked);
            any = true;
        } else if label.eq_ignore_ascii_case("Red") && meta.flag.is_none() {
            meta.flag = Some(PickFlag::Rejected);
            any = true;
        }
    }

    let mut recipe = EditRecipe::default();
    let mut has_crs = false;
    if let Some(v) = read_xmp_f32(xml, "crs:Exposure2012") {
        recipe.exposure = v.clamp(-2.5, 2.5);
        has_crs = true;
    }
    if let Some(v) = read_xmp_f32(xml, "crs:Contrast2012") {
        recipe.contrast = v.clamp(-100.0, 100.0);
        has_crs = true;
    }
    if let Some(v) = read_xmp_f32(xml, "crs:Highlights2012") {
        recipe.highlights = v.clamp(-100.0, 100.0);
        has_crs = true;
    }
    if let Some(v) = read_xmp_f32(xml, "crs:Shadows2012") {
        recipe.shadows = v.clamp(-100.0, 100.0);
        has_crs = true;
    }
    if let Some(v) = read_xmp_f32(xml, "crs:Saturation") {
        recipe.saturation = v.clamp(-100.0, 100.0);
        has_crs = true;
    }
    if has_crs && !recipe.is_identity() {
        meta.edit_recipe = Some(recipe);
        any = true;
    }

    any.then_some(meta)
}

fn read_xmp_f32(xml: &str, name: &str) -> Option<f32> {
    read_xmp_value(xml, name)?.trim().parse::<f32>().ok()
}

fn read_xmp_value<'a>(xml: &'a str, name: &str) -> Option<&'a str> {
    // 1. Attribute form: name="val" or name='val'
    if let Some((_, val_start, val_end)) = find_xml_attr_span(xml, name) {
        return Some(&xml[val_start..val_end]);
    }
    // 2. Element form: <name>val</name>
    let open = format!("<{name}>");
    let close = format!("</{name}>");
    if let Some(start) = xml.find(&open) {
        let content_start = start + open.len();
        if let Some(rel_end) = xml[content_start..].find(&close) {
            return Some(&xml[content_start..content_start + rel_end]);
        }
    }
    None
}

/// Finds `(attr_start, val_start, val_end)` for `attr_name="value"` or `attr_name='value'`.
fn find_xml_attr_span(xml: &str, attr_name: &str) -> Option<(usize, usize, usize)> {
    let mut search_from = 0usize;
    while let Some(rel) = xml[search_from..].find(attr_name) {
        let start = search_from + rel;
        let prev_ok = start == 0
            || xml[..start]
                .chars()
                .next_back()
                .is_some_and(|c| c.is_ascii_whitespace() || c == '<');
        let after_name = start + attr_name.len();
        if prev_ok && after_name < xml.len() {
            let rest = &xml[after_name..];
            let trimmed = rest.trim_start_matches(|c: char| c.is_ascii_whitespace());
            let ws_len = rest.len() - trimmed.len();
            if let Some(after_eq) = trimmed.strip_prefix('=') {
                let after_eq_trim = after_eq.trim_start_matches(|c: char| c.is_ascii_whitespace());
                let eq_ws = after_eq.len() - after_eq_trim.len();
                let quote = after_eq_trim.chars().next();
                if matches!(quote, Some('"') | Some('\'')) {
                    let q = quote.unwrap();
                    let val_start = after_name + ws_len + 1 + eq_ws + 1;
                    if let Some(rel_end) = xml[val_start..].find(q) {
                        return Some((start, val_start, val_start + rel_end));
                    }
                }
            }
        }
        search_from = after_name;
    }
    None
}

/// Builds a standards-compliant Adobe XMP sidecar XML document readable by
/// Adobe Lightroom Classic, Adobe Bridge, Camera Raw, darktable, and Capture One.
pub fn build_xmp_xml(asset: &MediaAsset) -> String {
    let mut attrs: Vec<String> = Vec::new();
    let rating_val = if asset.flag == PickFlag::Rejected && asset.rating == 0 {
        "-1".to_string()
    } else {
        asset.rating.min(5).to_string()
    };
    attrs.push(format!("   xmp:Rating=\"{rating_val}\""));

    if let Some(label_name) = asset.color_label.xmp_name() {
        attrs.push(format!("   xmp:Label=\"{label_name}\""));
    } else {
        match asset.flag {
            PickFlag::Picked => attrs.push("   xmp:Label=\"Green\"".to_string()),
            PickFlag::Rejected => attrs.push("   xmp:Label=\"Red\"".to_string()),
            PickFlag::None => {}
        }
    }

    if let Some(recipe) = asset.edit_recipe.as_ref().filter(|r| !r.is_identity()) {
        attrs.push("   crs:HasSettings=\"True\"".to_string());
        if recipe.exposure.abs() >= 0.001 {
            attrs.push(format!("   crs:Exposure2012=\"{:+.2}\"", recipe.exposure));
        }
        if recipe.contrast.abs() >= 0.1 {
            attrs.push(format!(
                "   crs:Contrast2012=\"{}\"",
                recipe.contrast.round() as i32
            ));
        }
        if recipe.highlights.abs() >= 0.1 {
            attrs.push(format!(
                "   crs:Highlights2012=\"{}\"",
                recipe.highlights.round() as i32
            ));
        }
        if recipe.shadows.abs() >= 0.1 {
            attrs.push(format!(
                "   crs:Shadows2012=\"{}\"",
                recipe.shadows.round() as i32
            ));
        }
        if recipe.saturation.abs() >= 0.1 {
            attrs.push(format!(
                "   crs:Saturation=\"{}\"",
                recipe.saturation.round() as i32
            ));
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

/// Safely merges `xmp:Rating`, `xmp:Label`, and basic `crs:*` adjustments into an existing XMP document
/// without discarding Lightroom masks, tone curves, custom non-Koma color labels, or third-party tags.
pub fn merge_into_existing_xmp(existing: &str, asset: &MediaAsset) -> String {
    let mut doc = existing.to_string();

    if !doc.contains("xmlns:xmp=") {
        doc = upsert_xml_attr(&doc, "xmlns:xmp", "http://ns.adobe.com/xap/1.0/");
    }

    let rating_val = if asset.flag == PickFlag::Rejected && asset.rating == 0 {
        "-1".to_string()
    } else {
        asset.rating.min(5).to_string()
    };
    doc = upsert_xml_attr(&doc, "xmp:Rating", &rating_val);

    if let Some(label_name) = asset.color_label.xmp_name() {
        doc = upsert_xml_attr(&doc, "xmp:Label", label_name);
    } else {
        match asset.flag {
            PickFlag::Picked => {
                doc = upsert_xml_attr(&doc, "xmp:Label", "Green");
            }
            PickFlag::Rejected => {
                doc = upsert_xml_attr(&doc, "xmp:Label", "Red");
            }
            PickFlag::None => {
                // Only remove Koma-managed Green/Red labels; preserve user's Blue/Yellow/Purple labels.
                if let Some(current) = read_xmp_value(&doc, "xmp:Label") {
                    if current.eq_ignore_ascii_case("Green") || current.eq_ignore_ascii_case("Red")
                    {
                        doc = remove_xml_attr(&doc, "xmp:Label");
                    }
                }
            }
        }
    }

    if let Some(recipe) = asset.edit_recipe.as_ref().filter(|r| !r.is_identity()) {
        if !doc.contains("xmlns:crs=") {
            doc = upsert_xml_attr(
                &doc,
                "xmlns:crs",
                "http://ns.adobe.com/camera-raw-settings/1.0/",
            );
        }
        doc = upsert_xml_attr(&doc, "crs:HasSettings", "True");
        if recipe.exposure.abs() >= 0.001 {
            doc = upsert_xml_attr(&doc, "crs:Exposure2012", &format!("{:+.2}", recipe.exposure));
        }
        if recipe.contrast.abs() >= 0.1 {
            doc = upsert_xml_attr(
                &doc,
                "crs:Contrast2012",
                &(recipe.contrast.round() as i32).to_string(),
            );
        }
        if recipe.highlights.abs() >= 0.1 {
            doc = upsert_xml_attr(
                &doc,
                "crs:Highlights2012",
                &(recipe.highlights.round() as i32).to_string(),
            );
        }
        if recipe.shadows.abs() >= 0.1 {
            doc = upsert_xml_attr(
                &doc,
                "crs:Shadows2012",
                &(recipe.shadows.round() as i32).to_string(),
            );
        }
        if recipe.saturation.abs() >= 0.1 {
            doc = upsert_xml_attr(
                &doc,
                "crs:Saturation",
                &(recipe.saturation.round() as i32).to_string(),
            );
        }
    }

    doc
}

fn upsert_xml_attr(xml: &str, attr_name: &str, value: &str) -> String {
    if let Some((_, val_start, val_end)) = find_xml_attr_span(xml, attr_name) {
        let mut out = String::with_capacity(xml.len() + value.len());
        out.push_str(&xml[..val_start]);
        out.push_str(value);
        out.push_str(&xml[val_end..]);
        return out;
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

fn remove_xml_attr(xml: &str, attr_name: &str) -> String {
    if let Some((attr_start, _, val_end)) = find_xml_attr_span(xml, attr_name) {
        let mut remove_start = attr_start;
        while remove_start > 0
            && xml.as_bytes()[remove_start - 1].is_ascii_whitespace()
            && xml.as_bytes()[remove_start - 1] != b'\n'
        {
            remove_start -= 1;
        }
        let remove_end = (val_end + 1).min(xml.len());
        let mut out = String::with_capacity(xml.len());
        out.push_str(&xml[..remove_start]);
        out.push_str(&xml[remove_end..]);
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
            color_label: ColorLabel::None,
            edit_recipe: Some(EditRecipe {
                exposure: 0.65,
                shadows: 25.0,
                ..Default::default()
            }),
            exported_before: false,
            offline: false,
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
    fn updates_existing_xmp_without_losing_custom_tags_and_merges_crs() {
        let existing = "<x:xmpmeta xmlns:x=\"adobe:ns:meta/\">\n\
 <rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\">\n\
  <rdf:Description rdf:about=\"\" xmp:Rating='1' crs:ToneCurveName2012=\"Custom\"/>\n\
 </rdf:RDF>\n\
</x:xmpmeta>";
        let asset = sample_asset();
        let merged = merge_into_existing_xmp(existing, &asset);
        assert!(merged.contains("xmp:Rating='4'"));
        assert!(merged.contains("xmp:Label=\"Green\""));
        assert!(merged.contains("crs:Exposure2012=\"+0.65\""));
        assert!(merged.contains("crs:Shadows2012=\"25\""));
        assert!(merged.contains("crs:ToneCurveName2012=\"Custom\""));
    }

    #[test]
    fn parses_xmp_roundtrip_and_preserves_custom_non_koma_labels_on_clear() {
        let asset = sample_asset();
        let xml = build_xmp_xml(&asset);
        let parsed = parse_xmp_xml(&xml).unwrap();
        assert_eq!(parsed.rating, Some(4));
        assert_eq!(parsed.flag, Some(PickFlag::Picked));
        let recipe = parsed.edit_recipe.unwrap();
        assert!((recipe.exposure - 0.65).abs() < 0.01);
        assert!((recipe.shadows - 25.0).abs() < 0.1);

        // Element form + standard -1 reject rating
        let elem_xml = "<rdf:Description><xmp:Rating>-1</xmp:Rating></rdf:Description>";
        let parsed_elem = parse_xmp_xml(elem_xml).unwrap();
        assert_eq!(parsed_elem.flag, Some(PickFlag::Rejected));
        assert_eq!(parsed_elem.rating, Some(0));

        // Clearing flag removes Green label but preserves Blue label
        let mut cleared = sample_asset();
        cleared.flag = PickFlag::None;
        cleared.edit_recipe = None;
        let cleared_green = merge_into_existing_xmp(&xml, &cleared);
        assert!(!cleared_green.contains("xmp:Label=\"Green\""));

        let blue_doc = "<rdf:Description rdf:about=\"\" xmp:Rating=\"3\" xmp:Label=\"Blue\"/>";
        let kept_blue = merge_into_existing_xmp(blue_doc, &cleared);
        assert!(kept_blue.contains("xmp:Label=\"Blue\""));
    }
}
