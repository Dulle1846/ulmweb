// Build summary.liveTerrainProof from the two fresh live proof directories.
//
// The index must describe the exact proof artifacts that are committed. This
// script refuses mismatched commits, versions, hosts or missing close reef/ice
// captures so the hand-copied stale index bug cannot come back.
import { readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SUMMARY = resolve(ROOT, "artifacts/player-session-final/summary.json");
const HOSTS = {
    canonical: "https://kings-and-cards.pages.dev",
    mirror: "https://dulle1846.github.io/ulmweb",
};

function fail(message) {
    throw new Error(`Live terrain proof index: ${message}`);
}

function assertProof(proof, side, dirName) {
    const host = HOSTS[side];
    if (proof.kind !== "terrain-sharpness-proof") fail(`${side} is not a terrain sharpness proof`);
    if (proof.ok !== true) fail(`${side} proof is not ok`);
    if (proof.host !== host) fail(`${side} host ${proof.host} is not ${host}`);
    if (!/^[0-9a-f]{40}$/.test(String(proof.commit || ""))) fail(`${side} has no full commit`);
    if (proof.commit !== proof.expectedCommit) fail(`${side} commit ${proof.commit} does not match expectedCommit ${proof.expectedCommit}`);
    if (proof.commitSource !== "/version.json") fail(`${side} commit was not read from /version.json`);
    if (!/^\d+\.\d+\.\d+$/.test(String(proof.version || ""))) fail(`${side} has no version`);
    if (!Array.isArray(proof.pageErrors) || proof.pageErrors.length) fail(`${side} recorded page errors`);
    if (Number(proof.cpuThrottle) !== 4) fail(`${side} CPU throttle is not 4x`);
    for (const [profile, coast] of [["desktop", proof.coastal], ["phone", proof.phoneWater?.coast]]) {
        if (!coast?.closeReefIceCapture || !coast?.closeReefIceDetailPixels) {
            fail(`${side} ${profile} close reef/ice capture was skipped`);
        }
        const pixels = coast.closeReefIceDetailPixels;
        if (!(pixels.reef >= 12 && pixels.sandbank >= 12 && pixels.ice >= 12)) {
            fail(`${side} ${profile} close detail is missing reef/sandbank/ice pixels`);
        }
        const ecology = coast.closeReefIceFocus?.ecology;
        if (!ecology || !(ecology.reef > 0.46 && ecology.sandbank > 0.48
            && ecology.ice > 0.15 && ecology.detailRoll < 0.22)) {
            fail(`${side} ${profile} close target does not carry all three marks`);
        }
    }
    return {
        host,
        proof: `${dirName}/proof.json`,
        captures: `${dirName}/`,
        ok: proof.ok,
        commit: proof.commit,
        version: proof.version,
        viewport: proof.viewport,
        dpr: proof.dpr,
        cpuThrottle: proof.cpuThrottle,
        seed: proof.seed,
        desktopSharpness: proof.desktop.captures.map(capture => capture.sharpness),
        phoneLowEndSharpness: proof.phone.captures.map(capture => capture.sharpness),
        phoneSharpSharpness: proof.phoneSharp.captures.map(capture => capture.sharpness),
        close: {
            desktop: {
                file: proof.coastal.closeReefIceCapture.file,
                sandbankFile: proof.coastal.closeCapture.file,
                sharpness: proof.coastal.closeReefIceCapture.sharpness,
                sandbankSharpness: proof.coastal.closeCapture.sharpness,
                focus: proof.coastal.closeReefIceFocus,
                pixels: proof.coastal.closeReefIceDetailPixels,
            },
            phone: {
                file: proof.phoneWater.coast.closeReefIceCapture.file,
                sandbankFile: proof.phoneWater.coast.closeCapture.file,
                sharpness: proof.phoneWater.coast.closeReefIceCapture.sharpness,
                sandbankSharpness: proof.phoneWater.coast.closeCapture.sharpness,
                focus: proof.phoneWater.coast.closeReefIceFocus,
                pixels: proof.phoneWater.coast.closeReefIceDetailPixels,
            },
        },
        repetition: {
            coast: proof.coastal.repetition.real,
            coastThreshold: proof.coastal.repetition.threshold,
            river: proof.coastal.riverRepetition.real,
            riverThreshold: proof.coastal.riverRepetition.threshold,
            phoneCoast: proof.phoneWater.coast.repetition.real,
            phoneCoastThreshold: proof.phoneWater.coast.repetition.threshold,
            phoneRiver: proof.phoneWater.river.repetition.real,
            phoneRiverThreshold: proof.phoneWater.river.repetition.threshold,
        },
        waterSeeds: proof.waterSeeds.map(item => ({
            seed: item.seed,
            riverPixels: item.river.pixels,
            coastRepetition: item.coast.repetition,
            riverRepetition: item.river.repetition,
        })),
        phoneSeeds: proof.phoneSeeds.map(item => ({
            seed: item.seed,
            riverPixels: item.river.pixels,
            coastRepetition: item.coast.repetition,
            riverRepetition: item.river.repetition,
        })),
        riverPixels: proof.coastal.riverPixels,
        phoneWater: proof.phoneWater.river.pixels,
        knowledge: proof.phoneSharp.knowledge,
        pageErrors: proof.pageErrors,
        generatedAt: proof.generatedAt,
    };
}

const [canonicalArg, mirrorArg] = process.argv.slice(2);
if (!canonicalArg || !mirrorArg) {
    fail("usage: node scripts/update-live-terrain-proof.mjs <canonical-proof-dir> <mirror-proof-dir>");
}
const canonicalDir = relative(ROOT, resolve(canonicalArg)).split("\\").join("/");
const mirrorDir = relative(ROOT, resolve(mirrorArg)).split("\\").join("/");
for (const dir of [canonicalDir, mirrorDir]) {
    if (!/^artifacts\/player-session-final\/terrain-sharpness-[^/]+$/.test(dir)) {
        fail(`capture directory must sit under artifacts/player-session-final/: ${dir}`);
    }
}
const canonicalProof = JSON.parse(await readFile(resolve(ROOT, canonicalDir, "proof.json"), "utf8"));
const mirrorProof = JSON.parse(await readFile(resolve(ROOT, mirrorDir, "proof.json"), "utf8"));
const canonical = assertProof(canonicalProof, "canonical", canonicalDir);
const mirror = assertProof(mirrorProof, "mirror", mirrorDir);
if (canonical.commit !== mirror.commit) fail("canonical and mirror proofs report different commits");
if (canonical.version !== mirror.version) fail("canonical and mirror proofs report different versions");
const commit = canonical.commit;
if (!canonicalDir.includes(commit.slice(0, 8)) || !mirrorDir.includes(commit.slice(0, 8))) {
    fail("capture directory names must include the commit prefix");
}
const closeEcology = canonicalProof.coastal.closeReefIceFocus.ecology;
const summary = JSON.parse(await readFile(SUMMARY, "utf8"));
summary.generatedAt = new Date().toISOString();
summary.runtimeCommit = commit;
summary.liveTerrainProof = {
    measuredHostCommit: commit,
    servedVersion: canonical.version,
    runtimeCommit: commit,
    measuredAt: [canonicalProof.generatedAt, mirrorProof.generatedAt].sort().at(-1),
    seed: canonicalProof.seed,
    profiles: {
        desktop: {
            viewport: canonicalProof.viewport.desktop,
            dpr: canonicalProof.dpr.desktop,
        },
        phone: {
            viewport: canonicalProof.viewport.phone,
            dpr: canonicalProof.dpr.phone,
            cpuThrottle: canonicalProof.cpuThrottle,
        },
    },
    closeSite: {
        seed: closeEcology.seed,
        x: closeEcology.x,
        y: closeEcology.y,
        dayOfYear: closeEcology.dayOfYear,
        formation: closeEcology.formation,
        reef: closeEcology.reef,
        sandbank: closeEcology.sandbank,
        ice: closeEcology.ice,
        detailRoll: closeEcology.detailRoll,
    },
    canonical,
    mirror,
    note: "",
};
await writeFile(SUMMARY, `${JSON.stringify(summary, null, 1)}\n`);
console.log(`Updated liveTerrainProof for ${commit} (${canonical.version}) from ${canonicalDir} and ${mirrorDir}`);
