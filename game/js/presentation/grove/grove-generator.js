// ═══════════════════════════════════════════════════════════════
//  GROVE GENERATOR — deterministic living trees from a seed
// ═══════════════════════════════════════════════════════════════
//
// This module is deliberately pure: no DOM, no state, no image loading.
// A specimen is a function of its seed and the player's choices. The displayed
// grove code round-trips the seed and species; season, age and form stay as
// player choices so the same lineage can be studied through its whole life.

import { FOREST_GOODS, FOREST_SPECIES } from '../../world/forest-ecology.js';
import { GROVE_COMPANION_COUNT, GROVE_GRAFT_LIMIT, GROVE_SOURCE_BY_ID, HEIRLOOM_SOURCES } from './grove-art-data.js';

export const GROVE_SEASONS = Object.freeze(["spring", "summer", "autumn", "winter"]);
export const GROVE_FORMS = Object.freeze([
    { id: "natural", label: "Natural" },
    { id: "ancient", label: "Ancient" },
    { id: "slender", label: "Slender" },
    { id: "wide", label: "Broad" },
    { id: "windswept", label: "Windswept" },
]);
export const GROVE_AGE_STAGES = Object.freeze([
    { id: "sapling", label: "Sapling", min: 6, max: 30 },
    { id: "young", label: "Young", min: 31, max: 79 },
    { id: "mature", label: "Mature", min: 80, max: 219 },
    { id: "ancient", label: "Ancient", min: 220, max: 620 },
]);
export const GROVE_SEED_MIN = 1;
export const GROVE_SEED_MAX = 0xffffffff;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const round = (value, places = 0) => {
    const power = 10 ** places;
    return Math.round(number(value) * power) / power;
};

export function groveSeedFromText(text) {
    const clean = String(text ?? "").trim();
    if (/^\d+$/.test(clean)) {
        const numeric = Number(clean);
        if (Number.isFinite(numeric)) return (Math.floor(numeric) >>> 0) || GROVE_SEED_MIN;
    }
    let hash = 2166136261 >>> 0;
    const source = clean || "kings-and-cards-grove";
    for (let i = 0; i < source.length; i++) {
        hash ^= source.charCodeAt(i);
        hash = Math.imul(hash, 16777619) >>> 0;
    }
    return hash || GROVE_SEED_MIN;
}

export function groveSeedToCode(seed) {
    const value = clamp(Math.floor(number(seed, GROVE_SEED_MIN)), GROVE_SEED_MIN, GROVE_SEED_MAX);
    return value.toString(36).toUpperCase().padStart(7, "0");
}

export function groveSpeciesCode(id) {
    return String(id ?? "")
        .replace(/[^a-z]/gi, "")
        .slice(0, 5)
        .toUpperCase()
        .padEnd(5, "X");
}

export function groveCodeSpeciesId(code) {
    const raw = String(code ?? "").trim().toUpperCase();
    const suffix = /^[0-9A-Z]{7}-([A-Z]{5})$/.exec(raw)?.[1];
    if (!suffix) return "";
    return Object.values(FOREST_SPECIES)
        .find(species => groveSpeciesCode(species.id) === suffix)?.id || "";
}

export function groveCodeSeed(code) {
    const raw = String(code ?? "").trim();
    if (!raw) return GROVE_SEED_MIN;
    if (/\s/.test(raw) || !/^[0-9A-Z-]+$/i.test(raw)) return groveSeedFromText(raw);
    const clean = raw.toUpperCase();
    // A displayed grove code is "<seed>-<species initials>"; the seed is the
    // half that round-trips. Accept a raw seed or a pasted full code alike.
    const head = clean.split("-")[0] || clean;
    // A seven-character code with a leading zero is base-36 (the canonical
    // grove code). A plain "42" is a decimal seed typed by the player.
    if (/^0[0-9A-Z]{6}$/.test(head)) {
        const coded = parseInt(head, 36);
        if (Number.isFinite(coded) && coded > 0) return coded >>> 0;
    }
    if (/^\d+$/.test(head)) return groveSeedFromText(head);
    const parsed = parseInt(head, 36);
    return Number.isFinite(parsed) && parsed > 0 ? (parsed >>> 0) : groveSeedFromText(head);
}

export function createGroveSeed() {
    try {
        const values = new Uint32Array(1);
        crypto.getRandomValues(values);
        return values[0] || GROVE_SEED_MIN;
    } catch {
        return (Math.floor(Math.random() * 0xffffffff) >>> 0) || GROVE_SEED_MIN;
    }
}

function rngFor(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function pick(list, random) {
    return list[Math.floor(random() * list.length) % list.length];
}

function mixHex(a, b, amount) {
    const parse = hex => {
        const clean = String(hex || "").replace("#", "");
        return clean.length === 6 ? [
            parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16),
        ] : [80, 100, 60];
    };
    const [r1, g1, b1] = parse(a);
    const [r2, g2, b2] = parse(b);
    const t = clamp(number(amount), 0, 1);
    const toHex = value => clamp(Math.round(value), 0, 255).toString(16).padStart(2, "0");
    return `#${toHex(r1 + (r2 - r1) * t)}${toHex(g1 + (g2 - g1) * t)}${toHex(b1 + (b2 - b1) * t)}`;
}

export function groveAgeStage(age) {
    const years = clamp(number(age, 120), GROVE_AGE_STAGES[0].min, GROVE_AGE_STAGES[3].max);
    return GROVE_AGE_STAGES.find(stage => years >= stage.min && years <= stage.max)
        || GROVE_AGE_STAGES[GROVE_AGE_STAGES.length - 1];
}

function sourceForSpecies(species, random) {
    const form = species?.form || "spreading";
    if (form === "conifer") {
        if (["larch", "redwood", "sitka", "hemlock", "fir"].includes(species.id)) return random() < 0.55 ? "spruce" : "pine";
        return random() < 0.46 ? "pine" : "spruce";
    }
    if (form === "palm" || form === "bamboo") return "palm";
    if (form === "weeping") return "heirloom-willow";
    if (form === "banyan" || form === "emergent") return random() < 0.78 ? "heirloom-endless" : "oak_wind";
    if (form === "understorey" || form === "scrub") {
        return random() < 0.72 ? pick(["heirloom-lime", "heirloom-rowan"], random) : "apple";
    }
    if (form === "vase") return random() < 0.62 ? "heirloom-elm" : "heirloom-birch";
    if (form === "airy") return pick(["heirloom-birch", "heirloom-willow", "heirloom-rowan"], random);
    if (form === "dome") return random() < 0.8 ? pick(["heirloom-maple", "heirloom-oak"], random) : "apple";
    if (form === "round") return random() < 0.6 ? "heirloom-maple" : "heirloom-oak";
    // The heirloom sheets are the heart of the Atelier: keep the seasonal
    // nature silhouettes as a minority accent, not the default oak.
    const roll = random();
    if (roll < 0.70) return "heirloom-oak";
    if (roll < 0.85) return "heirloom-endless";
    if (roll < 0.95) return "heirloom-maple";
    return "oak_wind";
}

function resolveSource(species, seed, silhouetteId) {
    const explicit = silhouetteId && silhouetteId !== "auto" ? GROVE_SOURCE_BY_ID[silhouetteId] : null;
    if (explicit) {
        // An heirloom sheet is a broadleaf crown. A pine wearing the oak's
        // leaves reads as a broadleaf with needles missing, so a conifer uses
        // its own authored conifer sheet even if an old save or a rapid species
        // change still names an heirloom silhouette.
        if (species.form === "conifer" && explicit.artKind === "heirloom") {
            return GROVE_SOURCE_BY_ID[species.id]
                || (species.id === "spruce" ? GROVE_SOURCE_BY_ID.spruce : GROVE_SOURCE_BY_ID.pine)
                || explicit;
        }
        return explicit;
    }
    const random = rngFor((seed ^ 0x9e3779b9) >>> 0);
    const id = sourceForSpecies(species, random);
    return GROVE_SOURCE_BY_ID[id] || HEIRLOOM_SOURCES[0];
}

function paletteFor(species, season, random) {
    const summer = Array.isArray(species.summer) ? species.summer : ["#355b36", "#6b9550"];
    const autumn = Array.isArray(species.autumn) ? species.autumn : ["#9a5f2c", "#c08444"];
    const springBase = mixHex(summer[0], "#b6d47c", 0.34);
    const springLight = mixHex(summer[1], "#d9ecab", 0.30);
    const golden = mixHex(autumn[1], "#e3b45e", 0.20 + random() * 0.20);
    if (season === "spring") {
        return {
            leaf: springBase, leafLight: springLight,
            bark: species.bark || "#5b432d", barkLight: species.barkLight || "#80613e",
            blossom: species.form === "conifer" ? null : (species.goods?.length ? "#f0d6d8" : "#f5e2bf"),
            accent: "#9ec97a",
        };
    }
    if (season === "autumn") {
        return {
            leaf: autumn[0] || "#9a5f2c", leafLight: golden,
            bark: species.bark || "#5b432d", barkLight: species.barkLight || "#80613e",
            blossom: null, accent: autumn[1] || "#c08444",
        };
    }
    if (season === "winter") {
        return {
            leaf: null, leafLight: null,
            bark: species.bark || "#5b432d", barkLight: species.barkLight || "#80613e",
            blossom: null, accent: "#dce8ee",
        };
    }
    return {
        leaf: summer[0], leafLight: summer[1],
        bark: species.bark || "#5b432d", barkLight: species.barkLight || "#80613e",
        blossom: null, accent: summer[1],
    };
}

const NAME_PREFIXES = [
    "The Ember", "The Hollow", "The Rain", "The Gilded", "The Quiet", "The Elder",
    "The Wanderer's", "The Long", "The Green", "The Crowned", "The Mist", "The Stone",
    "The Amber", "The Silver", "The Weeping", "The Sunlit", "The North", "The Hearth",
];
const NAME_NOUNS = [
    "Crown", "Bough", "Harrow", "Watch", "Throne", "Hearth", "Song", "Sentinel",
    "Canopy", "Root", "Lantern", "Whisper", "Verdict", "Promise", "Cradle", "Bastion",
];
const NAME_TAILS = [
    "of the Long Wind", "of the Quiet Year", "of the Green Hour", "of the Old Road",
    "of the Rain's Edge", "of the Hearth Smoke", "of the First Thaw", "of the Last Light",
];

function nameFor(species, seed) {
    const random = rngFor((seed ^ 0xa5a5a5a5) >>> 0);
    const roll = random();
    if (roll < 0.30) return `${species.label} ${pick(NAME_TAILS, random)}`;
    if (roll < 0.58) return `${pick(NAME_PREFIXES, random)} ${species.label}`;
    return `${pick(NAME_PREFIXES, random)} ${pick(NAME_NOUNS, random)}`;
}

function stageLabel(stage) {
    return GROVE_AGE_STAGES.find(row => row.id === stage)?.label || "Mature";
}

function starRating(value) {
    const stars = clamp(Math.round(number(value, 1) * 2.4), 1, 5);
    return "★".repeat(stars) + "☆".repeat(5 - stars);
}

function goodsLabels(species) {
    const rows = (species.goods || [])
        .map(id => FOREST_GOODS[id]?.label)
        .filter(Boolean)
        .slice(0, 4);
    return rows.length ? rows : ["Leaf litter", "Shade"];
}

function narrativeFor(species, stage, season, goods) {
    const seasonLine = season === "spring"
        ? "New growth is breaking along the leader."
        : season === "autumn"
            ? "The canopy is turning, and the mast is almost ready."
            : season === "winter"
                ? "Bare boughs hold the shape of the summer that was."
                : "The wood is in full leaf and loud with insects.";
    const old = stage === "ancient"
        ? "The heartwood is hollow enough for owls, and the crown still feeds the wood."
        : stage === "sapling"
            ? "A young stem with a long memory already written in its roots."
            : "The stem has settled into the wood's own rhythm.";
    return `${old} ${seasonLine} ${goods.length ? `Its ${goods.slice(0, 2).join(" and ").toLowerCase()} are gathered here.` : ""}`.replace(/\s+/g, " ").trim();
}

function climateLine(species) {
    if (species.form === "conifer") return "Cold-tolerant; holds its needles through the snow.";
    if (species.form === "palm") return "Frost-shy; wants warm rain and a deep water table.";
    if (["acacia", "baobab", "camelthorn", "fever-tree"].includes(species.id)) return "Dry-country tree; stores water and shades the herd.";
    if (species.form === "scrub") return "A small tree of hedgerows, margins and hungry soil.";
    return "Broadleaf; follows the mast years and the wood's own succession.";
}

function formTransforms(form, random) {
    switch (form) {
        case "ancient": return { x: 1.17 + random() * 0.08, y: 1.12 + random() * 0.08, lean: (random() - 0.5) * 0.035 };
        case "slender": return { x: 0.82 + random() * 0.06, y: 1.10 + random() * 0.06, lean: (random() - 0.5) * 0.02 };
        case "wide": return { x: 1.16 + random() * 0.08, y: 0.90 + random() * 0.04, lean: (random() - 0.5) * 0.02 };
        case "windswept": return { x: 1.06 + random() * 0.06, y: 0.95 + random() * 0.04, lean: 0.04 + random() * 0.04 };
        default: return { x: 0.96 + random() * 0.08, y: 0.96 + random() * 0.08, lean: (random() - 0.5) * 0.025 };
    }
}

// A grove is more than one trunk. Two deterministic companions grow from the
// same realm seed: a young tree at the shoulder and a sapling in the clearing.
// They are real generated specimens with their own codes, not decorative
// copies of the hero.
const COMPANION_SPECIES = Object.freeze(["oak", "birch", "rowan", "maple", "linden", "elm", "willow"]);

function companionsFor(base, options, seed) {
    const random = rngFor((seed ^ 0x7f4a7c15) >>> 0);
    const companions = [];
    for (let index = 0; index < GROVE_COMPANION_COUNT; index++) {
        const available = COMPANION_SPECIES.filter(id => id !== base.species.id
            && id !== companions.at(-1)?.species.id && FOREST_SPECIES[id]);
        const speciesId = available[Math.floor(random() * available.length) % available.length] || "birch";
        const age = index === 0
            ? Math.max(18, Math.min(150, 42 + Math.floor(random() * 74)))
            : Math.max(8, Math.min(38, 13 + Math.floor(random() * 21)));
        const form = index === 0 ? (random() < 0.5 ? "natural" : "airy") : "slender";
        companions.push(generateGroveTree({
            seed: (seed ^ Math.imul(index + 1, 0x27d4eb2d)) >>> 0,
            speciesId,
            season: options.season,
            age,
            form,
            wind: clamp(number(options.wind, 0.45) * (0.72 + random() * 0.34), 0, 1),
            withGrafts: false,
            detail: "companion",
        }));
    }
    return Object.freeze(companions);
}

// The shoulder tree and sapling are generated on demand, after the hero's
// first paint. They are still a pure function of the hero, but they stay off
// the low-end open path.
export function generateGroveCompanions(specimen) {
    if (!specimen?.species?.id) return [];
    return companionsFor({ species: specimen.species }, {
        season: specimen.season,
        wind: specimen.wind,
    }, specimen.seed);
}

// Seasonal strips store the whole eight-frame sheet in `w` and the frame-local
// width in `frameW`; heirlooms already store one frame. Every generated scaffold
// and topology reads this exact entry so a source-frame coordinate means the
// same thing to the generator, the shadow, the authored canopy and the screen.
function sourceFrame(source, season, stable = false) {
    // A seasonal strip's winter frame is a few pixels narrower and its pivot is
    // higher. That is right for painting the authored winter sheet, but wrong
    // for the tree's skeleton: changing season must not shift every branch. The
    // topology reads the canonical summer frame and the renderer re-anchors it
    // to whichever authored pivot is on screen.
    const entry = stable
        ? (source.seasons?.summer || source.seasons?.spring || source.seasons?.autumn || source.seasons?.winter || null)
        : (source.seasons?.[season]
            || source.seasons?.summer
            || source.seasons?.spring
            || source.seasons?.autumn
            || source.seasons?.winter
            || null);
    return {
        entry,
        w: Math.max(1, Number(entry?.frameW) || Number(entry?.w) || Number(source.frameW) || source.w),
        h: Math.max(1, Number(entry?.h) || source.h),
        pivotX: Number(entry?.pivotX ?? source.pivotX),
        pivotY: Number(entry?.pivotY ?? source.pivotY),
    };
}

// The generated trunk is the tree's heart. Its root flare and the limbs that
// carry a graft are anchored in source-frame pixels, the same local space the
// scene uses after its pivot translate, so the scaffold scales and sways with
// every seasonal sheet.
function skeletonFor(source, grafts, random, season) {
    const frame = sourceFrame(source, season);
    const w = frame.w;
    const h = frame.h;
    const baseX = frame.pivotX;
    const baseY = frame.pivotY;
    const roots = [];
    // Two short root flares, not a starburst. They read as the generated trunk
    // meeting the clearing and stay behind the grown wood at every scale.
    for (let index = 0; index < 2; index++) {
        const side = index === 0 ? -1 : 1;
        const startX = baseX + side * w * 0.012;
        const startY = baseY - h * 0.008;
        const length = w * (0.026 + random() * 0.018);
        const endX = startX + side * length;
        const endY = baseY + h * (0.014 + random() * 0.012);
        roots.push(Object.freeze({
            startX: round(startX, 2), startY: round(startY, 2),
            controlX: round(startX + side * length * 0.46, 2),
            controlY: round(baseY + (endY - baseY) * 0.35, 2),
            endX: round(endX, 2), endY: round(endY, 2),
            width: round(w * (0.0025 + random() * 0.0015), 2),
        }));
    }
    // A graft limb is a two-tier branch: a curved main reach plus two short
    // forks at its outer third. The forks are generated topology, not texture,
    // and they stay behind the donor canopy. Graft limbs carry their donor
    // index so the renderer can withhold them until that canopy has decoded.
    const makeLimb = (startX, startY, controlX, controlY, endX, endY, width, kind, graftIndex) => {
        const t = 0.64;
        const mt = 1 - t;
        const forkX = mt * mt * startX + 2 * mt * t * controlX + t * t * endX;
        const forkY = mt * mt * startY + 2 * mt * t * controlY + t * t * endY;
        const forks = [];
        for (let index = 0; index < 2; index++) {
            const side = index === 0 ? -1 : 1;
            const reach = w * (0.018 + random() * 0.017);
            const forkEndX = forkX + side * reach;
            const forkEndY = forkY - h * (0.012 + random() * 0.022);
            forks.push(Object.freeze({
                startX: round(forkX, 2), startY: round(forkY, 2),
                controlX: round(forkX + side * reach * 0.46, 2),
                controlY: round(forkY - h * 0.006, 2),
                endX: round(forkEndX, 2), endY: round(forkEndY, 2),
                width: round(width * 0.55, 2),
            }));
        }
        return Object.freeze({
            kind, graftIndex,
            startX: round(startX, 2), startY: round(startY, 2),
            controlX: round(controlX, 2), controlY: round(controlY, 2),
            endX: round(endX, 2), endY: round(endY, 2),
            width: round(width, 2), forks: Object.freeze(forks),
        });
    };
    const limbs = [];
    if (grafts.length) {
        for (let index = 0; index < grafts.length; index++) {
            const graft = grafts[index];
            const startX = baseX + (random() - 0.5) * w * 0.035;
            const startY = baseY - h * (0.20 + random() * 0.055);
            const endX = baseX + graft.x * w;
            const endY = baseY + graft.y * h;
            limbs.push(makeLimb(
                startX, startY,
                (startX + endX) / 2 + (random() - 0.5) * w * 0.05,
                (startY + endY) / 2 - h * (0.005 + random() * 0.02),
                endX, endY, w * (0.008 + random() * 0.003), "graft", index,
            ));
        }
    }
    // This scaffold contributes only the root flare and graft carriers. The
    // crown itself is generated by topologyFor; adding a second set of inner
    // side branches here produced long strokes that read as floating wood.
    return Object.freeze({ roots: Object.freeze(roots), limbs: Object.freeze(limbs) });
}

// The hero is no longer an authored silhouette with a scaffold hidden inside.
// A specimen grows a complete branch tree from its seed: trunk, forked limbs,
// twigs, species habit, taper, gravity droop and leaf-cluster sites. The
// coordinates are source-frame pixels so the renderer can keep the sheets' pivot
// and scale while replacing only the silhouette those sheets used to carry.
const TOPOLOGY_LIMITS = Object.freeze({ segments: 140, clusters: 160 });

function habitFor(species, form) {
    if (species?.form === "conifer") return "conifer";
    if (species?.form === "palm") return "palm";
    if (species?.form === "bamboo") return "bamboo";
    if (species?.form === "weeping") return "weeping";
    if (species?.form === "banyan" || species?.form === "emergent") return "banyan";
    if (species?.form === "scrub" || species?.form === "understorey") return "scrub";
    if (species?.form === "airy") return "airy";
    if (species?.form === "vase" || species?.form === "columnar") return "vase";
    if (form === "wide" || species?.form === "broad") return "wide";
    return "broadleaf";
}

function topologyFor(source, species, age, form, season, random, seed, detail = "hero") {
    const frame = sourceFrame(source, season, true);
    // Foliage randomness is a separate stream from structural randomness. A
    // player changing season must not wake up to a different skeleton; only
    // bud density, leaf colour and falling particles should change.
    const clusterRandom = rngFor((seed ^ 0x27d4eb2f) >>> 0);
    const w = frame.w;
    const h = frame.h;
    const baseX = frame.pivotX;
    const baseY = frame.pivotY;
    const ageProgress = clamp((age - 6) / 300, 0, 1);
    const habit = habitFor(species, form);
    const isConifer = habit === "conifer";
    const isPalm = habit === "palm";
    const isBamboo = habit === "bamboo";
    const broadleaf = !isConifer && !isPalm && !isBamboo;
    const maxDepth = ageProgress < 0.12 ? 1 : ageProgress < 0.42 ? 2 : 3;
    // The hero is the full tree. A shoulder companion is still grown from its
    // seed but gets a smaller topology budget; two background trees must never
    // spend more per frame than the specimen the player is studying.
    const detailScale = detail === "companion" ? 0.52 : detail === "study" ? 0.46 : 1;
    const maxSegments = Math.round(TOPOLOGY_LIMITS.segments * detailScale);
    const segments = [];
    const clusters = [];
    const springSparse = season === "spring";
    const winterBare = season === "winter" && !isConifer;
    const seasonBudget = springSparse ? 0.58 : season === "winter" ? 0.76 : 1;
    const maxClusters = Math.round(TOPOLOGY_LIMITS.clusters * detailScale * (0.62 + ageProgress * 0.38) * seasonBudget);
    const leafSize = (0.55 + ageProgress * 0.38) * (isConifer ? 0.62 : isPalm ? 0.88 : 1);

    const addSegment = (parent, x1, y1, x2, y2, width1, width2, depth, kind, phase) => {
        if (segments.length >= maxSegments) return -1;
        const dx = x2 - x1;
        const dy = y2 - y1;
        const length = Math.max(1, Math.hypot(dx, dy));
        const bend = (random() - 0.5) * length * (isConifer ? 0.10 : 0.19);
        const id = segments.length;
        segments.push(Object.freeze({
            id,
            parent,
            x1: round(x1, 2), y1: round(y1, 2),
            cx: round((x1 + x2) / 2 - (dy / length) * bend, 2),
            cy: round((y1 + y2) / 2 + (dx / length) * bend, 2),
            x2: round(x2, 2), y2: round(y2, 2),
            w1: round(Math.max(0.35, width1), 2),
            w2: round(Math.max(0.22, width2), 2),
            depth,
            kind,
            phase: round(phase, 3),
            flex: round(
                (kind === "trunk" ? 0.12 : kind === "root" ? 0.06 : 0.62)
                    * (0.72 + random() * 0.56)
                    * (isConifer ? 0.72 : 1),
                3,
            ),
        }));
        return id;
    };

    const addCluster = (x, y, angle, size, branch, depth) => {
        // Build a generous candidate field, then select an even, deterministic
        // subset after the skeleton is complete. Capping during a depth-first
        // walk starves the last laterals and leaves one side of the crown bare.
        if (winterBare || clusters.length >= 360) return;
        if (springSparse && clusterRandom() < 0.28) return;
        const seasonSize = season === "spring" ? 0.72 : season === "autumn" ? 0.94 : season === "winter" ? 0.64 : 1;
        clusters.push(Object.freeze({
            id: clusters.length,
            x: round(x, 2), y: round(y, 2),
            angle: round(angle, 3),
            size: round(Math.max(0.28, size * leafSize * seasonSize), 3),
            branch,
            depth,
            phase: round(clusterRandom() * Math.PI * 2, 3),
            variant: Math.floor(clusterRandom() * 997),
            frameOffset: Math.floor(clusterRandom() * 8),
            tone: round(clusterRandom(), 3),
        }));
    };

    const addTwigCluster = (x, y, angle, width, depth, branch) => {
        // A twig tip carries a fan of clumps, not one stamped leaf sprite. The
        // offsets are small enough to overlap and read as one leafy spray, but
        // large enough that the crown has a soft, irregular edge.
        const clumps = broadleaf ? 3 : 2;
        const sideX = Math.cos(angle + Math.PI / 2);
        const sideY = Math.sin(angle + Math.PI / 2);
        for (let index = 0; index < clumps; index++) {
            const spread = index - (clumps - 1) / 2;
            const offset = spread * Math.max(7, width * 3.6);
            addCluster(
                x + sideX * offset + (clusterRandom() - 0.5) * width * 0.7,
                y + sideY * offset + (clusterRandom() - 0.5) * width * 0.45,
                angle + spread * 0.24,
                0.78 + clusterRandom() * 0.38,
                branch,
                depth,
            );
        }
    };

    const droopFor = (depth) => (habit === "weeping" ? 0.24 : habit === "airy" ? 0.065
        : habit === "wide" ? 0.08 : habit === "scrub" ? 0.15 : 0.12) * (0.65 + (3 - depth) * 0.10);
    const spreadFor = (depth) => {
        const base = isConifer ? 0.52 : isPalm ? 0.34 : isBamboo ? 0.30
            : habit === "airy" ? 0.68 : habit === "scrub" ? 0.72 : habit === "vase" ? 0.50 : 0.56;
        return base * (0.82 + random() * 0.36) * (depth <= 0 ? 0.88 : 1);
    };

    const growLimb = (parent, angle, length, width, depth, kind = "limb") => {
        if (segments.length >= maxSegments) return -1;
        const start = parent >= 0 ? segments[parent] : null;
        const startX = start ? start.x2 : baseX;
        const startY = start ? start.y2 : baseY;
        const endX = startX + Math.cos(angle) * length;
        const endY = startY + Math.sin(angle) * length;
        const id = addSegment(parent, startX, startY, endX, endY,
            width, width * (0.58 + random() * 0.16), depth, kind, random() * Math.PI * 2);
        if (id < 0) return -1;
        // Foliage sits along the branch, not only at its last twig. The fork
        // points are where a real oak carries most of its leaf mass, and using
        // them keeps the crown from hollowing out as the skeleton grows.
        const forkChance = depth <= 0 ? 1 : depth === 1 ? 0.82 : depth === 2 ? 0.54 : 0.22;
        if (clusterRandom() < forkChance) {
            addCluster(endX, endY, angle, 0.78 + clusterRandom() * 0.40, id, depth);
        }
        if (depth <= 0 || segments.length >= maxSegments - 2) {
            addTwigCluster(endX, endY, angle, width, depth, id);
            if (habit === "banyan" && random() < 0.26) {
                const fall = Math.max(h * 0.12, endY - baseY - h * 0.02);
                addSegment(id, endX, endY, endX + (random() - 0.5) * w * 0.025, endY + fall,
                    width * 0.20, width * 0.10, depth + 1, "root", random() * 6.28);
            }
            return id;
        }
        const childCount = depth >= 2 && random() < 0.17 ? 3 : 2;
        for (let child = 0; child < childCount; child++) {
            const side = childCount === 2 ? (child === 0 ? -1 : 1) : child - 1;
            const childAngle = angle
                + side * spreadFor(depth) * (0.74 + random() * 0.42)
                + droopFor(depth);
            growLimb(
                id,
                childAngle,
                length * (0.62 + random() * 0.12) * (isConifer ? 0.88 : 1),
                width * (0.58 + random() * 0.08),
                depth - 1,
                "limb",
            );
        }
        // A mid-limb clump fills the crown without waiting for the last twig.
        if (depth === 1 && random() < 0.55) {
            addCluster(endX, endY, angle, 0.66 + clusterRandom() * 0.28, id, depth);
        }
        if (habit === "weeping" && depth <= 1) {
            const hangLength = length * (0.52 + random() * 0.30);
            addSegment(id, endX, endY, endX + (random() - 0.5) * length * 0.18, endY + hangLength,
                width * 0.30, width * 0.16, depth + 1, "twig", random() * 6.28);
            addTwigCluster(endX, endY + hangLength, Math.PI / 2, width * 0.4, depth, id);
        }
        return id;
    };

    const trunkCount = isPalm ? 5 : isBamboo ? 7 : 6;
    const trunkHeight = h * (0.36 + ageProgress * 0.20)
        * (isBamboo ? 1.08 : isPalm ? 1.04 : habit === "scrub" ? 0.76 : habit === "airy" ? 1.05 : habit === "vase" ? 1.04 : 1);
    const trunkWidth = w * (isConifer ? 0.060 : isPalm ? 0.034 : isBamboo ? 0.028 : form === "wide" ? 0.054 : 0.048);
    const trunkPhase = random() * Math.PI * 2;
    const trunkNodes = [];
    let parent = -1;
    let cursorX = baseX;
    let cursorY = baseY;
    for (let index = 0; index < trunkCount; index++) {
        const t = (index + 1) / trunkCount;
        const x = baseX
            + Math.sin(t * Math.PI * 0.92 + trunkPhase) * w * 0.012
            + (form === "windswept" ? Math.sin(t * Math.PI) * w * 0.025 : 0)
            + (random() - 0.5) * w * 0.006;
        const y = baseY - trunkHeight * t;
        const id = addSegment(parent, cursorX, cursorY, x, y,
            trunkWidth * (1 - t * 0.30), trunkWidth * (1 - (t + 1 / trunkCount) * 0.30),
            0, "trunk", trunkPhase + index * 0.42);
        if (id < 0) break;
        trunkNodes.push(id);
        parent = id;
        cursorX = x;
        cursorY = y;
    }

    if (isPalm) {
        const crownX = cursorX;
        const crownY = cursorY;
        const fronds = 8 + Math.floor(random() * 3);
        for (let index = 0; index < fronds; index++) {
            const angle = -Math.PI + ((index + 0.5) / fronds) * Math.PI + (random() - 0.5) * 0.18;
            growLimb(parent, angle, trunkHeight * (0.28 + random() * 0.12), trunkWidth * 0.22, 1, "frond");
        }
        addTwigCluster(crownX, crownY, -Math.PI / 2, trunkWidth, 0, parent);
    } else {
        const lateralTarget = clamp(
            Math.round(3 + ageProgress * 5 + (habit === "wide" ? 1 : 0)
                + (habit === "scrub" ? 2 : habit === "airy" ? 1 : 0)
                + (form === "ancient" ? 1 : 0)),
            3, 9,
        );
        const usableNodes = trunkNodes.slice(1, Math.max(2, trunkNodes.length - (isConifer ? 0 : 1)));
        for (let index = 0; index < lateralTarget; index++) {
            const node = usableNodes[index % usableNodes.length];
            if (node === undefined) break;
            const t = (index + 1) / (lateralTarget + 1);
            const side = index % 2 === 0 ? -1 : 1;
            const angle = isConifer
                ? (side > 0 ? 0.60 + random() * 0.34 : Math.PI - 0.60 - random() * 0.34)
                : -Math.PI / 2 + side * (0.62 + random() * 0.36 + (habit === "wide" ? 0.16 : 0))
                    + (habit === "vase" ? -0.10 : 0);
            const length = trunkHeight * (isConifer ? 0.18 + random() * 0.07
                : habit === "scrub" ? 0.18 + random() * 0.08
                    : habit === "airy" ? 0.24 + random() * 0.10
                        : 0.20 + random() * 0.08)
                * (1 - t * 0.24);
            const width = trunkWidth * (isConifer ? 0.46 : 0.40) * (1 - t * 0.20);
            growLimb(node, angle, length, width, maxDepth, isConifer ? "needle" : "limb");
        }
        // The leader gives the crown a top instead of a flat row of laterals.
        growLimb(parent,
            -Math.PI / 2 + (random() - 0.5) * 0.25,
            trunkHeight * (isConifer ? 0.14 : 0.18),
            trunkWidth * 0.34,
            Math.max(1, maxDepth - 1),
            isConifer ? "needle" : "limb");
    }

    if (clusters.length > maxClusters) {
        const pool = clusters.slice();
        for (let index = pool.length - 1; index > 0; index--) {
            const swap = Math.floor(clusterRandom() * (index + 1));
            [pool[index], pool[swap]] = [pool[swap], pool[index]];
        }
        const chosen = pool.slice(0, maxClusters).sort((a, b) => a.id - b.id);
        clusters.length = 0;
        clusters.push(...chosen);
    }

    const xs = segments.flatMap(segment => [segment.x1, segment.x2]);
    const ys = segments.flatMap(segment => [segment.y1, segment.y2]);
    let topologyHash = 2166136261;
    for (const segment of segments) {
        for (const value of [segment.x1, segment.y1, segment.x2, segment.y2, segment.w1, segment.w2]) {
            topologyHash ^= Math.round(value * 10) | 0;
            topologyHash = Math.imul(topologyHash, 16777619) >>> 0;
        }
    }
    for (const cluster of clusters) {
        topologyHash ^= Math.round(cluster.x * 10) | 0;
        topologyHash = Math.imul(topologyHash, 16777619) >>> 0;
        topologyHash ^= Math.round(cluster.y * 10) | 0;
        topologyHash = Math.imul(topologyHash, 16777619) >>> 0;
    }
    return Object.freeze({
        version: 1,
        habit,
        frame: Object.freeze({ w, h, pivotX: baseX, pivotY: baseY }),
        base: Object.freeze({ x: round(baseX, 2), y: round(baseY, 2) }),
        height: round(trunkHeight, 2),
        crownWidth: round(Math.max(...xs) - Math.min(...xs), 2),
        top: round(Math.min(...ys), 2),
        segments: Object.freeze(segments),
        clusters: Object.freeze(clusters),
        hash: topologyHash >>> 0,
        limits: Object.freeze({ segments: maxSegments, clusters: maxClusters }),
    });
}

// Grafting is the generator's answer to a world of only eight hand-drawn
// trees. A specimen keeps its own trunk and central crown, then borrows one or
// two side crowns from the other owned heirloom sheets. The side crowns are
// scaled, mirrored, tinted and animated independently, so every seed produces
// a silhouette the artist never drew while every leaf still belongs to her.
function graftsFor(source, species, season, age, random) {
    if (source.artKind !== "heirloom" || season === "winter" || age < 30) return [];
    const donors = HEIRLOOM_SOURCES.filter(row => row.id !== source.id);
    if (!donors.length) return [];
    const count = Math.min(GROVE_GRAFT_LIMIT, age >= 220 ? 2 : 1);
    const spread = ["wide", "ancient"].includes(species.form) ? 1.18 : 1;
    const grafts = [];
    for (let index = 0; index < count; index++) {
        // Two grafts must borrow two different crowns. Reusing the same donor on
        // both sides would read as a mirrored duplicate rather than a graft.
        const pool = donors.filter(row => !grafts.some(graft => graft.sourceId === row.id));
        const donor = pool[Math.floor(random() * pool.length) % pool.length];
        const side = index === 0 ? (random() < 0.5 ? -1 : 1) : (grafts[0]?.side || 1) * -1;
        const scale = 0.34 + random() * 0.18;
        const dx = side * (0.055 + random() * 0.09) * spread;
        const dy = -(0.20 + random() * 0.10 + index * 0.025);
        grafts.push(Object.freeze({
            sourceId: donor.id,
            side,
            x: round(dx, 4),
            y: round(dy, 4),
            scale: round(scale, 3),
            flip: side > 0 ? random() < 0.58 : random() < 0.42,
            frameOffset: Math.floor(random() * 8),
            alpha: round(0.80 + random() * 0.16, 2),
            phase: round(random() * Math.PI * 2, 3),
            tintStrength: season === "summer" ? 0 : season === "autumn" ? 0.60 : 0.36,
            width: donor.w,
            height: donor.h,
            frames: donor.frames,
            pivotX: donor.pivotX,
            pivotY: donor.pivotY,
        }));
    }
    return grafts;
}

/**
 * Grow a deterministic specimen. Every draw in the Atelier goes through this
 * function, including the three realm studies and the seed codes players share.
 */
export function generateGroveTree(options = {}) {
    const seed = clamp(
        Math.floor(number(options.seed, groveSeedFromText(options.code || "KAC-GROVE"))),
        GROVE_SEED_MIN, GROVE_SEED_MAX,
    );
    const species = FOREST_SPECIES[options.speciesId] || FOREST_SPECIES.oak;
    const season = GROVE_SEASONS.includes(options.season) ? options.season : "summer";
    const form = GROVE_FORMS.some(row => row.id === options.form) ? options.form : "natural";
    const age = clamp(Math.round(number(options.age, 120)), GROVE_AGE_STAGES[0].min, GROVE_AGE_STAGES[3].max);
    const stage = groveAgeStage(age).id;
    const wind = clamp(number(options.wind, 0.45), 0, 1);
    const random = rngFor(seed);
    const source = resolveSource(species, seed, options.silhouetteId);
    const palette = paletteFor(species, season, random);
    const formScale = formTransforms(form, random);
    const ageProgress = clamp((age - 6) / 300, 0, 1);
    const heightM = round(clamp(
        (3.2 + number(species.height, 1) * 19) * (0.45 + ageProgress * 0.82) * formScale.y,
        1.4, 52,
    ), 1);
    const crownM = round(clamp(
        heightM * (0.34 + number(species.crown, 1) * 0.22) * formScale.x,
        0.8, 30,
    ), 1);
    const trunkCm = Math.round(clamp(
        5 + heightM * (1.1 + number(species.trunk, 1) * 0.9) * (0.55 + ageProgress * 0.8),
        4, 360,
    ));
    const goods = goodsLabels(species);
    const graftRandom = rngFor((seed ^ 0xd1b54a35) >>> 0);
    const grafts = options.withGrafts === false ? [] : graftsFor(source, species, season, age, graftRandom);
    const skeleton = skeletonFor(source, grafts, rngFor((seed ^ 0x9e3779b9) >>> 0), season);
    const topology = topologyFor(
        source,
        species,
        age,
        form,
        season,
        rngFor((seed ^ 0x85ebca6b) >>> 0),
        seed,
        options.detail === "companion" ? "companion" : options.detail === "study" ? "study" : "hero",
    );
    const leafDensity = season === "winter"
        ? 0
        : round(clamp((0.64 + ageProgress * 0.30 + random() * 0.10) * (season === "spring" ? 0.84 : 1), 0.36, 1), 2);
    const code = `${groveSeedToCode(seed)}-${groveSpeciesCode(species.id)}`;
    const name = nameFor(species, seed);

    return Object.freeze({
        version: 1,
        seed, code,
        name,
        species: Object.freeze({
            id: species.id,
            label: species.label,
            latin: species.latin,
            form: species.form,
        }),
        season,
        form,
        stage,
        stageLabel: stageLabel(stage),
        age,
        wind,
        heightM,
        crownM,
        trunkCm,
        leafDensity,
        lean: round(formScale.lean, 4),
        scale: Object.freeze({
            x: round(formScale.x, 3),
            y: round(formScale.y, 3),
        }),
        palette: Object.freeze(palette),
        source: Object.freeze({
            id: source.id,
            label: source.label,
            artKind: source.artKind,
            group: source.group || source.kind || "",
        }),
        grafts: Object.freeze(grafts),
        skeleton,
        topology,
        traits: Object.freeze({
            timber: species.timber || 1,
            timberStars: starRating(species.timber),
            firewood: species.firewood || 1,
            charcoal: species.charcoal || 1,
            goods: Object.freeze(goods),
            understory: Object.freeze((species.understory || []).slice(0, 3)),
            wildlife: species.form === "conifer" ? "Crossbills, red squirrels, bark beetles" : "Songbirds, moths, saproxylic beetles",
        }),
        climateLine: climateLine(species),
        narrative: narrativeFor(species, stage, season, goods),
    });
}

export const GROVE_SPECIES_OPTIONS = Object.freeze(
    Object.values(FOREST_SPECIES)
        .sort((a, b) => a.label.localeCompare(b.label))
        .map(species => Object.freeze({ id: species.id, label: species.label, form: species.form }))
);

