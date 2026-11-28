// DOM-free post-load housekeeping. A local load or realm import replaces live
// state beneath module-level caches that outlive resetForRun() and
// restoreSaveSnapshot(); clearing them once here stops a derived view, survey
// or memoised tuning value from describing the previous realm. Every call is a
// bounded one-shot reset, so this is safe to repeat and never touches save data.
import { invalidateForestAtlasSurvey } from "../presentation/forest-atlas-panel.js";
import { clearExpeditionSurveyCache, expeditionSurveyCacheStats } from "../presentation/expeditions-panel.js";
import { resetItemLexicon } from "../presentation/item-lexicon-panel.js";
import { resetStatisticsExplorer } from "../presentation/statistics-panel.js";
import { resetTimelineView } from "../presentation/event-timeline-panel.js";
import { clearForestVisibilityCache, forestVisibilityCacheStats } from "../presentation/rendering/terrain.js";
import { invalidateForestPresentationCache, forestPresentationCacheStats } from "../systems/forest-presentation.js";
import { invalidateBiomeTileCache } from "../systems/biome-resource-state.js";
import { clearForestModelCaches, resetForestModelTelemetry } from "../world/forest-model.js";
import { clearRouteCache, routeCacheStats } from "../systems/logistics.js";
import { clearPathCache } from "../simulation/villagers.js";
import { clearRegionalSiteCache, regionalSiteCacheStats } from "../simulation/buildings.js";
import { invalidateHazardModifierCache } from "../systems/hazard-modifiers.js";
import { clearBuildingFormCache } from "../world/building-forms.js";
import { resetGrasslandUseCache } from "../systems/grassland-use.js";
import { clearForestHabitatCache, forestMovementCacheStats } from "../systems/resource-geography.js";
import { clearForestIndustrySiteCache, forestIndustrySiteCacheStats } from "../systems/forest-industries.js";
import { clearForestCultureHomeCache, forestCultureHomeCacheStats } from "../systems/forest-culture.js";
import { invalidateRoomBonusCache } from "../systems/rooms.js";
import { invalidateCrownDread } from "../systems/crown-dread.js";
import { invalidateBiomeMarketLink } from "../systems/biome-market-link.js";
import { invalidateSpecialBiomeInfluence } from "../systems/special-biome-couplings.js";

let loadResetCount = 0;

export function derivedViewResetCount() { return loadResetCount; }

export function invalidateDerivedViewsForLoadedRealm() {
    loadResetCount++;
    invalidateForestAtlasSurvey();
    clearExpeditionSurveyCache();
    resetItemLexicon();
    resetStatisticsExplorer();
    resetTimelineView();
    clearForestVisibilityCache();
    invalidateForestPresentationCache();
    invalidateBiomeTileCache();
    clearForestModelCaches();
    resetForestModelTelemetry();
    clearRouteCache();
    clearPathCache();
    clearRegionalSiteCache();
    invalidateHazardModifierCache();
    clearBuildingFormCache();
    resetGrasslandUseCache();
    clearForestHabitatCache();
    clearForestIndustrySiteCache();
    clearForestCultureHomeCache();
    invalidateRoomBonusCache();
    invalidateCrownDread();
    invalidateBiomeMarketLink();
    invalidateSpecialBiomeInfluence();
}

// Small read-only diagnostics for focused tests and the browser proof. The
// counts come from bounded caches; reading them never creates or warms an
// entry, so they can be sampled before and after a load without changing it.
export function derivedViewCacheStats() {
    return {
        routes: routeCacheStats(),
        forestMovement: forestMovementCacheStats(),
        forestPresentation: forestPresentationCacheStats(),
        regionalSites: regionalSiteCacheStats(),
        industrySites: forestIndustrySiteCacheStats(),
        cultureHome: forestCultureHomeCacheStats(),
        forestVisibility: forestVisibilityCacheStats(),
        expeditionSurvey: expeditionSurveyCacheStats()
    };
}
