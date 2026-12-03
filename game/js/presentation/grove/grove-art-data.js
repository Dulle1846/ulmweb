// Grove Atelier artwork catalog.
//
// The heirloom strips are sampled from the project owner's Aseprite artwork
// (trees.aseprite and endless wind.aseprite). The seasonal silhouettes and
// ground-cover wind loops are from the Nature Free Sample by mmorwynn.
// Files are checked in, optimised and never loaded from an external host.

export const GROVE_ART_VERSION = 1;
export const GROVE_COMPANION_COUNT = 2;
export const GROVE_GRAFT_LIMIT = 2;
// Companion placement is generated from the one count the generator, loader
// and scene all read. The two hand-tuned presets preserve the opening pair;
// a different count gets evenly spaced presentation slots instead of silently
// rendering fewer companions than the data promised.
const COMPANION_SLOT_PRESETS = Object.freeze([
    Object.freeze({ x: 0.245, y: 442, scale: 0.74, alpha: 0.88, timeOffset: 0.7, frameOffset: 2 }),
    Object.freeze({ x: 0.755, y: 452, scale: 0.50, alpha: 0.96, timeOffset: 1.3, frameOffset: 5 }),
]);
export const GROVE_COMPANION_SLOTS = Object.freeze(
    Array.from({ length: GROVE_COMPANION_COUNT }, (_, index) => {
        if (COMPANION_SLOT_PRESETS[index]) return COMPANION_SLOT_PRESETS[index];
        const x = GROVE_COMPANION_COUNT === 1 ? 0.5 : 0.20 + (index / (GROVE_COMPANION_COUNT - 1)) * 0.60;
        return Object.freeze({
            x,
            y: 440 + (index % 2) * 10,
            scale: Math.max(0.28, 0.74 - index * 0.11),
            alpha: 0.88 + (index % 2) * 0.06,
            timeOffset: 0.7 + index * 0.6,
            frameOffset: 2 + index * 3,
        });
    }),
);

export const GROVE_ART_CREDITS = Object.freeze({
    heirlooms: "Heirloom tree sheets and Endless Wind: the project owner's Aseprite artwork.",
    nature: "Seasonal silhouettes and ground cover: Nature Free Sample by mmorwynn (commercial use permitted, files not resold).",
    generator: "Procedural growth, colour, naming and motion by Kings & Cards.",
});

export const HEIRLOOM_SOURCES = Object.freeze([
    {
        "id": "heirloom-oak",
        "w": 395,
        "h": 288,
        "frames": 8,
        "pivotX": 105,
        "pivotY": 215,
        "sourceFrames": [
            0,
            4,
            8,
            12,
            17,
            21,
            25,
            29
        ],
        "label": "Grand Oak",
        "kind": "broadleaf",
        "shadow": "assets/grove/heirlooms/heirloom-oak-shadow.png",
        "trunk": "assets/grove/heirlooms/heirloom-oak-trunk.png",
        "leaves": "assets/grove/heirlooms/heirloom-oak-leaves.png",
        "artKind": "heirloom"
    },
    {
        "id": "heirloom-birch",
        "w": 276,
        "h": 209,
        "frames": 8,
        "pivotX": 85,
        "pivotY": 152,
        "sourceFrames": [
            0,
            4,
            8,
            12,
            17,
            21,
            25,
            29
        ],
        "label": "Silver Birch",
        "kind": "broadleaf",
        "shadow": "assets/grove/heirlooms/heirloom-birch-shadow.png",
        "trunk": "assets/grove/heirlooms/heirloom-birch-trunk.png",
        "leaves": "assets/grove/heirlooms/heirloom-birch-leaves.png",
        "artKind": "heirloom"
    },
    {
        "id": "heirloom-rowan",
        "w": 440,
        "h": 307,
        "frames": 8,
        "pivotX": 112,
        "pivotY": 229,
        "sourceFrames": [
            0,
            4,
            8,
            12,
            17,
            21,
            25,
            29
        ],
        "label": "Rowan",
        "kind": "broadleaf",
        "shadow": "assets/grove/heirlooms/heirloom-rowan-shadow.png",
        "trunk": "assets/grove/heirlooms/heirloom-rowan-trunk.png",
        "leaves": "assets/grove/heirlooms/heirloom-rowan-leaves.png",
        "artKind": "heirloom"
    },
    {
        "id": "heirloom-elm",
        "w": 268,
        "h": 202,
        "frames": 8,
        "pivotX": 81,
        "pivotY": 152,
        "sourceFrames": [
            0,
            4,
            8,
            12,
            17,
            21,
            25,
            29
        ],
        "label": "Vase Elm",
        "kind": "broadleaf",
        "shadow": "assets/grove/heirlooms/heirloom-elm-shadow.png",
        "trunk": "assets/grove/heirlooms/heirloom-elm-trunk.png",
        "leaves": "assets/grove/heirlooms/heirloom-elm-leaves.png",
        "artKind": "heirloom"
    },
    {
        "id": "heirloom-lime",
        "w": 219,
        "h": 167,
        "frames": 8,
        "pivotX": 55,
        "pivotY": 113,
        "sourceFrames": [
            0,
            4,
            8,
            12,
            17,
            21,
            25,
            29
        ],
        "label": "Littleleaf Lime",
        "kind": "broadleaf",
        "shadow": "assets/grove/heirlooms/heirloom-lime-shadow.png",
        "trunk": "assets/grove/heirlooms/heirloom-lime-trunk.png",
        "leaves": "assets/grove/heirlooms/heirloom-lime-leaves.png",
        "artKind": "heirloom"
    },
    {
        "id": "heirloom-maple",
        "w": 277,
        "h": 211,
        "frames": 8,
        "pivotX": 62,
        "pivotY": 158,
        "sourceFrames": [
            0,
            4,
            8,
            12,
            17,
            21,
            25,
            29
        ],
        "label": "Field Maple",
        "kind": "broadleaf",
        "shadow": "assets/grove/heirlooms/heirloom-maple-shadow.png",
        "trunk": "assets/grove/heirlooms/heirloom-maple-trunk.png",
        "leaves": "assets/grove/heirlooms/heirloom-maple-leaves.png",
        "artKind": "heirloom"
    },
    {
        "id": "heirloom-willow",
        "w": 288,
        "h": 283,
        "frames": 8,
        "pivotX": 113,
        "pivotY": 217,
        "sourceFrames": [
            0,
            4,
            8,
            12,
            17,
            21,
            25,
            29
        ],
        "label": "Crack Willow",
        "kind": "weeping",
        "shadow": "assets/grove/heirlooms/heirloom-willow-shadow.png",
        "trunk": "assets/grove/heirlooms/heirloom-willow-trunk.png",
        "leaves": "assets/grove/heirlooms/heirloom-willow-leaves.png",
        "artKind": "heirloom"
    },
    {
        "id": "heirloom-endless",
        "w": 446,
        "h": 274,
        "frames": 8,
        "pivotX": 124,
        "pivotY": 195,
        "sourceFrames": [
            0,
            8,
            17,
            25,
            34,
            42,
            51,
            59
        ],
        "label": "Endless Crown",
        "kind": "broadleaf",
        "shadow": "assets/grove/heirlooms/heirloom-endless-shadow.png",
        "trunk": "assets/grove/heirlooms/heirloom-endless-trunk.png",
        "leaves": "assets/grove/heirlooms/heirloom-endless-leaves.png",
        "artKind": "heirloom"
    }
]);

export const SEASONAL_SOURCES = Object.freeze([
    {
        "id": "oak_wind",
        "label": "Wind Oak",
        "kind": "seasonal",
        "seasons": {
            "summer": {
                "tree": "assets/grove/nature/oak_wind-summer.png",
                "shadow": "assets/grove/nature/oak_wind-summer-shadow.png",
                "frameW": 329,
                "w": 2632,
                "h": 254,
                "pivotX": 155,
                "pivotY": 164,
                "frames": 8
            },
            "spring": {
                "tree": "assets/grove/nature/oak_wind-spring.png",
                "shadow": "assets/grove/nature/oak_wind-spring-shadow.png",
                "frameW": 329,
                "w": 2632,
                "h": 254,
                "pivotX": 155,
                "pivotY": 164,
                "frames": 8
            },
            "autumn": {
                "tree": "assets/grove/nature/oak_wind-autumn.png",
                "shadow": "assets/grove/nature/oak_wind-autumn-shadow.png",
                "frameW": 329,
                "w": 2632,
                "h": 254,
                "pivotX": 155,
                "pivotY": 164,
                "frames": 8
            },
            "winter": {
                "tree": "assets/grove/nature/oak_wind-winter.png",
                "shadow": "assets/grove/nature/oak_wind-winter-shadow.png",
                "frameW": 291,
                "w": 2328,
                "h": 230,
                "pivotX": 135,
                "pivotY": 146,
                "frames": 8
            }
        },
        "artKind": "seasonal"
    },
    {
        "id": "willow_wind",
        "label": "Wind Willow",
        "kind": "seasonal",
        "seasons": {
            "summer": {
                "tree": "assets/grove/nature/willow_wind-summer.png",
                "shadow": "assets/grove/nature/willow_wind-summer-shadow.png",
                "frameW": 268,
                "w": 2144,
                "h": 228,
                "pivotX": 112,
                "pivotY": 156,
                "frames": 8
            },
            "spring": {
                "tree": "assets/grove/nature/willow_wind-spring.png",
                "shadow": "assets/grove/nature/willow_wind-spring-shadow.png",
                "frameW": 268,
                "w": 2144,
                "h": 228,
                "pivotX": 112,
                "pivotY": 156,
                "frames": 8
            },
            "autumn": {
                "tree": "assets/grove/nature/willow_wind-autumn.png",
                "shadow": "assets/grove/nature/willow_wind-autumn-shadow.png",
                "frameW": 268,
                "w": 2144,
                "h": 228,
                "pivotX": 112,
                "pivotY": 156,
                "frames": 8
            },
            "winter": {
                "tree": "assets/grove/nature/willow_wind-winter.png",
                "shadow": "assets/grove/nature/willow_wind-winter-shadow.png",
                "frameW": 244,
                "w": 1952,
                "h": 214,
                "pivotX": 104,
                "pivotY": 148,
                "frames": 8
            }
        },
        "artKind": "seasonal"
    }
]);

export const STATIC_SOURCES = Object.freeze([
    {
        "id": "pine",
        "label": "Scots Pine",
        "kind": "static",
        "group": "conifer",
        "seasons": {
            "spring": {
                "tree": "assets/grove/nature/pine-spring.png",
                "shadow": "assets/grove/nature/pine-spring-shadow.png",
                "w": 274,
                "h": 266,
                "pivotX": 110,
                "pivotY": 189,
                "frames": 1
            },
            "summer": {
                "tree": "assets/grove/nature/pine-summer.png",
                "shadow": "assets/grove/nature/pine-summer-shadow.png",
                "w": 274,
                "h": 266,
                "pivotX": 110,
                "pivotY": 189,
                "frames": 1
            },
            "autumn": {
                "tree": "assets/grove/nature/pine-autumn.png",
                "shadow": "assets/grove/nature/pine-autumn-shadow.png",
                "w": 274,
                "h": 266,
                "pivotX": 110,
                "pivotY": 189,
                "frames": 1
            },
            "winter": {
                "tree": "assets/grove/nature/pine-winter.png",
                "shadow": "assets/grove/nature/pine-winter-shadow.png",
                "w": 274,
                "h": 266,
                "pivotX": 110,
                "pivotY": 189,
                "frames": 1
            }
        },
        "artKind": "static"
    },
    {
        "id": "spruce",
        "label": "Norway Spruce",
        "kind": "static",
        "group": "conifer",
        "seasons": {
            "spring": {
                "tree": "assets/grove/nature/spruce-spring.png",
                "shadow": "assets/grove/nature/spruce-spring-shadow.png",
                "w": 228,
                "h": 245,
                "pivotX": 73,
                "pivotY": 186,
                "frames": 1
            },
            "summer": {
                "tree": "assets/grove/nature/spruce-summer.png",
                "shadow": "assets/grove/nature/spruce-summer-shadow.png",
                "w": 228,
                "h": 245,
                "pivotX": 73,
                "pivotY": 186,
                "frames": 1
            },
            "autumn": {
                "tree": "assets/grove/nature/spruce-autumn.png",
                "shadow": "assets/grove/nature/spruce-autumn-shadow.png",
                "w": 228,
                "h": 245,
                "pivotX": 73,
                "pivotY": 186,
                "frames": 1
            },
            "winter": {
                "tree": "assets/grove/nature/spruce-winter.png",
                "shadow": "assets/grove/nature/spruce-winter-shadow.png",
                "w": 228,
                "h": 245,
                "pivotX": 73,
                "pivotY": 186,
                "frames": 1
            }
        },
        "artKind": "static"
    },
    {
        "id": "palm",
        "label": "Leaning Palm",
        "kind": "static",
        "group": "palm",
        "seasons": {
            "spring": {
                "tree": "assets/grove/nature/palm-spring.png",
                "shadow": "assets/grove/nature/palm-spring-shadow.png",
                "w": 230,
                "h": 220,
                "pivotX": 78,
                "pivotY": 165,
                "frames": 1
            },
            "summer": {
                "tree": "assets/grove/nature/palm-summer.png",
                "shadow": "assets/grove/nature/palm-summer-shadow.png",
                "w": 230,
                "h": 220,
                "pivotX": 78,
                "pivotY": 165,
                "frames": 1
            },
            "autumn": {
                "tree": "assets/grove/nature/palm-autumn.png",
                "shadow": "assets/grove/nature/palm-autumn-shadow.png",
                "w": 230,
                "h": 220,
                "pivotX": 78,
                "pivotY": 165,
                "frames": 1
            },
            "winter": {
                "tree": "assets/grove/nature/palm-winter.png",
                "shadow": "assets/grove/nature/palm-winter-shadow.png",
                "w": 230,
                "h": 220,
                "pivotX": 78,
                "pivotY": 165,
                "frames": 1
            }
        },
        "artKind": "static"
    },
    {
        "id": "apple",
        "label": "Orchard Apple",
        "kind": "static",
        "group": "ornamental",
        "seasons": {
            "spring": {
                "tree": "assets/grove/nature/apple-spring.png",
                "shadow": "assets/grove/nature/apple-spring-shadow.png",
                "w": 216,
                "h": 173,
                "pivotX": 98,
                "pivotY": 114,
                "frames": 1
            },
            "summer": {
                "tree": "assets/grove/nature/apple-summer.png",
                "shadow": "assets/grove/nature/apple-summer-shadow.png",
                "w": 217,
                "h": 174,
                "pivotX": 99,
                "pivotY": 115,
                "frames": 1
            },
            "autumn": {
                "tree": "assets/grove/nature/apple-autumn.png",
                "shadow": "assets/grove/nature/apple-autumn-shadow.png",
                "w": 217,
                "h": 174,
                "pivotX": 99,
                "pivotY": 115,
                "frames": 1
            },
            "winter": {
                "tree": "assets/grove/nature/apple-winter.png",
                "shadow": "assets/grove/nature/apple-winter-shadow.png",
                "w": 189,
                "h": 157,
                "pivotX": 84,
                "pivotY": 104,
                "frames": 1
            }
        },
        "artKind": "static"
    },
    {
        "id": "sakura",
        "label": "Sakura",
        "kind": "static",
        "group": "ornamental",
        "seasons": {
            "spring": {
                "tree": "assets/grove/nature/sakura-spring.png",
                "shadow": "assets/grove/nature/sakura-spring-shadow.png",
                "w": 237,
                "h": 203,
                "pivotX": 88,
                "pivotY": 145,
                "frames": 1
            },
            "summer": {
                "tree": "assets/grove/nature/sakura-summer.png",
                "shadow": "assets/grove/nature/sakura-summer-shadow.png",
                "w": 237,
                "h": 203,
                "pivotX": 88,
                "pivotY": 145,
                "frames": 1
            },
            "autumn": {
                "tree": "assets/grove/nature/sakura-autumn.png",
                "shadow": "assets/grove/nature/sakura-autumn-shadow.png",
                "w": 237,
                "h": 203,
                "pivotX": 88,
                "pivotY": 145,
                "frames": 1
            },
            "winter": {
                "tree": "assets/grove/nature/sakura-winter.png",
                "shadow": "assets/grove/nature/sakura-winter-shadow.png",
                "w": 190,
                "h": 168,
                "pivotX": 71,
                "pivotY": 123,
                "frames": 1
            }
        },
        "artKind": "static"
    },
    {
        "id": "saguaro",
        "label": "Saguaro",
        "kind": "static",
        "group": "succulent",
        "seasons": {
            "spring": {
                "tree": "assets/grove/nature/saguaro-spring.png",
                "shadow": "assets/grove/nature/saguaro-spring-shadow.png",
                "w": 109,
                "h": 139,
                "pivotX": 29,
                "pivotY": 111,
                "frames": 1
            },
            "summer": {
                "tree": "assets/grove/nature/saguaro-summer.png",
                "shadow": "assets/grove/nature/saguaro-summer-shadow.png",
                "w": 109,
                "h": 139,
                "pivotX": 29,
                "pivotY": 111,
                "frames": 1
            },
            "autumn": {
                "tree": "assets/grove/nature/saguaro-autumn.png",
                "shadow": "assets/grove/nature/saguaro-autumn-shadow.png",
                "w": 109,
                "h": 139,
                "pivotX": 29,
                "pivotY": 111,
                "frames": 1
            },
            "winter": {
                "tree": "assets/grove/nature/saguaro-winter.png",
                "shadow": "assets/grove/nature/saguaro-winter-shadow.png",
                "w": 109,
                "h": 139,
                "pivotX": 29,
                "pivotY": 111,
                "frames": 1
            }
        },
        "artKind": "static"
    }
]);

export const GROUND_SOURCES = Object.freeze([
    {
        "id": "grass",
        "label": "Tall Grass",
        "seasons": {
            "summer": {
                "image": "assets/grove/ground/grass-summer.png",
                "frameW": 40,
                "w": 320,
                "h": 36,
                "frames": 8,
                "pivotX": 17,
                "pivotY": 24
            },
            "spring": {
                "image": "assets/grove/ground/grass-spring.png",
                "frameW": 40,
                "w": 320,
                "h": 36,
                "frames": 8,
                "pivotX": 17,
                "pivotY": 24
            },
            "autumn": {
                "image": "assets/grove/ground/grass-autumn.png",
                "frameW": 40,
                "w": 320,
                "h": 36,
                "frames": 8,
                "pivotX": 17,
                "pivotY": 24
            },
            "winter": {
                "image": "assets/grove/ground/grass-winter.png",
                "frameW": 40,
                "w": 320,
                "h": 36,
                "frames": 8,
                "pivotX": 17,
                "pivotY": 24
            }
        }
    },
    {
        "id": "daisies",
        "label": "Daisies",
        "seasons": {
            "summer": {
                "image": "assets/grove/ground/daisies-summer.png",
                "frameW": 28,
                "w": 224,
                "h": 24,
                "frames": 8,
                "pivotX": 11,
                "pivotY": 16
            },
            "spring": {
                "image": "assets/grove/ground/daisies-spring.png",
                "frameW": 28,
                "w": 224,
                "h": 24,
                "frames": 8,
                "pivotX": 11,
                "pivotY": 16
            },
            "autumn": {
                "image": "assets/grove/ground/daisies-autumn.png",
                "frameW": 28,
                "w": 224,
                "h": 24,
                "frames": 8,
                "pivotX": 11,
                "pivotY": 16
            },
            "winter": {
                "image": "assets/grove/ground/daisies-winter.png",
                "frameW": 28,
                "w": 224,
                "h": 24,
                "frames": 8,
                "pivotX": 11,
                "pivotY": 16
            }
        }
    },
    {
        "id": "lavender",
        "label": "Lavender",
        "seasons": {
            "summer": {
                "image": "assets/grove/ground/lavender-summer.png",
                "frameW": 42,
                "w": 336,
                "h": 38,
                "frames": 8,
                "pivotX": 16,
                "pivotY": 26
            },
            "spring": {
                "image": "assets/grove/ground/lavender-spring.png",
                "frameW": 42,
                "w": 336,
                "h": 38,
                "frames": 8,
                "pivotX": 16,
                "pivotY": 26
            },
            "autumn": {
                "image": "assets/grove/ground/lavender-autumn.png",
                "frameW": 42,
                "w": 336,
                "h": 38,
                "frames": 8,
                "pivotX": 16,
                "pivotY": 26
            },
            "winter": {
                "image": "assets/grove/ground/lavender-winter.png",
                "frameW": 42,
                "w": 336,
                "h": 38,
                "frames": 8,
                "pivotX": 16,
                "pivotY": 26
            }
        }
    },
    {
        "id": "clover",
        "label": "Clover",
        "seasons": {
            "summer": {
                "image": "assets/grove/ground/clover-summer.png",
                "frameW": 23,
                "w": 184,
                "h": 19,
                "frames": 8,
                "pivotX": 10,
                "pivotY": 12
            },
            "spring": {
                "image": "assets/grove/ground/clover-spring.png",
                "frameW": 23,
                "w": 184,
                "h": 19,
                "frames": 8,
                "pivotX": 10,
                "pivotY": 12
            },
            "autumn": {
                "image": "assets/grove/ground/clover-autumn.png",
                "frameW": 23,
                "w": 184,
                "h": 19,
                "frames": 8,
                "pivotX": 10,
                "pivotY": 12
            },
            "winter": {
                "image": "assets/grove/ground/clover-winter.png",
                "frameW": 23,
                "w": 184,
                "h": 19,
                "frames": 8,
                "pivotX": 10,
                "pivotY": 12
            }
        }
    }
]);

export const GROVE_SOURCES = Object.freeze([
    ...HEIRLOOM_SOURCES,
    ...SEASONAL_SOURCES,
    ...STATIC_SOURCES,
]);

export const GROVE_SOURCE_BY_ID = Object.freeze(Object.fromEntries(
    GROVE_SOURCES.map(source => [source.id, source])
));

export const GROVE_SILHOUETTES = Object.freeze([
    { id: "auto", label: "Grow its own shape" },
    ...HEIRLOOM_SOURCES.map(source => ({ id: source.id, label: source.label })),
    ...SEASONAL_SOURCES.map(source => ({ id: source.id, label: source.label })),
    ...STATIC_SOURCES.map(source => ({ id: source.id, label: source.label })),
]);

export function groveSource(id) {
    return GROVE_SOURCE_BY_ID[id] || null;
}
