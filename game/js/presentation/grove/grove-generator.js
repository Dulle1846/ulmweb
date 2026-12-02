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
    if (explicit) return explicit;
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

// The authored trunk is the tree's heart, but its roots and the limbs that
// carry a graft are grown structurally. Coordinates are in source-frame pixels,
// the same local space drawSpecimen uses after its pivot translate, so one
// skeleton scales and sways with every sheet.
function skeletonFor(source, grafts, random, season) {
    // Seasonal strips store the whole eight-frame sheet in `w` and the
    // frame-local width in `frameW`; heirlooms already store one frame. Using
    // the sheet width as the skeleton frame threw root flares and limbs far
    // outside the authored tree on every seasonal companion. Read the exact
    // seasonal entry, including its frame-local pivot.
    const entry = source.seasons?.[season]
        || source.seasons?.summer
        || source.seasons?.spring
        || source.seasons?.autumn
        || source.seasons?.winter
        || null;
    const w = Math.max(1, Number(entry?.frameW) || Number(entry?.w) || Number(source.frameW) || source.w);
    const h = Math.max(1, Number(entry?.h) || source.h);
    const baseX = Number(entry?.pivotX ?? source.pivotX);
    const baseY = Number(entry?.pivotY ?? source.pivotY);
    const roots = [];
    // Two short root flares, not a starburst. They read as the trunk meeting
    // the clearing and stay behind the authored wood at every scale.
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
    // The authored sheets already carry their own branch silhouette, including
    // the bare winter tree. Adding generated inner limbs on top produced long
    // floating strokes where the hand-drawn trunk bends away from the centerline.
    // The structural scaffold therefore contributes roots and graft carriers,
    // not a second set of side branches.
    return Object.freeze({ roots: Object.freeze(roots), limbs: Object.freeze(limbs) });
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

