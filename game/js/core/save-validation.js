// Pure, DOM-free validation and normalization for imported realm snapshots.
// Validation never changes its input. Normalization returns a shallow copy
// with new resource maps and must run before the snapshot is loaded.
import { TYPE } from "./types.js";
import { ROAD_TYPES } from "../systems/roads.js";
import { parseTileId } from "../world/coordinates.js";
import { validateSettlementOwnersSnapshot } from "../systems/settlement-owners.js";
import { validateCitySnapshot } from "../systems/logistics.js";
import { validateResourceGeographySnapshot } from "../systems/resource-geography.js";
import { validateForestFaunaSnapshot } from "../systems/forest-fauna.js";
import { validateGoblinTideSnapshot } from "../systems/goblin-tide.js";
import { validateForestGatheringSnapshot } from "../systems/forest-gathering.js";
import { validateForestSuccessionSnapshot } from "../systems/forest-succession.js";
import { validateTreeVegetationSnapshot } from "../systems/tree-vegetation.js";
import { validateGeologySnapshot } from "../systems/geology.js";
import { validateWaterSnapshot } from "../systems/water.js";
import { validateSwampWorksSnapshot } from "../world/swamp-works.js";
import { validateMountainWorksSnapshot } from "../world/mountain-works.js";
import { validateVolcanoWorksSnapshot } from "../world/volcano-works.js";
import { validateCoastWorksSnapshot } from "../world/coast-works.js";
import { validatePannage } from "../systems/forest-pannage.js";
import { validateMilitaryState } from "../systems/military.js";
import { validateEspionageState } from "../systems/espionage.js";
import { validateNobilityState } from "../systems/nobility.js";
import { validateHealthState } from "../systems/health.js";
import { validateFaithState } from "../systems/faith.js";
import { validateJusticeState } from "../systems/justice.js";
import { validateIdentity } from "../systems/identity.js";
import { validateResearchState } from "../systems/research.js";
import { validateLegacyState } from "../systems/legacy.js";
import { validatePopulationState } from "../systems/population-register.js";
import { validateRealmCycleState } from "../systems/realm-cycle.js";
import { validateDisasterRecoveryState } from "../systems/disaster-recovery.js";
import { validateSpecialBiomeState } from "../systems/special-biome-state.js";
import { validateBiomeAtlasSnapshot } from "../systems/biome-resource-state.js";
import { validateForestLegacySnapshot } from "../systems/forest-legacy.js";
import { validateBiomeFrontierSnapshot } from "../systems/biome-frontiers.js";
import { validateExplorationSnapshot } from "../systems/exploration.js";
import { validateAiChronicleState } from "./ai-chronicle-state.js";
import { validateEventTimelineState } from "./event-timeline.js";
import { validateScenarioState } from "../systems/scenario.js";
import { validateWorldMapSnapshot } from "../systems/world-map.js";
import { validateRegionalSnapshot } from "../systems/regional-simulation.js";
import { validateCraftedItems } from "../systems/item-lexicon.js";
import { COUNCIL_DOCKET_LIMIT, COUNCIL_HISTORY_LIMIT } from "../systems/council-laws.js";
import { DIPLOMATIC_REALMS } from "../systems/diplomacy-config.js";
import { DIPLOMACY_MISSION_LIMIT, DIPLOMACY_MISSION_GOALS, DIPLOMACY_MISSION_STAGES } from "../systems/diplomacy.js";
import { ROYAL_CURRICULA, ROYAL_EDUCATION_HISTORY_LIMIT, ROYAL_EDUCATION_LIMIT, ROYAL_EDUCATION_STAGES } from "../systems/royal-education.js";
import { resolveWorldDimensions } from "../world/terrain-model.js";
import { deriveWorldIdentity, validateWorldEnvelopeSnapshot } from "../world/world-envelope.js";
import {
    FRONTIER_GENERATOR_VERSIONS, FRONTIER_LEGACY_EXPLORED_LIMIT, FRONTIER_LIMIT,
    FRONTIER_MAX_EXPLORED_CHUNKS, decodeFrontierChunkBits, frontierBitsPopcount,
    frontierChunkBitsWithinWorld, frontierChunkKey, isFrontierChunkCoordinate,
    isSupportedFrontierGeneratorVersion,
} from "../world/frontier.js";

export const SAVE_SCHEMA_VERSION = 20;

const RESOURCE_KEYS = Object.freeze(["wood", "stone", "gold", "food"]);
const RESOURCE_KEY_SET = new Set(RESOURCE_KEYS);
const NUMERIC_STRING = /^-?(?:\d+)(?:\.\d+)?$/;
const MAX_SAFE_BALANCE = Number.MAX_SAFE_INTEGER;
const SAVE_MOBILE_TYPES = new Set([
    TYPE.VILLAGER, TYPE.GUARD, TYPE.ARCHER, TYPE.KNIGHT, TYPE.PRIEST,
    TYPE.DRAGON, TYPE.DEER, TYPE.GOBLIN, TYPE.ORC, TYPE.TROLL
]);

export class SaveValidationError extends Error {
    constructor(message, { code = "SAVE_VALIDATION_FAILED", field = null, valueType = null, phase = "snapshot", saveVersion = null } = {}) {
        super(message);
        this.name = "SaveValidationError";
        this.code = code;
        this.field = field;
        this.valueType = valueType;
        this.phase = phase;
        this.saveVersion = saveVersion;
    }
}

function typeOf(value) {
    if (value === null) return "null";
    if (Array.isArray(value)) return "array";
    return typeof value;
}

function fail(message, details = {}) {
    throw new SaveValidationError(message, details);
}

function invalidResource(message, field, value, code = "INVALID_RESOURCE_VALUE") {
    fail(message + " Your current realm was not changed.", {
        code, field, valueType: typeOf(value), phase: "resources"
    });
}

function normalizeResourceValue(value, field, { allowNegative = false } = {}) {
    if (typeof value === "number") {
        if (!Number.isFinite(value)) invalidResource("Save data contains an invalid " + field + " resource balance.", field, value);
        if (!allowNegative && value < 0) invalidResource("Save data contains a negative " + field + " resource balance.", field, value);
        if (Math.abs(value) > MAX_SAFE_BALANCE) invalidResource("Save data contains an out-of-range " + field + " resource balance.", field, value, "RESOURCE_OUT_OF_RANGE");
        return value;
    }
    if (typeof value === "string") {
        if (!NUMERIC_STRING.test(value)) invalidResource("Save data contains an invalid " + field + " resource balance.", field, value);
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) invalidResource("Save data contains an invalid " + field + " resource balance.", field, value);
        if (!allowNegative && numeric < 0) invalidResource("Save data contains a negative " + field + " resource balance.", field, value);
        if (Math.abs(numeric) > MAX_SAFE_BALANCE) invalidResource("Save data contains an out-of-range " + field + " resource balance.", field, value, "RESOURCE_OUT_OF_RANGE");
        return numeric;
    }
    invalidResource("Save data contains an invalid " + field + " resource balance.", field, value);
}

// Builds a new map. The input map is never written to, including when a later
// key turns out to be invalid.
function normalizeResourceMap(resources, label, { allowNegative = false } = {}) {
    if (resources === undefined) return undefined;
    if (!resources || typeof resources !== "object" || Array.isArray(resources)) {
        fail("Save data contains an invalid " + label + " map.", { code: "INVALID_RESOURCE_MAP", field: label, valueType: typeOf(resources), phase: "resources" });
    }
    for (const key of Object.keys(resources)) {
        if (!RESOURCE_KEY_SET.has(key)) {
            fail("Save data contains an unknown " + label + " key: " + key + ".", { code: "UNKNOWN_RESOURCE_KEY", field: label + "." + key, valueType: "key", phase: "resources" });
        }
    }
    const normalized = { ...resources };
    for (const key of RESOURCE_KEYS) {
        if (!Object.prototype.hasOwnProperty.call(resources, key)) continue;
        normalized[key] = normalizeResourceValue(resources[key], allowNegative ? label + "." + key : key, { allowNegative });
    }
    return normalized;
}

function validateResourceMap(resources, label, options = {}) {
    normalizeResourceMap(resources, label, options);
}

// Returns a new snapshot object. The resource maps are copied because those
// need normalization; the city ledger is copied only when retired currency rows
// are removed. The input snapshot and the live game state are never used as
// normalization targets.
export function normalizeSaveSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return snapshot;
    const normalized = { ...snapshot };
    if (Object.prototype.hasOwnProperty.call(snapshot, "resources")) {
        normalized.resources = normalizeResourceMap(snapshot.resources, "resources");
    }
    if (Object.prototype.hasOwnProperty.call(snapshot, "incomeThisTick")) {
        normalized.incomeThisTick = normalizeResourceMap(snapshot.incomeThisTick, "incomeThisTick", { allowNegative: true });
    }
    // 3.61.0 briefly booked market gold as a physical good. Gold is currency,
    // not a GOOD_KEY, so a save from that window must drop those rows before
    // validation instead of becoming unloadable. Keep the original snapshot
    // untouched; restoreCity receives the filtered copy.
    const city = snapshot.city;
    const logistics = city && typeof city === "object" && !Array.isArray(city) ? city.logistics : null;
    if (logistics && typeof logistics === "object" && !Array.isArray(logistics) && Array.isArray(logistics.ledger)) {
        const ledger = logistics.ledger.filter(entry => !(entry && typeof entry === "object" && entry.good === "gold"));
        if (ledger.length !== logistics.ledger.length) {
            normalized.city = { ...city, logistics: { ...logistics, ledger } };
        }
    }
    return normalized;
}

function validateDomainSnapshot(snapshot, phase, validator) {
    try {
        validator(snapshot);
    } catch (error) {
        if (error instanceof SaveValidationError) throw error;
        fail(error?.message || "Save data contains an invalid " + phase + " state.", {
            code: "SAVE_VALIDATION_FAILED", phase, valueType: typeof snapshot
        });
    }
}

export function validateSaveSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
        fail("Save data is not a valid realm object.", { code: "INVALID_SNAPSHOT", phase: "structure", valueType: typeOf(snapshot) });
    }
    if (snapshot.saveSchemaVersion !== undefined) {
        const version = Number(snapshot.saveSchemaVersion);
        if (!Number.isSafeInteger(version) || version < 0) {
            fail("Save data has an invalid save schema version.", { code: "INVALID_SAVE_VERSION", field: "saveSchemaVersion", valueType: typeOf(snapshot.saveSchemaVersion), phase: "structure" });
        }
        if (version > SAVE_SCHEMA_VERSION) {
            fail("Save data was written by a newer game build (schema " + version + ").", { code: "NEWER_SAVE_VERSION", field: "saveSchemaVersion", valueType: typeOf(snapshot.saveSchemaVersion), phase: "structure", saveVersion: version });
        }
    }
    if (!Number.isSafeInteger(Number(snapshot.worldSeed)) || Number(snapshot.worldSeed) <= 0) {
        fail("Save data has an invalid world seed.", { code: "INVALID_WORLD_SEED", field: "worldSeed", valueType: typeOf(snapshot.worldSeed), phase: "structure" });
    }
    if (snapshot.timeOfDay !== undefined) {
        const hour = Number(snapshot.timeOfDay);
        if (!Number.isFinite(hour) || hour < 0 || hour >= 24) {
            fail("Save data has an invalid time of day.", { code: "INVALID_TIME_OF_DAY", field: "timeOfDay", valueType: typeOf(snapshot.timeOfDay), phase: "structure" });
        }
    }
    if (!Array.isArray(snapshot.entities) || snapshot.entities.length > 900) {
        fail("Save data has an invalid or oversized entity list.", { code: "INVALID_ENTITY_LIST", field: "entities", valueType: typeOf(snapshot.entities), phase: "entities" });
    }
    let mobile = 0;
    const validTypes = new Set(Object.values(TYPE));
    for (const [index, dto] of snapshot.entities.entries()) {
        if (!dto || typeof dto !== "object" || !validTypes.has(dto.type) || !Number.isFinite(dto.x) || !Number.isFinite(dto.y)) {
            fail("Save data contains an invalid entity at position " + index + ".", { code: "INVALID_ENTITY", field: "entities[" + index + "]", valueType: typeOf(dto), phase: "entities" });
        }
        if (!dto.dead && SAVE_MOBILE_TYPES.has(dto.type)) mobile++;
        if (dto.layout !== undefined && dto.layout !== null && (typeof dto.layout !== "object" || !Array.isArray(dto.layout.cells) || dto.layout.cells.length > 225)) {
            fail("Save data contains an invalid floor plan at position " + index + ".", { code: "INVALID_LAYOUT", field: "entities[" + index + "].layout", valueType: typeOf(dto.layout), phase: "entities" });
        }
        if (dto.roomFurniture !== undefined && dto.roomFurniture !== null && (typeof dto.roomFurniture !== "object" || Array.isArray(dto.roomFurniture) || Object.keys(dto.roomFurniture).length > 64)) {
            fail("Save data contains invalid room furniture at position " + index + ".", { code: "INVALID_FURNITURE", field: "entities[" + index + "].roomFurniture", valueType: typeOf(dto.roomFurniture), phase: "entities" });
        }
        if (dto.materialized !== undefined && dto.materialized !== null && typeof dto.materialized !== "boolean") {
            fail("Save data contains an invalid materialised marker at position " + index + ".", { code: "INVALID_ENTITY", field: "entities[" + index + "].materialized", valueType: typeOf(dto.materialized), phase: "entities" });
        }
        for (const field of ["materializedRole", "materializedChunk", "materializedPolity"]) {
            if (dto[field] !== undefined && dto[field] !== null && (typeof dto[field] !== "string" || dto[field].length > 64)) {
                fail("Save data contains an invalid materialised field at position " + index + ".", { code: "INVALID_ENTITY", field: "entities[" + index + "]." + field, valueType: typeOf(dto[field]), phase: "entities" });
            }
        }
    }
    if (mobile > 420) {
        fail("Save data exceeds the supported mobile population limit.", { code: "MOBILE_LIMIT", field: "entities", phase: "entities" });
    }

    validateResourceMap(snapshot.resources, "resources");
    // incomeThisTick is a net value: expenses legitimately make it negative.
    validateResourceMap(snapshot.incomeThisTick, "incomeThisTick", { allowNegative: true });

    if (snapshot.roads !== undefined) {
        if (!snapshot.roads || typeof snapshot.roads !== "object" || snapshot.roads.version !== 1 || !snapshot.roads.tiles || typeof snapshot.roads.tiles !== "object" || Object.keys(snapshot.roads.tiles).length > 5000) {
            fail("Save data contains an invalid road network.", { code: "INVALID_ROADS", field: "roads", valueType: typeOf(snapshot.roads), phase: "roads" });
        }
        for (const [key, tile] of Object.entries(snapshot.roads.tiles)) {
            if (!parseTileId(key) || !tile || !ROAD_TYPES[tile.type]) {
                fail("Save data contains an invalid road tile.", { code: "INVALID_ROAD_TILE", field: "roads.tiles." + key, valueType: typeOf(tile), phase: "roads" });
            }
        }
    }
    if (snapshot.frontier !== undefined && snapshot.frontier !== null) {
        const frontier = snapshot.frontier;
        if (!frontier || typeof frontier !== "object" || Array.isArray(frontier)) {
            fail("Save data contains an invalid frontier exploration record.",
                { code: "INVALID_FRONTIER", field: "frontier", valueType: typeOf(frontier), phase: "frontier" });
        }
        if (Array.isArray(frontier.exploredChunks)) {
            if (frontier.generatorVersion !== undefined
                && !isSupportedFrontierGeneratorVersion(frontier.generatorVersion)) {
                fail("Save data uses an unsupported frontier generator version.",
                    { code: "INVALID_FRONTIER_GENERATOR", field: "frontier.generatorVersion", valueType: typeOf(frontier.generatorVersion), phase: "frontier", allowed: FRONTIER_GENERATOR_VERSIONS });
            }
            if (Number(frontier.version) !== 2) {
                fail("Save data contains a schema-17 frontier record without the required version.",
                    { code: "INVALID_FRONTIER_VERSION", field: "frontier.version", valueType: typeOf(frontier.version), phase: "frontier" });
            }
            if (frontier.exploredChunks.length > FRONTIER_MAX_EXPLORED_CHUNKS) {
                fail("Save data contains an oversized frontier exploration record (max " + FRONTIER_MAX_EXPLORED_CHUNKS + " chunks).",
                    { code: "OVERSIZED_FRONTIER", field: "frontier.exploredChunks", valueType: "array", phase: "frontier" });
            }
            const seen = new Set();
            let exploredBits = 0;
            for (const [index, entry] of frontier.exploredChunks.entries()) {
                const cx = Number(entry?.cx), cy = Number(entry?.cy);
                const bits = decodeFrontierChunkBits(entry?.bits);
                if (!entry || typeof entry !== "object" || Array.isArray(entry) ||
                    !isFrontierChunkCoordinate(cx, cy) || !bits) {
                    fail("Save data contains an invalid frontier chunk.",
                        { code: "INVALID_FRONTIER_CHUNK", field: "frontier.exploredChunks[" + index + "]", valueType: typeOf(entry), phase: "frontier" });
                }
                const within = frontierChunkBitsWithinWorld(cx, cy, bits);
                if (frontierBitsPopcount(within) !== frontierBitsPopcount(bits)) {
                    fail("Save data contains frontier bits outside the world coordinate guard.",
                        { code: "OUT_OF_RANGE_FRONTIER_BITS", field: "frontier.exploredChunks[" + index + "]", valueType: "string", phase: "frontier" });
                }
                exploredBits += frontierBitsPopcount(within);
                const key = frontierChunkKey(cx, cy);
                if (seen.has(key)) {
                    fail("Save data contains a duplicate frontier chunk.",
                        { code: "DUPLICATE_FRONTIER_CHUNK", field: "frontier.exploredChunks[" + index + "]", valueType: "object", phase: "frontier" });
                }
                seen.add(key);
            }
            if (frontier.count !== undefined && (!Number.isSafeInteger(Number(frontier.count)) || Number(frontier.count) < 0)) {
                fail("Save data contains an invalid frontier explored count.",
                    { code: "INVALID_FRONTIER_COUNT", field: "frontier.count", valueType: typeOf(frontier.count), phase: "frontier" });
            }
            if (frontier.count !== undefined && Number(frontier.count) !== exploredBits) {
                fail("Save data contains a frontier explored count that does not match its chunk bitsets.",
                    { code: "INVALID_FRONTIER_COUNT", field: "frontier.count", valueType: typeOf(frontier.count), phase: "frontier" });
            }
        } else if (Array.isArray(frontier.explored)) {
            if (frontier.version !== undefined && Number(frontier.version) !== 1) {
                fail("Save data contains an invalid legacy frontier version.",
                    { code: "INVALID_FRONTIER_VERSION", field: "frontier.version", valueType: typeOf(frontier.version), phase: "frontier" });
            }
            if (frontier.explored.length > FRONTIER_LEGACY_EXPLORED_LIMIT) {
                fail("Save data contains an oversized frontier exploration record (schema 16 allows at most " + FRONTIER_LEGACY_EXPLORED_LIMIT + " tiles).",
                    { code: "OVERSIZED_FRONTIER", field: "frontier.explored", valueType: "array", phase: "frontier" });
            }
            for (const [index, row] of frontier.explored.entries()) {
                if (!Array.isArray(row) || row.length !== 2 ||
                    !Number.isSafeInteger(Number(row[0])) || !Number.isSafeInteger(Number(row[1])) ||
                    Math.abs(Number(row[0])) > FRONTIER_LIMIT || Math.abs(Number(row[1])) > FRONTIER_LIMIT) {
                    fail("Save data contains an invalid frontier tile.",
                        { code: "INVALID_FRONTIER_TILE", field: "frontier.explored[" + index + "]", valueType: typeOf(row), phase: "frontier" });
                }
            }
        } else {
            fail("Save data contains an invalid frontier exploration record.",
                { code: "INVALID_FRONTIER", field: "frontier", valueType: typeOf(frontier), phase: "frontier" });
        }
    }
    // Schema 18 adds the world envelope: durable chunk identity plus a compact
    // chunk index. It is an index over the existing ledgers, so validation
    // checks identity, caps, coordinates, hashes and duplicate chunk ids.
    if (snapshot.world !== undefined && snapshot.world !== null) {
        try {
            validateWorldEnvelopeSnapshot(snapshot.world);
        } catch (error) {
            fail("Save data contains an invalid world envelope: " + (error?.message || "unknown error"), {
                code: error?.code || "INVALID_WORLD_ENVELOPE", field: "world",
                valueType: typeOf(snapshot.world), phase: "world"
            });
        }
        // The world id is the global chunk identity. It must follow from the
        // saved seed, options and versions, never from a tampered field.
        const expectedIdentity = deriveWorldIdentity(snapshot);
        if (snapshot.world.worldId !== expectedIdentity.worldId) {
            fail("Save data contains a world id that does not match its realm seed and versions.", {
                code: "INVALID_WORLD_ID", field: "world.worldId",
                valueType: typeOf(snapshot.world.worldId), phase: "world"
            });
        }
    }
    if (snapshot.resourceGeography !== undefined) {
        // Validation runs before restoreSaveSnapshot calls initWorld. Derive the
        // cell count from the save's world options instead of the currently
        // loaded world, whose size can differ (or be the initial 160×160).
        let savedCellCount = null;
        try {
            const dimensions = resolveWorldDimensions(snapshot.worldOptions || {});
            const cells = Number(dimensions?.w) * Number(dimensions?.h);
            if (Number.isSafeInteger(cells) && cells > 0) savedCellCount = cells;
        } catch { /* fall back to the live world count */ }
        validateDomainSnapshot(snapshot.resourceGeography, "resourceGeography",
            value => validateResourceGeographySnapshot(value, { count: savedCellCount }));
    }
    if (snapshot.biomeAtlas !== undefined) validateDomainSnapshot(snapshot.biomeAtlas, "biomeAtlas", validateBiomeAtlasSnapshot);
    if (snapshot.forestLegacy !== undefined) validateDomainSnapshot(snapshot.forestLegacy, "forestLegacy", validateForestLegacySnapshot);
    if (snapshot.biomeFrontiers !== undefined) validateDomainSnapshot(snapshot.biomeFrontiers, "biomeFrontiers", validateBiomeFrontierSnapshot);
    if (snapshot.exploration !== undefined && snapshot.exploration !== null) validateDomainSnapshot(snapshot.exploration, "exploration", validateExplorationSnapshot);
    if (snapshot.forestFauna !== undefined) validateDomainSnapshot(snapshot.forestFauna, "forestFauna", validateForestFaunaSnapshot);
    if (snapshot.goblinTide !== undefined) validateDomainSnapshot(snapshot.goblinTide, "goblinTide", validateGoblinTideSnapshot);
    if (snapshot.forestGathering !== undefined) validateDomainSnapshot(snapshot.forestGathering, "forestGathering", validateForestGatheringSnapshot);
    if (snapshot.forestSuccession !== undefined) validateDomainSnapshot(snapshot.forestSuccession, "forestSuccession", validateForestSuccessionSnapshot);
    if (snapshot.treeVegetation !== undefined) validateDomainSnapshot(snapshot.treeVegetation, "treeVegetation", validateTreeVegetationSnapshot);
    if (snapshot.geology !== undefined) validateDomainSnapshot(snapshot.geology, "geology", validateGeologySnapshot);
    if (snapshot.water !== undefined) validateDomainSnapshot(snapshot.water, "water", validateWaterSnapshot);
    if (snapshot.swampWorks !== undefined) validateDomainSnapshot(snapshot.swampWorks, "swampWorks", validateSwampWorksSnapshot);
    if (snapshot.mountainWorks !== undefined) validateDomainSnapshot(snapshot.mountainWorks, "mountainWorks", validateMountainWorksSnapshot);
    if (snapshot.volcanoWorks !== undefined) validateDomainSnapshot(snapshot.volcanoWorks, "volcanoWorks", validateVolcanoWorksSnapshot);
    if (snapshot.coastWorks !== undefined) validateDomainSnapshot(snapshot.coastWorks, "coastWorks", validateCoastWorksSnapshot);
    if (snapshot.city !== undefined) validateDomainSnapshot(snapshot.city, "city", validateCitySnapshot);
    if (snapshot.scenario !== undefined && snapshot.scenario !== null) {
        validateDomainSnapshot(snapshot.scenario, "scenario", validateScenarioState);
    }
    if (snapshot.worldMap !== undefined) {
        validateDomainSnapshot(snapshot.worldMap, "worldMap", validateWorldMapSnapshot);
    }
    if (snapshot.regional !== undefined && snapshot.regional !== null) {
        validateDomainSnapshot(snapshot.regional, "regional", validateRegionalSnapshot);
    }
    if (snapshot.settlements !== undefined) validateDomainSnapshot(snapshot.settlements, "settlements", validateSettlementOwnersSnapshot);
    if (snapshot.diplomacy !== undefined) {
        const diplomacy = snapshot.diplomacy;
        if (!diplomacy || typeof diplomacy !== "object" || Array.isArray(diplomacy) || !Array.isArray(diplomacy.realms) || diplomacy.realms.length > 8) {
            fail("Save data contains an invalid diplomacy state.", { code:"INVALID_DIPLOMACY", field:"diplomacy", valueType:typeOf(diplomacy), phase:"diplomacy" });
        }
        if (diplomacy.missions !== undefined) {
            const missions = diplomacy.missions;
            if (!Array.isArray(missions) || missions.length > DIPLOMACY_MISSION_LIMIT) {
                fail("Save data contains an invalid envoy mission list.", { code:"INVALID_DIPLOMACY_MISSIONS", field:"diplomacy.missions", valueType:typeOf(missions), phase:"diplomacy" });
            }
            const realmIds = new Set(DIPLOMATIC_REALMS.map(realm => realm.id));
            const seen = new Set();
            const validYears = value => value === undefined || value === null || (Number.isSafeInteger(value) && value >= 0);
            for (const [index, mission] of missions.entries()) {
                const field = "diplomacy.missions[" + index + "]";
                if (!mission || typeof mission !== "object" || Array.isArray(mission) ||
                    !String(mission.id || "").trim() || !realmIds.has(String(mission.realmId || "")) ||
                    !DIPLOMACY_MISSION_GOALS.includes(String(mission.goalTreaty || "")) ||
                    !DIPLOMACY_MISSION_STAGES.includes(String(mission.stage || "")) ||
                    seen.has(String(mission.realmId))) {
                    fail("Save data contains an invalid envoy mission.", { code:"INVALID_DIPLOMACY_MISSION", field, valueType:typeOf(mission), phase:"diplomacy" });
                }
                seen.add(String(mission.realmId));
                if (!validYears(mission.sentYear) || !validYears(mission.negotiatedYear) || !validYears(mission.reportYear) || !validYears(mission.expiresYear)) {
                    fail("Save data contains invalid envoy mission years.", { code:"INVALID_DIPLOMACY_MISSION_YEARS", field, valueType:typeOf(mission), phase:"diplomacy" });
                }
                if (mission.outcome !== undefined && mission.outcome !== null && !["accepted", "rejected"].includes(String(mission.outcome))) {
                    fail("Save data contains an invalid envoy mission outcome.", { code:"INVALID_DIPLOMACY_MISSION_OUTCOME", field, valueType:typeOf(mission.outcome), phase:"diplomacy" });
                }
                if (mission.roll !== undefined && mission.roll !== null && (!Number.isFinite(Number(mission.roll)) || Number(mission.roll) < 0 || Number(mission.roll) > 1)) {
                    fail("Save data contains an invalid envoy mission roll.", { code:"INVALID_DIPLOMACY_MISSION_ROLL", field, valueType:typeOf(mission.roll), phase:"diplomacy" });
                }
            }
        }
    }
    if (snapshot.military !== undefined && snapshot.military !== null) {
        validateDomainSnapshot(snapshot.military, "military", validateMilitaryState);
    }
    if (snapshot.espionage !== undefined && snapshot.espionage !== null) {
        validateDomainSnapshot(snapshot.espionage, "espionage", validateEspionageState);
    }
    if (snapshot.nobility !== undefined && snapshot.nobility !== null) {
        validateDomainSnapshot(snapshot.nobility, "nobility", validateNobilityState);
    }
    // The royal survey is validated inside the exploration ledger
    // (validateExplorationSnapshot -> exploration.royal). A legacy top-level
    // expeditions block is folded into that ledger by the schema migration
    // and by the restore fallback; it is never a second saved ledger.
    if (snapshot.disasterRecovery !== undefined && snapshot.disasterRecovery !== null) {
        validateDomainSnapshot(snapshot.disasterRecovery, "disasterRecovery", validateDisasterRecoveryState);
    }
    if (snapshot.specialBiomes !== undefined && snapshot.specialBiomes !== null) {
        validateDomainSnapshot(snapshot.specialBiomes, "specialBiomes", validateSpecialBiomeState);
    }
    if (snapshot.health !== undefined && snapshot.health !== null) {
        validateDomainSnapshot(snapshot.health, "health", validateHealthState);
    }
    if (snapshot.faith !== undefined && snapshot.faith !== null) {
        validateDomainSnapshot(snapshot.faith, "faith", validateFaithState);
    }
    if (snapshot.justice !== undefined && snapshot.justice !== null) {
        validateDomainSnapshot(snapshot.justice, "justice", validateJusticeState);
    }
    if (snapshot.identity !== undefined && snapshot.identity !== null) {
        validateDomainSnapshot(snapshot.identity, "identity", validateIdentity);
    }
    if (snapshot.research !== undefined && snapshot.research !== null) {
        validateDomainSnapshot(snapshot.research, "research", validateResearchState);
    }
    if (snapshot.legacy !== undefined && snapshot.legacy !== null) {
        validateDomainSnapshot(snapshot.legacy, "legacy", validateLegacyState);
    }
    if (snapshot.population !== undefined && snapshot.population !== null) {
        validateDomainSnapshot(snapshot.population, "population", validatePopulationState);
    }
    if (snapshot.realmCycle !== undefined) {
        validateDomainSnapshot(snapshot.realmCycle, "realmCycle", validateRealmCycleState);
    }
    if (snapshot.aiChronicle !== undefined && snapshot.aiChronicle !== null) {
        validateDomainSnapshot(snapshot.aiChronicle, "aiChronicle", validateAiChronicleState);
    }
    if (snapshot.eventTimeline !== undefined && snapshot.eventTimeline !== null) {
        validateDomainSnapshot(snapshot.eventTimeline, "eventTimeline", validateEventTimelineState);
    }
    if (snapshot.craftedItems !== undefined) {
        try {
            validateCraftedItems(snapshot.craftedItems);
        } catch (error) {
            fail("Save data contains an invalid crafted item archive: " + error.message,
                { code: "INVALID_CRAFTED_ITEMS", field: "craftedItems", valueType: typeOf(snapshot.craftedItems), phase: "items" });
        }
    }
    if (snapshot.court !== undefined && snapshot.court !== null) {
        const court = snapshot.court;
        if (!court || typeof court !== "object" || Array.isArray(court) || !court.offices || typeof court.offices !== "object" || Array.isArray(court.offices) || Object.keys(court.offices).length > 12) {
            fail("Save data contains an invalid court state.", { code:"INVALID_COURT", field:"court", valueType:typeOf(court), phase:"court" });
        }
        if (court.history !== undefined && (!Array.isArray(court.history) || court.history.length > 40)) {
            fail("Save data contains an invalid court history.", { code:"INVALID_COURT_HISTORY", field:"court.history", valueType:typeOf(court.history), phase:"court" });
        }
        if (court.demand !== undefined && court.demand !== null && (typeof court.demand !== "object" || Array.isArray(court.demand))) {
            fail("Save data contains an invalid court petition.", { code:"INVALID_COURT_DEMAND", field:"court.demand", valueType:typeOf(court.demand), phase:"court" });
        }
    }
    // The council docket is optional inside the government DTO. Older saves
    // arrive without it and are rebuilt by normalizeGovernment; malformed or
    // oversized dockets are rejected instead of being silently truncated.
    if (snapshot.government !== undefined && snapshot.government !== null &&
        typeof snapshot.government === "object" && !Array.isArray(snapshot.government) &&
        snapshot.government.council !== undefined && snapshot.government.council !== null) {
        const council = snapshot.government.council;
        if (typeof council !== "object" || Array.isArray(council) ||
            !Array.isArray(council.docket) || council.docket.length > COUNCIL_DOCKET_LIMIT ||
            !Array.isArray(council.history) || council.history.length > COUNCIL_HISTORY_LIMIT) {
            fail("Save data contains an invalid council docket.", { code:"INVALID_COUNCIL_DOCKET", field:"government.council", valueType:typeOf(council), phase:"government" });
        }
        if (council.counters !== undefined && (typeof council.counters !== "object" || Array.isArray(council.counters))) {
            fail("Save data contains invalid council counters.", { code:"INVALID_COUNCIL_COUNTERS", field:"government.council.counters", valueType:typeOf(council.counters), phase:"government" });
        }
    }
    // Royal education is optional inside the royal DTO. Saves written before
    // this system arrive without it and royalState() rebuilds an empty dossier;
    // a present but malformed or oversized dossier is rejected rather than
    // silently truncated on import.
    if (snapshot.royal !== undefined && snapshot.royal !== null &&
        typeof snapshot.royal === "object" && !Array.isArray(snapshot.royal) &&
        snapshot.royal.education !== undefined && snapshot.royal.education !== null) {
        const education = snapshot.royal.education;
        if (typeof education !== "object" || Array.isArray(education) ||
            !Array.isArray(education.students) || education.students.length > ROYAL_EDUCATION_LIMIT ||
            !Array.isArray(education.history) || education.history.length > ROYAL_EDUCATION_HISTORY_LIMIT ||
            (education.tutorId !== null && typeof education.tutorId !== "string") ||
            !Number.isFinite(Number(education.lastUpdateYear)) ||
            !Number.isFinite(Number(education.audienceCounter))) {
            fail("Save data contains an invalid royal education dossier.", { code:"INVALID_ROYAL_EDUCATION", field:"royal.education", valueType:typeOf(education), phase:"royal" });
        } else {
            for (const [index, student] of education.students.entries()) {
                const field = "royal.education.students[" + index + "]";
                if (!student || typeof student !== "object" || Array.isArray(student) ||
                    typeof student.id !== "string" || typeof student.personId !== "string" ||
                    !ROYAL_CURRICULA[student.curriculumId] || !ROYAL_EDUCATION_STAGES.includes(student.stage) ||
                    !Number.isFinite(Number(student.startYear)) || !Number.isFinite(Number(student.yearsTaught))) {
                    fail("Save data contains an invalid royal student.", { code:"INVALID_ROYAL_STUDENT", field, valueType:typeOf(student), phase:"royal" });
                }
            }
            for (const [index, entry] of education.history.entries()) {
                if (!entry || typeof entry !== "object" || Array.isArray(entry) || !Number.isFinite(Number(entry.year))) {
                    fail("Save data contains an invalid royal education record.", { code:"INVALID_ROYAL_EDUCATION_RECORD", field:"royal.education.history[" + index + "]", valueType:typeOf(entry), phase:"royal" });
                }
            }
        }
    }

    for (const [index, dto] of snapshot.entities.entries()) {
        if (dto.construction !== undefined && dto.construction !== null) {
            const construction = dto.construction;
            if (typeof construction !== "object" || !Number.isInteger(construction.stage) || construction.stage < 0 || construction.stage > 3 || !Number.isFinite(Number(construction.progress))) {
                fail("Save data contains an invalid construction site at position " + index + ".", { code: "INVALID_CONSTRUCTION", field: "entities[" + index + "].construction", valueType: typeOf(construction), phase: "entities" });
            }
        }
        if (dto.inventory !== undefined && dto.inventory !== null && (typeof dto.inventory !== "object" || Array.isArray(dto.inventory))) {
            fail("Save data contains invalid building inventory at position " + index + ".", { code: "INVALID_INVENTORY", field: "entities[" + index + "].inventory", valueType: typeOf(dto.inventory), phase: "entities" });
        }
        if (dto.warehouse !== undefined && dto.warehouse !== null && (typeof dto.warehouse !== "object" || Array.isArray(dto.warehouse))) {
            fail("Save data contains an invalid warehouse at position " + index + ".", { code: "INVALID_WAREHOUSE", field: "entities[" + index + "].warehouse", valueType: typeOf(dto.warehouse), phase: "entities" });
        }
        if (dto.field !== undefined && dto.field !== null && (typeof dto.field !== "object" || Array.isArray(dto.field))) {
            fail("Save data contains an invalid field at position " + index + ".", { code: "INVALID_FIELD", field: "entities[" + index + "].field", valueType: typeOf(dto.field), phase: "entities" });
        }
        if (dto.military !== undefined && dto.military !== null && (typeof dto.military !== "object" || Array.isArray(dto.military))) {
            fail("Save data contains invalid military service at position " + index + ".", { code: "INVALID_MILITARY_SERVICE", field: "entities[" + index + "].military", valueType: typeOf(dto.military), phase: "entities" });
        }
        if (dto.immunity !== undefined && (!Number.isFinite(Number(dto.immunity)) || Number(dto.immunity) < 0 || Number(dto.immunity) > 100)) {
            fail("Save data contains invalid immunity at position " + index + ".", { code: "INVALID_IMMUNITY", field: "entities[" + index + "].immunity", valueType: typeOf(dto.immunity), phase: "entities" });
        }
        if (dto.pannage !== undefined && dto.pannage !== null) {
            try {
                validatePannage(dto.pannage);
            } catch (error) {
                fail("Save data contains an invalid pannage reserve at position " + index + ".", { code: "INVALID_PANNAGE", field: "entities[" + index + "].pannage", valueType: typeOf(dto.pannage), phase: "entities" });
            }
        }
    }
    if (snapshot.hand !== undefined && (!Array.isArray(snapshot.hand) || snapshot.hand.length > 5)) {
        fail("Save data contains an invalid card hand.", { code: "INVALID_HAND", field: "hand", valueType: typeOf(snapshot.hand), phase: "cards" });
    }
    return true;
}
