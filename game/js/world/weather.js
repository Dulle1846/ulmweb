// ── Weather System ─────────────────────────────────────────────
//
// Weather follows the continuous season curves. Snow is only possible while
// there is snow cover, so a summer day can never start a snowfall. Spells are
// short (a few days), and a spell that outlives its season is reconciled on
// the next tick instead of lingering for a whole year.

import { state } from '../core/state.js';
import { randInt as seededRandInt } from '../core/random.js';
import { addLog } from '../systems/events.js';
import { seasonalState } from './season.js';
import { getClimateDriftWeatherBias } from '../systems/climate-drift.js';

const randInt = (min, max) => seededRandInt(min, max, 'weather');

// Weather spells are 3 to 12 days long, so a line for every transition filled
// the bounded chronicle with rain and frost and pushed real history out of the
// reading window: on a live year-30 save 396 of 1,200 entries were weather and
// the archive only reached back seven years. Keep the chronicle to one weather
// line per 15 days, which still reads as a season turning.
const WEATHER_LOG_MIN_DAYS = 15;
const WEATHER_LOG_DETAIL = Object.freeze({
    'THE RAIN STOPS': '#94a3b8',
    'IT BEGINS TO RAIN': '#22d3ee',
    'FOG SETTLES OVER THE LAND': '#cbd5d1',
    'SNOW FALLS OVER THE LAND': '#e0f2fe',
    'THE SKY CLEARS OVER THE FROST': '#dbeafe',
    'THE SNOW TURNS TO RAIN': '#7dd3fc'
});
function logWeather(text) {
    const log = Array.isArray(state.eventLog) ? state.eventLog : [];
    for (const entry of log) {
        if (!WEATHER_LOG_DETAIL[entry?.text]) continue;
        if (Number(state.tick) - Number(entry.tick || 0) < WEATHER_LOG_MIN_DAYS) return;
        break;
    }
    addLog(text, WEATHER_LOG_DETAIL[text] || '#94a3b8');
}

const SEASON_NAMES = ['spring', 'summer', 'autumn', 'winter'];

// Climate drift tilts the same weather table without adding a second weather
// state. Positive drift is warmer and drier, so clear skies gain and rain/snow
// lose; negative drift does the reverse. Zero is exactly the shipped table.
function applyClimateDrift(weights, drift) {
    const bias = Math.max(-1, Math.min(1, Number(drift) || 0));
    if (!bias) return weights;
    return {
        clear: Math.max(0.05, weights.clear + bias * 0.10),
        rain: Math.max(0, weights.rain - bias * 0.05),
        fog: Math.max(0, (weights.fog || 0) - bias * 0.04),
        snow: Math.max(0, weights.snow - bias * 0.05)
    };
}

// Relative weights for one day. Snow is gated by the actual snow-cover curve,
// not by an integer season, so late autumn can see the first snow and a warm
// early spring cannot. The optional drift is a normalized -1..1 bias from the
// saved climate chronicle.
export function weatherWeights(dayOfYear, climate = 'temperate', drift = 0) {
    const { season, snowCover } = seasonalState(dayOfYear, climate);
    // Frequent convective rain is the defining weather of the tropical realm.
    // There is no snow weight at all, even in the calendar winter.
    if (climate === 'tropical') {
        return applyClimateDrift({ clear: 0.28, rain: 0.72, fog: 0, snow: 0 }, drift);
    }
    // Maritime weather is rainier than the temperate baseline, and the cold
    // onshore air banks into fog. The fog state feeds the same render path as
    // the rest of the weather table, so a player can actually encounter it.
    if (climate === 'coastal') {
        const coastalSnow = snowCover > 0.02 ? 0.42 * snowCover : 0;
        return applyClimateDrift({ clear: 0.32, rain: 0.68, fog: 0.18, snow: coastalSnow }, drift);
    }
    // Snowlands spend most of the year under snowfall; a clear cold day is a
    // real break in the weather, and wet spring snow briefly turns to rain.
    if (climate === 'snow') {
        const snowWeight = 0.58 + snowCover * 0.24;
        const rainWeight = season === 0 ? 0.16 : 0.04;
        return applyClimateDrift({
            clear: Math.max(0.12, 0.92 - snowWeight - rainWeight), rain: rainWeight, fog: 0.05, snow: snowWeight
        }, drift);
    }
    const clear = season === 1 ? 0.58 : season === 3 ? 0.26 : 0.40;
    const rain = season === 1 ? 0.42 : season === 3 ? 0.12 : season === 2 ? 0.48 : 0.52;
    // Valley fog belongs to the cool, damp ends of the year. A hot summer noon
    // stays clear or rainy, so the original summer table is unchanged.
    const fog = season === 0 ? 0.10 : season === 2 ? 0.14 : season === 3 ? 0.06 : 0;
    // Snow follows the climate's actual cover; arid and mediterranean winters
    // therefore snow far less often than a northern one.
    const snow = snowCover > 0.02 ? 0.60 * snowCover : 0;
    return applyClimateDrift({ clear, rain, fog, snow }, drift);
}

export function weatherOptionsForDay(dayOfYear, climate = 'temperate', drift = 0) {
    return Object.entries(weatherWeights(dayOfYear, climate, drift))
        .filter(([, weight]) => weight > 0)
        .map(([kind, weight]) => ({ kind, weight }));
}

// Deterministic pick from a 0..1 roll. Exported so the seasonal table can be
// tested without touching mutable game state.
export function pickWeather(dayOfYear, roll, climate = 'temperate', drift = 0) {
    const options = weatherOptionsForDay(dayOfYear, climate, drift);
    const total = options.reduce((sum, option) => sum + option.weight, 0) || 1;
    let cursor = Math.max(0, Math.min(1, Number(roll) || 0)) * total;
    for (const option of options) {
        cursor -= option.weight;
        if (cursor <= 0) return option.kind;
    }
    return options[options.length - 1]?.kind || 'clear';
}

export function weatherAllowed(kind, dayOfYear, climate = 'temperate') {
    if (kind === 'snow') return seasonalState(dayOfYear, climate).snowCover > 0.02;
    // Fog is a real weather state now, not a coast-only visual. Gate it by the
    // same table that selects it so a summer day cannot start a fog spell that
    // the rest of the year offers.
    if (kind === 'fog') return weatherWeights(dayOfYear, climate).fog > 0;
    return kind === 'clear' || kind === 'rain';
}

export function weatherDurationDays(dayOfYear, roll, climate = 'temperate') {
    const { season } = seasonalState(dayOfYear, climate);
    const max = season === 3 ? 12 : 8;
    return 3 + Math.floor(Math.max(0, Math.min(1, Number(roll) || 0)) * (max - 3));
}

export function updateWeather() {
    const climate = state.worldOptions?.climate || 'temperate';
    const drift = getClimateDriftWeatherBias();
    // Old saves stored spells of several hundred days. Clamp them so a summer
    // day cannot keep a snowfall from a previous winter.
    if (!Number.isFinite(state.weatherTimer) || state.weatherTimer > 24) state.weatherTimer = 0;

    if (state.weather === 'snow' && !weatherAllowed('snow', state.dayOfYear, climate)) {
        state.weather = 'rain';
        state.weatherTimer = Math.min(Math.max(1, state.weatherTimer), 3);
        logWeather('THE SNOW TURNS TO RAIN');
        return;
    }

    state.weatherTimer--;
    if (state.weatherTimer > 0) return;

    const previousWeather = state.weather;
    state.weather = pickWeather(state.dayOfYear, randInt(0, 999) / 999, climate, drift);
    state.weatherTimer = weatherDurationDays(state.dayOfYear, randInt(0, 999) / 999, climate);

    // Only a real transition belongs in the chronicle. Re-rolling the same
    // weather used to fill the bounded log with duplicate frost and rain rows.
    const seasonName = SEASON_NAMES[seasonalState(state.dayOfYear, climate).season];
    if (state.weather === previousWeather) return;
    // A spell that starts and never ends read as noise: ten rain starts in one
    // log page, with no line that says the rain is over. Close the spell first.
    if (previousWeather === 'rain' && state.weather !== 'rain') logWeather('THE RAIN STOPS');
    if (state.weather === 'rain') logWeather('IT BEGINS TO RAIN');
    if (state.weather === 'fog') logWeather('FOG SETTLES OVER THE LAND');
    if (state.weather === 'snow') logWeather('SNOW FALLS OVER THE LAND');
    if (state.weather === 'clear' && seasonName === 'winter') logWeather('THE SKY CLEARS OVER THE FROST');
}
