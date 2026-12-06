// One weather-to-wind table for the canopy, understory, loose leaves and
// ambient motes. These used to live in both terrain.js and
// optical-atmosphere.js, so a storm change could bend the trees without moving
// the pollen (or the reverse).

export function windMultiplierFor(weather = "clear") {
    const name = String(weather || "clear").toLowerCase();
    if (name === "storm") return 2.35;
    if (name === "rain") return 1.28;
    if (name === "fog") return 0.72;
    return 1;
}
