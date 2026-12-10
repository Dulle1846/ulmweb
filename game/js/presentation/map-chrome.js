// ═══════════════════════════════════════════════════════════════
//  MAP CHROME — the atlas frame, cartouche and legend
//  Presentation-only DOM. It never receives pointer events and never
//  reads or writes simulation state beyond the display setting.
// ═══════════════════════════════════════════════════════════════

import { tabletopEnabled } from './rendering/tabletop-palette.js';

let chrome = null;
let titleNode = null;
let realmNode = null;
let realmObserver = null;

const LEGEND_ROWS = [
    ["woodland", "WOODLAND"],
    ["highland", "HIGHLAND"],
    ["water", "WATER"],
    ["field", "FIELD"],
    ["town", "SETTLEMENT"],
    ["road", "ROAD"],
];

function buildChrome() {
    const host = document.getElementById("canvas-wrapper");
    if (!host) return null;
    const root = document.createElement("div");
    root.id = "tabletop-atlas-chrome";
    root.className = "tabletop-atlas-chrome";
    root.setAttribute("aria-hidden", "true");

    // The paper tint and grain live in CSS, not a full-screen canvas fill. The
    // compositor applies them once per frame and the low-end path pays almost
    // nothing for the sheet texture.
    const paper = document.createElement("div");
    paper.className = "atlas-paper";

    const frame = document.createElement("div");
    frame.className = "atlas-frame";
    for (const corner of ["nw", "ne", "sw", "se"]) {
        const mark = document.createElement("i");
        mark.className = `atlas-corner atlas-corner--${corner}`;
        frame.appendChild(mark);
    }

    const cartouche = document.createElement("div");
    cartouche.className = "atlas-cartouche";
    const kicker = document.createElement("span");
    kicker.className = "atlas-cartouche__kicker";
    kicker.textContent = "KINGS & CARDS";
    const title = document.createElement("strong");
    title.className = "atlas-cartouche__title";
    title.textContent = "THE TABLETOP ATLAS";
    const realm = document.createElement("span");
    realm.className = "atlas-cartouche__realm";
    realm.textContent = "ELDRIA";
    const rule = document.createElement("i");
    rule.className = "atlas-cartouche__rule";
    cartouche.append(kicker, title, rule, realm);

    const legend = document.createElement("div");
    legend.className = "atlas-legend";
    const legendTitle = document.createElement("span");
    legendTitle.className = "atlas-legend__title";
    legendTitle.textContent = "LEGEND";
    legend.appendChild(legendTitle);
    for (const [kind, label] of LEGEND_ROWS) {
        const row = document.createElement("span");
        row.className = "atlas-legend__row";
        const key = document.createElement("i");
        key.className = `atlas-key atlas-key--${kind}`;
        const text = document.createElement("span");
        text.textContent = label;
        row.append(key, text);
        legend.appendChild(row);
    }

    const note = document.createElement("span");
    note.className = "atlas-legend__note";
    note.textContent = "INK · PAPER · PIGMENT";
    legend.appendChild(note);

    root.append(paper, frame, cartouche, legend);
    host.appendChild(root);
    chrome = root;
    titleNode = title;
    realmNode = realm;
    // The stage label changes when a different realm is loaded. Follow it
    // without polling or a per-frame DOM read.
    const stageRealm = document.getElementById("stage-realm");
    if (stageRealm && typeof MutationObserver === "function") {
        realmObserver?.disconnect();
        realmObserver = new MutationObserver(() => {
            if (chrome?.hidden) return;
            const label = realmLabel();
            if (realmNode && realmNode.textContent !== label) realmNode.textContent = label;
        });
        realmObserver.observe(stageRealm, { childList: true, characterData: true, subtree: true });
    }
    return root;
}

function realmLabel() {
    const stage = document.getElementById("stage-realm")?.textContent?.trim();
    // The stage already names the realm. Prefixing it produced the duplicate
    // "THE REALM OF NEW REALM" on every fresh map.
    if (stage) return stage.toUpperCase();
    const brand = document.getElementById("kingdom-name")?.textContent?.trim();
    return brand || "ELDRIA";
}

export function syncTabletopChrome() {
    if (!chrome && !buildChrome()) return false;
    const enabled = tabletopEnabled();
    chrome.hidden = !enabled;
    chrome.classList.toggle("is-on", enabled);
    document.body.classList.toggle("tabletop-atlas-on", enabled);
    if (enabled && realmNode) {
        const label = realmLabel();
        if (realmNode.textContent !== label) realmNode.textContent = label;
    }
    return enabled;
}

export function tabletopChromeForTest() {
    if (!chrome) return null;
    return {
        visible: !chrome.hidden,
        title: titleNode?.textContent || "",
        realm: realmNode?.textContent || "",
        legendRows: chrome.querySelectorAll(".atlas-legend__row").length,
    };
}
