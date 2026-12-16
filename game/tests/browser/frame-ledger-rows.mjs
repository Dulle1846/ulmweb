// Convert a stopped shipped frame-ledger snapshot into plain rows inside the
// browser proof page. The shipped ledger stays unchanged; this mapper lives
// only in the browser proof tooling so runtime code matches the frozen
// live-lock capture commit.
export async function installFrameLedgerRows(page) {
    await page.evaluate(() => {
        const KEYS = [
            "timestamp", "presentedAt", "intervalMs", "rafIntervalMs",
            "drawMs", "worldDrawMs", "simMs", "uiMs", "terrainBuildMs",
            "tick", "day", "season", "zoom", "modalOpen", "paused",
            "mapPanning", "chunkPruneMs", "saveBakeMs"
        ];
        globalThis.__KAC_FRAME_LEDGER_ROWS__ = snapshot => {
            const samples = snapshot?.samples;
            const stride = Number(snapshot?.stride) || 18;
            const count = Math.min(2400, Math.max(0, Number(snapshot?.count) || 0));
            if (!samples || typeof samples.length !== "number" || stride < 18) return [];
            const rows = new Array(count);
            for (let index = 0; index < count; index += 1) {
                const offset = index * stride;
                const row = {};
                for (let column = 0; column < KEYS.length; column += 1) {
                    const value = samples[offset + column] ?? 0;
                    row[KEYS[column]] = column >= 13 && column <= 15 ? Boolean(value) : value;
                }
                rows[index] = row;
            }
            return rows;
        };
    });
}
