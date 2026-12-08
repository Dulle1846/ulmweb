// The Goblin Tide — authored ecology and culture for the migration waves.
//
// The data here is deliberately small and readable. The simulation owns the
// numbers that change, while this module owns what the player can learn about a
// tribe: what it eats, what it fears, what it will trade and how it reads the
// land. No presentation file invents a second vocabulary.

export const GOBLIN_TIDE_VERSION = 1;

export const GOBLIN_TRIBES = Object.freeze([
    Object.freeze({
        id: "mossfang",
        name: "Mossfang",
        epithet: "the antler-kin",
        totem: "antler",
        colour: "#8da267",
        accent: "#d8c58c",
        temperament: "wary",
        greeting: "They answer a raised open hand with a whistle from the fern line.",
        temperamentNote: "Wary of open ground and iron. A quiet wood and a gift of food buy more than a sword.",
        preference: Object.freeze(["forest", "dense-forest", "taiga", "meadow"]),
        aversion: Object.freeze(["rock", "snow", "desert"]),
        forage: 1.12,
        speed: 0.82,
        aggression: 0.34,
        gift: "amber",
        demand: "resin, hazel and old antler",
        taboo: "iron",
        craft: "amber beads and birch-bark quivers",
        cue: "A low wooden knock answers from the ferns.",
        campCue: "Their fires are small and banked with green wood.",
        memory: "Mossfang remembers a wood that was cut while they slept.",
    }),
    Object.freeze({
        id: "ashgrin",
        name: "Ashgrin",
        epithet: "the cinder-kin",
        totem: "ember",
        colour: "#b77a52",
        accent: "#e5c079",
        temperament: "bold",
        greeting: "They beat a charred stick against a shield and wait to see what you do.",
        temperamentNote: "Bold in dry grass and burned ground. They respect strength, but never forget a burned camp.",
        preference: Object.freeze(["desert", "beach", "rock", "grass"]),
        aversion: Object.freeze(["swamp", "forest"]),
        forage: 0.88,
        speed: 1.08,
        aggression: 0.78,
        gift: "obsidian",
        demand: "charcoal, iron and a promise not to burn their road",
        taboo: "deep water",
        craft: "obsidian blades and fire-hardened spears",
        cue: "A cracked horn sounds once, then the grass answers with small feet.",
        campCue: "Their camp smells of charcoal and wet ash.",
        memory: "Ashgrin counts every fire that crosses its road.",
    }),
    Object.freeze({
        id: "reedcackle",
        name: "Reedcackle",
        epithet: "the reed-kin",
        totem: "heron",
        colour: "#6f9c9a",
        accent: "#d7d6a5",
        temperament: "curious",
        greeting: "A child laughs from the reeds; an adult repeats the sound a moment later.",
        temperamentNote: "Curious at the waterline. They trade fish and salt, but a dry well makes them bold.",
        preference: Object.freeze(["swamp", "beach", "forest", "meadow"]),
        aversion: Object.freeze(["rock", "snow", "desert"]),
        forage: 1.03,
        speed: 0.94,
        aggression: 0.46,
        gift: "salt",
        demand: "fish, reed and clean water",
        taboo: "fire in the nest",
        craft: "woven mats, fish hooks and salt cakes",
        cue: "A wet, three-note laugh carries over the reeds.",
        campCue: "Nets hang between the tents and the water keeps time.",
        memory: "Reedcackle knows which wells stayed sweet through the drought.",
    }),
]);

export const GOBLIN_TRIBE_BY_ID = Object.freeze(Object.fromEntries(
    GOBLIN_TRIBES.map(tribe => [tribe.id, tribe])
));

export const GOBLIN_WAVE_STAGES = Object.freeze([
    "gathering", "migrating", "camped", "settling", "broken",
]);

export const GOBLIN_STAGE_LABELS = Object.freeze({
    gathering: "Gathering",
    migrating: "On the move",
    camped: "Camped",
    settling: "Settling",
    broken: "Broken",
});

export const GOBLIN_WAVE_NAMES = Object.freeze([
    "Antler Tide", "Long Drums", "Reed Procession", "Ash Road",
    "Hazel Crossing", "Cinder Step", "Heron Line", "Old Ford",
    "Bramble Walk", "Charcoal March", "Salt Road", "Green Crossing",
]);

export const GOBLIN_EVENT_TEXT = Object.freeze([
    "scouts taste the wind and choose a lower path",
    "the young fall quiet while the foragers work the edge",
    "a horn answers from the next ridge",
    "they leave a ring of cold ash and move before dawn",
    "one band splits to follow a remembered waterline",
    "a totem is planted at the crossing and watched until dusk",
]);

export const GOBLIN_ACTION_COSTS = Object.freeze({
    tribute: Object.freeze({ food: 10, gold: 3 }),
    guide: Object.freeze({ gold: 8 }),
    drive: Object.freeze({ food: 2 }),
    barter: Object.freeze({ food: 5 }),
});

export const GOBLIN_REWARD = Object.freeze({
    barterGold: 7,
    barterRegard: 3,
    tributeRegard: 9,
    guideRegard: 6,
    driveRegard: -18,
});

export function goblinTribe(id) {
    return GOBLIN_TRIBE_BY_ID[id] || GOBLIN_TRIBES[0];
}

export function goblinWaveName(serial, tribeId = "mossfang") {
    const index = Math.abs(Math.floor(Number(serial) || 0)) % GOBLIN_WAVE_NAMES.length;
    return goblinTribe(tribeId).name + " " + GOBLIN_WAVE_NAMES[index];
}

export function goblinStageLabel(stage) {
    return GOBLIN_STAGE_LABELS[stage] || "Unknown";
}

export function goblinTemperamentLabel(value) {
    return String(value || "wary").toUpperCase();
}
