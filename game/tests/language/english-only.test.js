import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// This guard protects the English switch. It scans shipped game code, styles,
// page markup and documentation for German nouns, compounds, function words
// and umlauts. It is intentionally noun-aware: the earlier release proof only
// looked for function words and missed German nouns such as "Laubwald",
// "Tiefenforschung" or "Wiederansiedlung".
const GAME_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCAN_PATHS = ["js", "css", "index.html", "docs", "README.md", "CHANGELOG.md", "game-structure"];
const TEXT_EXTENSIONS = new Set([".js", ".mjs", ".css", ".html", ".md"]);
const SKIP_DIRECTORIES = new Set(["node_modules", "artifacts", "reports", ".git"]);

// German-only stems. They are matched inside compounds too, so "Laubwald",
// "Nadelwald" and "Tiefenforschung" fail even when the plain word is absent.
const COMPOUND_STEMS = [
    "Wald", "Wälder", "Holz", "Jahr", "Kachel", "Güter", "Ernte",
    "Betrieb", "Modus", "Stufe", "Tiefe", "Abbau", "Verkauf", "Ereignis",
    "Instandsetzung", "Tiefenforschung", "Wiederansiedlung", "Vorkommen",
    "Lagerstätte", "Bergwerk", "Stollen", "Grube", "Vorrat", "Ertrag", "Wuchs",
    "Brandschneise",
    "Förster", "Dickicht", "Lichtung", "Rodung", "Kahlschlag", "Aufforstung",
    "Pflanzung", "Zunft", "Königin", "Karawane", "Schmelze",
    "Schmiede", "Töpferei", "Werkstatt", "Speicher", "Siedlung", "Gebäude",
    "Provinz", "Kutsche", "Jäger", "Sammler", "Händler", "Schmied", "Töpfer",
    "Müller", "Bäcker", "Brauer", "Rathaus", "Kapelle", "Kloster", "Tempel",
    "Schrein", "Heilmittel", "Heilpflanze", "Brandgefahr", "Wachstum",
    "Zehrung", "Parzelle", "Setzling", "Terrasse", "Hochwasser",
    "Geologie", "Gestein", "Laubwechsel", "Fehljahr", "Rohstoff",
    "Handelsrichtung", "Betriebsmodus",
];

// Nouns that also exist as English words or English proper names are matched
// as whole words only, never inside compounds.
const EXACT_NOUNS = [
    "Baum", "Bäume", "Wasser", "Fluss", "Pflanze", "Pflanzen", "Krone", "Stamm",
    "Wurzel", "Blatt", "Eiche", "Buche", "Fichte", "Kiefer", "Tanne", "Lärche",
    "Birke", "Erle", "Esche", "Ahorn", "Weide", "Hain", "Jagd", "Dorf", "Stadt",
    "Markt", "König", "Herzog", "Graf", "Ritter", "Bauer", "Handel", "Schiff",
    "Hafen", "Salz", "Eisen", "Kupfer", "Zinn", "Silber", "Stein",
    "Lehm", "Kies", "Mergel", "Gips", "Kalk", "Torf", "Kohle", "Karte",
    "Grenze", "Vertrag", "Krieg", "Frieden", "Truppe", "Soldat", "Pferd",
    "Reiter", "Wagen", "Fischer", "Bürger", "Kirche",
    "Palast", "Garten", "Feld", "Wiese", "Boden", "Erz", "Aue", "Einheit",
    "Einheiten", "Arten", "Laub", "Gilde", "Hecke", "Bestand", "Schicht",
    "Schichten", "Festes", "Kompendium", "Reif",
];

// German function words and inflected forms that do not collide with English.
// "die", "der", "den", "dem", "war", "hat", "am" and "in" are excluded on
// purpose: they are common English words too.
const GERMAN_FUNCTION_WORDS = [
    "und", "oder", "nicht", "werden", "kann", "wird", "für", "über", "keine",
    "dieses", "zum", "zur", "einen", "einem", "eines", "sind", "mit", "von",
    "auf", "bei", "nach", "noch", "nur", "auch", "sich", "haben", "ist",
    "eine", "einer", "einem", "im", "bis", "je", "bereits", "gesamt",
];

// Lower-case German markers that appear in prose and fallbacks.
const GERMAN_LOWER_WORDS = [
    "unbekannt", "fehlt", "erledigt", "standortfremd", "standortgerecht",
    "wiederhergestellt", "gepflanzt", "abgeholzt", "kartiert", "verdichtet",
    "aufgenommen", "bereit", "gesperrt", "aufforsten", "sammeln", "pflegen",
    "anlegen", "roden", "stumpf", "roh", "trocken", "leicht", "mittel",
    "gering", "saisonal", "hoch", "kalt", "feucht", "nass", "alte",
    "altes", "alten",
    "deutsch", "deutsche", "deutschen", "deutscher", "deutsches",
];

// Real proper names only. Each entry is scoped to the file that owns the name,
// so an allowlisted word can never hide a German sentence in another file.
// Keep this list short and add a comment with the source of every name.
const ALLOWED_PROPER_NAMES = new Map([
    // Finnish given name in the forest-culture name pool.
    ["Väinö", ["js/world/forest-culture.js"]],
    // River and lake name stems: proper-name material, not display prose.
    ["Auen", ["js/world/water.js"]],
    ["Stein", ["js/world/water.js"]],
    ["Moor", ["js/world/water.js"]],
    ["Silber", ["js/world/water.js"]],
    ["Kronen", ["js/world/water.js"]],
    ["Wolken", ["js/world/water.js"]],
    ["Falken", ["js/world/water.js"]],
    ["Wald", ["js/world/water.js"]],
    ["Schilf", ["js/world/water.js"]],
    ["Sonnen", ["js/world/water.js"]],
    ["Spiegel", ["js/world/water.js"]],
    ["Nebel", ["js/world/water.js"]],
    ["Raben", ["js/world/water.js"]],
    ["Birken", ["js/world/water.js"]],
    ["Tiefen", ["js/world/water.js"]],
    ["Ufer", ["js/world/water.js"]],
    ["Fels", ["js/world/water.js"]],
    ["bach", ["js/world/water.js"]],
    ["wasser", ["js/world/water.js"]],
    ["fluss", ["js/world/water.js"]],
    ["strom", ["js/world/water.js"]],
    ["aue", ["js/world/water.js"]],
    ["ried", ["js/world/water.js"]],
    ["see", ["js/world/water.js"]],
    ["teich", ["js/world/water.js"]],
    ["weiher", ["js/world/water.js"]],
    ["pfuhl", ["js/world/water.js"]],
    ["lache", ["js/world/water.js"]],
    // German-derived master surnames in the workshop roster.
    ["Eichen", ["js/systems/forest-industries.js"]],
    ["Fichtner", ["js/systems/forest-industries.js"]],
    ["Hasel", ["js/systems/forest-industries.js"]],
    ["Kiefer", ["js/systems/forest-industries.js"]],
    ["Linden", ["js/systems/forest-industries.js"]],
    ["Nuss", ["js/systems/forest-industries.js"]],
    ["Ulme", ["js/systems/forest-industries.js"]],
    ["Weide", ["js/systems/forest-industries.js"]],
    ["Zeder", ["js/systems/forest-industries.js"]],
    ["Eschen", ["js/systems/forest-industries.js"]],
]);

function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// German compounds capitalise only the first letter ("Laubwald", not
// "LaubWald"), so stems must match case-insensitively inside a word.
const COMPOUND_PATTERN = new RegExp(
    "[A-Za-zÄÖÜäöüß]*(?:" + COMPOUND_STEMS.map(escapeRegex).join("|") + ")[A-Za-zÄÖÜäöüß]*",
    "gi"
);
const EXACT_NOUN_PATTERN = new RegExp("\\b(?:" + EXACT_NOUNS.map(escapeRegex).join("|") + ")\\b", "gi");
const FUNCTION_PATTERN = new RegExp(
    "(?<![\\w-])(?:" + GERMAN_FUNCTION_WORDS.map(escapeRegex).join("|") + ")(?![\\w-])",
    "gi"
);
const LOWER_PATTERN = new RegExp("\\b(?:" + GERMAN_LOWER_WORDS.map(escapeRegex).join("|") + ")\\b", "gi");
// "Krummholz" is a standard English ecology loanword, not German prose.
const ENGLISH_LOANWORDS = new Set(["krummholz"]);
const UMLAUT_PATTERN = /[A-Za-zÄÖÜäöüß]*[äöüÄÖÜß][A-Za-zÄÖÜäöüß]*/g;
const GERMAN_UNIT_PATTERN = /\bcm\/J\./g;

function collectFiles(target, files = []) {
    const absolute = path.join(GAME_ROOT, target);
    if (!fs.existsSync(absolute)) return files;
    const stat = fs.statSync(absolute);
    if (stat.isFile()) {
        if (TEXT_EXTENSIONS.has(path.extname(absolute)) || target === "game-structure") files.push(target);
        return files;
    }
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            if (SKIP_DIRECTORIES.has(entry.name)) continue;
            collectFiles(path.join(target, entry.name), files);
        } else if (TEXT_EXTENSIONS.has(path.extname(entry.name))) {
            files.push(path.join(target, entry.name));
        }
    }
    return files;
}

function scannableFiles() {
    return [...new Set(SCAN_PATHS.flatMap(target => collectFiles(target)))].sort();
}

// The allowlist applies only to the source lines that declare the name pools.
// A German sentence in the same file cannot borrow a name exemption.
function lineAllowsProperNames(file, line, lines, index) {
    if (file === "js/world/water.js") {
        for (let row = index; row >= Math.max(0, index - 4); row--) {
            if (row !== index && /^\s*\]\);/.test(lines[row])) break;
            if (/\b(?:RIVER_STEMS|RIVER_SUFFIXES|LAKE_STEMS|LAKE_SUFFIXES)\s*=/.test(lines[row])) return true;
        }
        return false;
    }
    if (file === "js/systems/forest-industries.js") return /\bMASTER_SURNAMES\s*=/.test(line);
    if (file === "js/world/forest-culture.js") return /\bnames:\s*\{/.test(line);
    return false;
}

function isAllowed(word, file, line, lines, index) {
    const files = ALLOWED_PROPER_NAMES.get(word);
    return Boolean(files && files.includes(file) && lineAllowsProperNames(file, line, lines, index));
}

export function scanText(text, file = "") {
    const violations = [];
    const lines = String(text).split(/\r?\n/);
    lines.forEach((line, index) => {
        const seen = new Set();
        const add = (word, kind) => {
            if (ENGLISH_LOANWORDS.has(word.toLowerCase())) return;
            if (isAllowed(word, file, line, lines, index)) return;
            if (seen.has(word)) return;
            seen.add(word);
            violations.push({ file, line: index + 1, word, kind });
        };
        for (const match of line.matchAll(COMPOUND_PATTERN)) add(match[0], "German noun or compound");
        for (const match of line.matchAll(EXACT_NOUN_PATTERN)) add(match[0], "German noun");
        for (const match of line.matchAll(FUNCTION_PATTERN)) add(match[0], "German function word");
        for (const match of line.matchAll(LOWER_PATTERN)) add(match[0], "German prose word");
        for (const match of line.matchAll(GERMAN_UNIT_PATTERN)) add(match[0], "German unit abbreviation");
        for (const match of line.matchAll(UMLAUT_PATTERN)) add(match[0], "umlaut outside a known proper name");
    });
    return violations;
}

function scanRepository() {
    return scannableFiles().flatMap(file =>
        scanText(fs.readFileSync(path.join(GAME_ROOT, file), "utf8"), file)
    );
}

function report(violations) {
    return violations
        .map(entry => `${entry.file}:${entry.line} "${entry.word}" (${entry.kind})`)
        .join("\n");
}

test("the German-language guard rejects nouns, compounds, umlauts and function words", () => {
    const sample = [
        "Eine alte Brandlinie ist im Rotgras noch lesbar.",
        "Laubwald und Nadelwald brauchen Holz über viele Jahre.",
        "Die Lagerstätte ist erschöpft; die Tiefenforschung fehlt.",
        "Der Betrieb meldet Verdichtung im Boden.",
        "Erosion 10% · trocken · 0.4 cm/J.",
        "Alte Brandlinie im Rotgras.",
    ].join("\n");
    const words = new Set(scanText(sample, "js/world/example.js").map(entry => entry.word.toLowerCase()));
    for (const expected of ["laubwald", "nadelwald", "holz", "jahre", "lagerstätte", "tiefenforschung", "betrieb", "trocken", "cm/j.", "alte"]) {
        assert.ok([...words].some(word => word.includes(expected)), "guard must catch " + expected);
    }
    assert.ok(scanText(sample, "js/world/example.js").some(entry => entry.kind === "German function word"));
});

test("the allowlist accepts only the named proper names in their owning files", () => {
    for (const [name, files] of ALLOWED_PROPER_NAMES) {
        for (const file of files) {
            const source = fs.readFileSync(path.join(GAME_ROOT, file), "utf8");
            assert.ok(source.includes(name), name + " must occur in " + file);
            const hits = scanText(source, file).filter(entry => entry.word === name);
            assert.deepEqual(hits, [], name + " must pass in " + file);
        }
    }
    assert.ok(scanText("Väinö", "js/systems/forest-industries.js").length > 0,
        "an allowlisted name must not pass in another file");
    assert.ok(scanText("Der Wald und das Holz stehen still.", "js/world/water.js").some(entry => entry.word === "Wald"),
        "an allowlisted name must not hide a German sentence in the same file");
});

test("the guard has a short, commented proper-name allowlist", () => {
    assert.ok(ALLOWED_PROPER_NAMES.size <= 45, "the allowlist must stay short");
    assert.ok(ENGLISH_LOANWORDS.size <= 2, "the English loanword list must stay tiny");
});

test("the shipped game, styles, page and docs contain no German outside the allowlist", () => {
    const violations = scanRepository();
    assert.deepEqual(violations, [], "German text found:\n" + report(violations));
});
