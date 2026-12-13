use super::{CameraColorway, CameraModelSpec};

#[derive(Clone, Copy)]
struct Colorway {
    id: &'static str,
    name: &'static str,
    // Body, top plate, grip, accent.
    colors: [&'static str; 4],
}

impl Colorway {
    fn to_spec(self) -> CameraColorway {
        let [body_hex, top_plate_hex, grip_hex, accent_hex] = self.colors;
        CameraColorway {
            id: self.id.into(),
            name: self.name.into(),
            body_hex: body_hex.into(),
            top_plate_hex: top_plate_hex.into(),
            grip_hex: grip_hex.into(),
            accent_hex: accent_hex.into(),
        }
    }
}

struct Camera {
    id: &'static str,
    label: &'static str,
    series: &'static str,
    aliases: &'static [&'static str],
    accent: &'static str,
    style: &'static str,
    colorways: &'static [Colorway],
    aspect_ratio: f32,
    screen: [[f32; 2]; 4],
}

struct Brand {
    name: &'static str,
    accent_hex: &'static str,
    cameras: &'static [Camera],
}

const fn lcd(left: f32, top: f32, right: f32, bottom: f32) -> [[f32; 2]; 4] {
    [[left, top], [right, top], [right, bottom], [left, bottom]]
}

const BLACK: Colorway = Colorway {
    id: "black",
    name: "纯黑",
    colors: ["#242529", "#303137", "#16171A", "#B8BBC1"],
};

const SILVER: Colorway = Colorway {
    id: "silver-black",
    name: "银黑复古",
    colors: ["#292A2B", "#C4C7C9", "#1F2021", "#DFE2E4"],
};

const WHITE: Colorway = Colorway {
    id: "white",
    name: "白色",
    colors: ["#E2DFDA", "#F0EEEB", "#BDB9B6", "#46474A"],
};

const SONY_SILVER: Colorway = Colorway {
    name: "银色",
    colors: ["#ACADB0", "#CCCED1", "#222327", "#37383B"],
    ..SILVER
};

const LUMIX_S9_COLORS: &[Colorway] = &[
    Colorway {
        name: "Jet Black",
        ..BLACK
    },
    Colorway {
        id: "crimson-red",
        name: "Crimson Red",
        colors: ["#9D2435", "#252629", "#8C2230", "#BFC1C5"],
    },
    Colorway {
        id: "olive",
        name: "Olive Green",
        colors: ["#535941", "#252629", "#464B37", "#BFC1C5"],
    },
    Colorway {
        id: "night-blue",
        name: "Night Blue",
        colors: ["#283D56", "#252629", "#22344B", "#BFC1C5"],
    },
    Colorway {
        name: "Silver Black",
        ..SILVER
    },
];

const NIKON_ZF_COLORS: &[Colorway] = &[
    BLACK,
    SILVER,
    Colorway {
        id: "cognac-brown",
        name: "干邑棕",
        colors: ["#916247", "#C4C7C9", "#795039", "#DFE2E4"],
    },
    Colorway {
        id: "teal-blue",
        name: "青蓝",
        colors: ["#3E7278", "#C4C7C9", "#345F64", "#DFE2E4"],
    },
];

const NIKON_ZFC_COLORS: &[Colorway] = &[
    SILVER,
    BLACK,
    Colorway {
        id: "mint-green",
        name: "薄荷绿",
        colors: ["#99AEA1", "#C4C7C9", "#879D90", "#DFE2E4"],
    },
];

const LEICA_Q3_COLORS: &[Colorway] = &[
    BLACK,
    Colorway {
        id: "metallic-gray",
        name: "金属灰",
        colors: ["#4B4C4E", "#838486", "#38393B", "#CC242F"],
    },
];

const LEICA_M11_COLORS: &[Colorway] = &[
    BLACK,
    SILVER,
    Colorway {
        id: "glossy-black",
        name: "亮黑漆",
        colors: ["#252527", "#212124", "#171719", "#9D9D9F"],
    },
];

const CINEMA_GRAY: Colorway = Colorway {
    id: "cinema-gray",
    name: "深灰",
    colors: ["#414143", "#515053", "#343437", "#D44E3F"],
};

const HASSELBLAD_CHROME: Colorway = Colorway {
    id: "silver-black",
    name: "镀铬黑",
    colors: ["#272827", "#A6AAAB", "#1A1B1A", "#D1D3D1"],
};

const RICOH_DIARY: Colorway = Colorway {
    id: "warm-gray",
    name: "日记版暖灰",
    colors: ["#6F6A5F", "#777166", "#3E3B35", "#B3A78F"],
};

const RICOH_URBAN: Colorway = Colorway {
    id: "metallic-gray",
    name: "都市版金属灰",
    colors: ["#595B5B", "#68696A", "#38393A", "#526B88"],
};

const EVF: &str = "evf_slr";
const RANGEFINDER: &str = "rangefinder";
const COMPACT: &str = "compact";

// LCD apertures in the normalized rear-body illustrations, ordered TL, TR, BR, BL.
const BRANDS: &[Brand] = &[
    Brand {
        name: "SONY",
        accent_hex: "#F36A31",
        cameras: &[
            Camera {
                id: "sony-a7m4",
                label: "α7 IV",
                series: "Alpha 7",
                aliases: &["ILCE-7M4", "A7M4", "A7 IV", "ALPHA 7 IV"],
                accent: "α",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.37,
                screen: lcd(0.087, 0.367, 0.640, 0.898),
            },
            Camera {
                id: "sony-a7rm5",
                label: "α7R V",
                series: "Alpha 7R",
                aliases: &["ILCE-7RM5", "A7RM5", "A7R V", "ALPHA 7R V"],
                accent: "α",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.37,
                screen: lcd(0.074, 0.326, 0.650, 0.902),
            },
            Camera {
                id: "sony-a7c2",
                label: "α7C II",
                series: "Alpha 7C",
                aliases: &["ILCE-7CM2", "A7CM2", "A7C II", "ALPHA 7C II"],
                accent: "α",
                style: RANGEFINDER,
                colorways: &[BLACK, SILVER],
                aspect_ratio: 1.75,
                screen: lcd(0.094, 0.293, 0.632, 0.918),
            },
            Camera {
                id: "sony-a7cr",
                label: "α7CR",
                series: "Alpha 7C",
                aliases: &["ILCE-7CR", "A7CR", "A7C R", "ALPHA 7CR"],
                accent: "α",
                style: RANGEFINDER,
                colorways: &[BLACK, SILVER],
                aspect_ratio: 1.75,
                screen: lcd(0.094, 0.293, 0.632, 0.918),
            },
            Camera {
                id: "sony-a1",
                label: "α1",
                series: "Alpha 1",
                aliases: &["ILCE-1", "A1", "ALPHA 1"],
                accent: "α",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.34,
                screen: lcd(0.074, 0.361, 0.643, 0.902),
            },
            Camera {
                id: "sony-a9m3",
                label: "α9 III",
                series: "Alpha 9",
                aliases: &["ILCE-9M3", "A9M3", "A9 III", "ALPHA 9 III"],
                accent: "α",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.40,
                screen: lcd(0.092, 0.343, 0.637, 0.910),
            },
            Camera {
                id: "sony-a6700",
                label: "α6700",
                series: "Alpha 6000",
                aliases: &["ILCE-6700", "A6700", "ALPHA 6700"],
                accent: "α",
                style: RANGEFINDER,
                colorways: &[BLACK],
                aspect_ratio: 1.78,
                screen: lcd(0.09, 0.25, 0.65, 0.88),
            },
            Camera {
                id: "sony-zv-e1",
                label: "ZV-E1",
                series: "ZV",
                aliases: &["ZV-E1", "ZVE1"],
                accent: "ZV",
                style: COMPACT,
                colorways: &[BLACK, WHITE, SILVER],
                aspect_ratio: 1.72,
                screen: lcd(0.102, 0.253, 0.667, 0.902),
            },
            Camera {
                id: "sony-fx3",
                label: "FX3",
                series: "Cinema Line",
                aliases: &["ILME-FX3", "FX3"],
                accent: "FX",
                style: "cinema",
                colorways: &[CINEMA_GRAY],
                aspect_ratio: 1.63,
                screen: lcd(0.120, 0.287, 0.613, 0.918),
            },
            Camera {
                id: "sony-a7m3",
                label: "α7 III",
                series: "Alpha 7",
                aliases: &["ILCE-7M3", "A7M3", "A7 III", "ALPHA 7 III"],
                accent: "α",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.32,
                screen: lcd(0.069, 0.358, 0.641, 0.890),
            },
            Camera {
                id: "sony-a7m5",
                label: "α7 V",
                series: "Alpha 7",
                aliases: &["ILCE-7M5", "A7M5", "A7 V", "ALPHA 7 V"],
                accent: "α",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.37,
                screen: lcd(0.080, 0.329, 0.645, 0.903),
            },
            Camera {
                id: "sony-a7c",
                label: "α7C",
                series: "Alpha 7C",
                aliases: &["ILCE-7C", "A7C", "ALPHA 7C"],
                accent: "α",
                style: RANGEFINDER,
                colorways: &[BLACK, SILVER],
                aspect_ratio: 1.75,
                screen: lcd(0.098, 0.296, 0.628, 0.914),
            },
            Camera {
                id: "sony-a7sm3",
                label: "α7S III",
                series: "Alpha 7S",
                aliases: &["ILCE-7SM3", "A7SM3", "A7S III", "ALPHA 7S III"],
                accent: "α",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.34,
                screen: lcd(0.087, 0.362, 0.644, 0.900),
            },
            Camera {
                id: "sony-a6000",
                label: "α6000",
                series: "Alpha 6000",
                aliases: &["ILCE-6000", "A6000", "ALPHA 6000"],
                accent: "α",
                style: RANGEFINDER,
                colorways: &[BLACK, SONY_SILVER, WHITE],
                aspect_ratio: 1.79,
                screen: lcd(0.064, 0.369, 0.622, 0.93),
            },
            Camera {
                id: "sony-a6100",
                label: "α6100",
                series: "Alpha 6000",
                aliases: &["ILCE-6100", "A6100", "ALPHA 6100"],
                accent: "α",
                style: RANGEFINDER,
                colorways: &[BLACK, SONY_SILVER, WHITE],
                aspect_ratio: 1.8,
                screen: lcd(0.062, 0.347, 0.631, 0.925),
            },
            Camera {
                id: "sony-a6400",
                label: "α6400",
                series: "Alpha 6000",
                aliases: &["ILCE-6400", "A6400", "ALPHA 6400"],
                accent: "α",
                style: RANGEFINDER,
                colorways: &[BLACK, SONY_SILVER],
                aspect_ratio: 1.78,
                screen: lcd(0.065, 0.353, 0.626, 0.922),
            },
            Camera {
                id: "sony-a6600",
                label: "α6600",
                series: "Alpha 6000",
                aliases: &["ILCE-6600", "A6600", "ALPHA 6600"],
                accent: "α",
                style: RANGEFINDER,
                colorways: &[BLACK],
                aspect_ratio: 1.74,
                screen: lcd(0.069, 0.361, 0.634, 0.916),
            },
            Camera {
                id: "sony-zv-e10",
                label: "ZV-E10",
                series: "ZV",
                aliases: &["ZV-E10", "ZVE10"],
                accent: "ZV",
                style: COMPACT,
                colorways: &[BLACK, WHITE],
                aspect_ratio: 1.8,
                screen: lcd(0.116, 0.268, 0.692, 0.898),
            },
            Camera {
                id: "sony-zv-e10m2",
                label: "ZV-E10 II",
                series: "ZV",
                aliases: &["ZV-E10M2", "ZVE10II", "ZV-E10 II", "ZV-E10 Mark II"],
                accent: "ZV",
                style: COMPACT,
                colorways: &[BLACK, WHITE],
                aspect_ratio: 1.72,
                screen: lcd(0.104, 0.255, 0.688, 0.911),
            },
            Camera {
                id: "sony-fx30",
                label: "FX30",
                series: "Cinema Line",
                aliases: &["ILME-FX30", "FX30"],
                accent: "FX",
                style: "cinema",
                colorways: &[CINEMA_GRAY],
                aspect_ratio: 1.66,
                screen: lcd(0.124, 0.292, 0.612, 0.918),
            },
        ],
    },
    Brand {
        name: "FUJIFILM",
        accent_hex: "#E64249",
        cameras: &[
            Camera {
                id: "fujifilm-x-t5",
                label: "X-T5",
                series: "X Series",
                aliases: &["X-T5", "XT5"],
                accent: "X",
                style: EVF,
                colorways: &[BLACK, SILVER],
                aspect_ratio: 1.42,
                screen: lcd(0.10, 0.32, 0.66, 0.90),
            },
            Camera {
                id: "fujifilm-x100vi",
                label: "X100VI",
                series: "X Series",
                aliases: &["X100VI", "X100 VI"],
                accent: "X",
                style: RANGEFINDER,
                colorways: &[SILVER, BLACK],
                aspect_ratio: 1.73,
                screen: lcd(0.10, 0.27, 0.66, 0.90),
            },
            Camera {
                id: "fujifilm-x-h2s",
                label: "X-H2S",
                series: "X Series",
                aliases: &["X-H2S", "XH2S"],
                accent: "X",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.46,
                screen: lcd(0.09, 0.32, 0.63, 0.87),
            },
            Camera {
                id: "fujifilm-x-s20",
                label: "X-S20",
                series: "X Series",
                aliases: &["X-S20", "XS20"],
                accent: "X",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.50,
                screen: lcd(0.09, 0.32, 0.63, 0.89),
            },
            Camera {
                id: "fujifilm-x-e4",
                label: "X-E4",
                series: "X Series",
                aliases: &["X-E4", "XE4"],
                accent: "X",
                style: RANGEFINDER,
                colorways: &[BLACK, SILVER],
                aspect_ratio: 1.76,
                screen: lcd(0.10, 0.24, 0.67, 0.89),
            },
            Camera {
                id: "fujifilm-gfx100-ii",
                label: "GFX100 II",
                series: "GFX",
                aliases: &["GFX100 II", "GFX100II", "GFX100M2"],
                accent: "GFX",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.52,
                screen: lcd(0.09, 0.32, 0.65, 0.89),
            },
        ],
    },
    Brand {
        name: "LUMIX",
        accent_hex: "#EA5245",
        cameras: &[
            Camera {
                id: "lumix-s5",
                label: "S5",
                series: "S Series",
                aliases: &["DC-S5", "S5", "PANASONIC DC-S5"],
                accent: "S",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.38,
                screen: lcd(0.10, 0.32, 0.64, 0.89),
            },
            Camera {
                id: "lumix-s5-ii",
                label: "S5 II",
                series: "S Series",
                aliases: &["DC-S5M2", "S5 II", "S5 MK II", "S5 MARK II", "S5M2"],
                accent: "S",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.37,
                screen: lcd(0.09, 0.32, 0.64, 0.88),
            },
            Camera {
                id: "lumix-s9",
                label: "S9",
                series: "S Series",
                aliases: &["DC-S9", "S9", "PANASONIC DC-S9"],
                accent: "S",
                style: COMPACT,
                colorways: LUMIX_S9_COLORS,
                aspect_ratio: 1.71,
                screen: lcd(0.09, 0.23, 0.67, 0.89),
            },
            Camera {
                id: "lumix-s1r-ii",
                label: "S1R II",
                series: "S Series",
                aliases: &["DC-S1RM2", "S1R II", "S1R MARK II", "S1RM2"],
                accent: "S",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.35,
                screen: lcd(0.08, 0.31, 0.65, 0.90),
            },
            Camera {
                id: "lumix-g9-ii",
                label: "G9 II",
                series: "G Series",
                aliases: &["DC-G9M2", "G9 II", "G9 MARK II", "G9M2"],
                accent: "G",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.37,
                screen: lcd(0.09, 0.32, 0.64, 0.89),
            },
        ],
    },
    Brand {
        name: "NIKON",
        accent_hex: "#F5D83C",
        cameras: &[
            Camera {
                id: "nikon-z6iii",
                label: "Z6III",
                series: "Z Series",
                aliases: &["NIKON Z 6_3", "NIKON Z6III", "Z6 III", "Z6 MARK III"],
                accent: "Z",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.37,
                screen: lcd(0.08, 0.32, 0.65, 0.92),
            },
            Camera {
                id: "nikon-z6",
                label: "Z6",
                series: "Z Series",
                aliases: &["NIKON Z 6", "Z6", "Z6 I"],
                accent: "Z",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.33,
                screen: lcd(0.08, 0.32, 0.67, 0.92),
            },
            Camera {
                id: "nikon-z5-ii",
                label: "Z5 II",
                series: "Z Series",
                aliases: &["NIKON Z 5_2", "Z5 II", "Z5 MARK II"],
                accent: "Z",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.34,
                screen: lcd(0.08, 0.32, 0.66, 0.92),
            },
            Camera {
                id: "nikon-z8",
                label: "Z8",
                series: "Z Series",
                aliases: &["NIKON Z 8", "Z8"],
                accent: "Z",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.21,
                screen: lcd(0.08, 0.35, 0.67, 0.92),
            },
            Camera {
                id: "nikon-zf",
                label: "Zf",
                series: "Z Series",
                aliases: &["NIKON Z f", "ZF"],
                accent: "Z",
                style: EVF,
                colorways: NIKON_ZF_COLORS,
                aspect_ratio: 1.40,
                screen: lcd(0.11, 0.35, 0.68, 0.90),
            },
            Camera {
                id: "nikon-zfc",
                label: "Zfc",
                series: "Z Series",
                aliases: &["NIKON Z fc", "ZFC"],
                accent: "Z",
                style: EVF,
                colorways: NIKON_ZFC_COLORS,
                aspect_ratio: 1.43,
                screen: lcd(0.10, 0.35, 0.66, 0.91),
            },
        ],
    },
    Brand {
        name: "CANON",
        accent_hex: "#E83B4C",
        cameras: &[
            Camera {
                id: "canon-eos-r5",
                label: "EOS R5",
                series: "EOS R",
                aliases: &["CANON EOS R5", "EOS R5", "R5"],
                accent: "R",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.42,
                screen: lcd(0.09, 0.32, 0.66, 0.89),
            },
            Camera {
                id: "canon-eos-r6m2",
                label: "EOS R6 Mark II",
                series: "EOS R",
                aliases: &[
                    "CANON EOS R6M2",
                    "CANON EOS R6 MARK II",
                    "EOS R6 II",
                    "R6M2",
                    "R6 MARK II",
                ],
                accent: "R",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.41,
                screen: lcd(0.10, 0.33, 0.64, 0.88),
            },
            Camera {
                id: "canon-eos-r8",
                label: "EOS R8",
                series: "EOS R",
                aliases: &["CANON EOS R8", "EOS R8", "R8"],
                accent: "R",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.55,
                screen: lcd(0.11, 0.32, 0.65, 0.91),
            },
            Camera {
                id: "canon-eos-6dm2",
                label: "EOS 6D Mark II",
                series: "EOS DSLR",
                aliases: &["CANON EOS 6D MARK II", "EOS 6DM2", "6D MARK II", "6D2"],
                accent: "6D",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.30,
                screen: lcd(0.10, 0.35, 0.66, 0.88),
            },
        ],
    },
    Brand {
        name: "LEICA",
        accent_hex: "#D62638",
        cameras: &[
            Camera {
                id: "leica-q3",
                label: "Q3",
                series: "Q",
                aliases: &["LEICA Q3", "Q3"],
                accent: "Q",
                style: RANGEFINDER,
                colorways: LEICA_Q3_COLORS,
                aspect_ratio: 1.63,
                screen: lcd(0.12, 0.25, 0.67, 0.89),
            },
            Camera {
                id: "leica-m11",
                label: "M11",
                series: "M",
                aliases: &["LEICA M11", "M11"],
                accent: "M",
                style: RANGEFINDER,
                colorways: LEICA_M11_COLORS,
                aspect_ratio: 1.74,
                screen: lcd(0.20, 0.25, 0.74, 0.92),
            },
            Camera {
                id: "leica-sl3",
                label: "SL3",
                series: "SL",
                aliases: &["LEICA SL3", "SL3"],
                accent: "SL",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.38,
                screen: lcd(0.12, 0.31, 0.68, 0.89),
            },
        ],
    },
    Brand {
        name: "HASSELBLAD",
        accent_hex: "#FF5A26",
        cameras: &[
            Camera {
                id: "hasselblad-907x-50c",
                label: "907X 50C",
                series: "907X",
                aliases: &[
                    "907X & CFV 50C",
                    "907X & CFV II 50C",
                    "907X 50C",
                    "CFV II 50C",
                    "907X",
                ],
                accent: "X",
                style: "waist_level",
                colorways: &[HASSELBLAD_CHROME, BLACK],
                aspect_ratio: 1.32,
                screen: [[0.24, 0.43], [0.76, 0.43], [0.85, 0.86], [0.15, 0.86]],
            },
            Camera {
                id: "hasselblad-x2d-100c",
                label: "X2D 100C",
                series: "X System",
                aliases: &["X2D 100C", "HASSELBLAD X2D 100C", "X2D100C", "X2D"],
                accent: "X",
                style: EVF,
                colorways: &[BLACK],
                aspect_ratio: 1.41,
                screen: lcd(0.12, 0.29, 0.69, 0.90),
            },
        ],
    },
    Brand {
        name: "RICOH",
        accent_hex: "#D63D42",
        cameras: &[
            Camera {
                id: "ricoh-gr-iii",
                label: "GR III",
                series: "GR",
                aliases: &["RICOH GR III", "GR III", "GR3"],
                accent: "GR",
                style: COMPACT,
                colorways: &[BLACK, RICOH_DIARY],
                aspect_ratio: 1.76,
                screen: lcd(0.10, 0.23, 0.68, 0.92),
            },
            Camera {
                id: "ricoh-gr-iiix",
                label: "GR IIIx",
                series: "GR",
                aliases: &["RICOH GR IIIX", "GR IIIX", "GR3X"],
                accent: "GR",
                style: COMPACT,
                colorways: &[BLACK, RICOH_URBAN],
                aspect_ratio: 1.76,
                screen: lcd(0.10, 0.23, 0.68, 0.92),
            },
        ],
    },
];

pub(super) fn models() -> Vec<CameraModelSpec> {
    let mut specs: Vec<CameraModelSpec> = BRANDS
        .iter()
        .flat_map(|brand| {
            brand.cameras.iter().map(|camera| CameraModelSpec {
                id: camera.id.into(),
                brand: brand.name.into(),
                series: camera.series.into(),
                display_name: format!("{} {}", brand.name, camera.label),
                accent_token: Some(camera.accent.into()),
                accent_token_hex: Some(brand.accent_hex.into()),
                exif_aliases: camera.aliases.iter().map(|&alias| alias.into()).collect(),
                body_style: camera.style.into(),
                colorways: camera
                    .colorways
                    .iter()
                    .map(|color| color.to_spec())
                    .collect(),
                aspect_ratio: camera.aspect_ratio,
                screen_quad: camera.screen,
                custom_image_path: None,
                is_custom: false,
            })
        })
        .collect();

    // Merge built-in & external TOML camera profiles (same id overrides, new id appends)
    for prof_cam in crate::profiles::camera_specs_from_profiles() {
        if let Some(slot) = specs.iter_mut().find(|c| c.id == prof_cam.id) {
            *slot = prof_cam;
        } else {
            specs.push(prof_cam);
        }
    }

    specs
}

pub(super) fn custom_colorway() -> CameraColorway {
    BLACK.to_spec()
}
