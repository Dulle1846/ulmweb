# Unendliche Welt 2.1 — Bestandsaufnahme, Zielarchitektur und Implementierungsplan

**Status:** Plan (Prompt 1). Dieser Auftrag ändert die Laufzeit nicht.
**Basis:** `ulmweb-branch`, Commit `47be910`, Spielversion 3.116.0.
**Geltung:** Verbindliche Grundlage für Prompt 2 und alle folgenden Implementierungsschritte.
**Sprache:** Deutsch, weil der Auftrag deutsch ist. Codebegriffe, Pfade und IDs bleiben englisch.

## 0. Ergebnis

Die heutige Welt ist ein **endliches Raster**: ein Seed erzeugt genau ein Rechteck mit
Höhen-, Feuchtigkeits- und Temperaturfeldern, danach werden Hydrologie, Ressourcen,
Wald, Seltenbiome und der Nebel über dieses eine Raster gelegt. Die Begrenzung steckt
nicht in einer einzigen Konstante. Sie steckt in vier Annahmen, die über den ganzen
Code verteilt sind:

1. **Normalisierte Form:** `sampleHeight()` rechnet `wx / W` und `wy / H`. Damit ist
   jeder Punkt relativ zur endlichen Karte definiert.
2. **Vollflächige Arrays:** Gelände, Hydrologie, Ressourcen und Nebel liegen als
   `W × H`-Arrays im Speicher.
3. **Vollflächige Backware:** `prerenderTerrain()` backt ein einziges Canvas über die
   ganze Welt; `drawBakedGround()` schneidet daraus nur den sichtbaren Teil.
4. **Harte Ränder:** Kamera, Platzierung, Pfadfindung, Minimap und Save-Validierung
   klemmen auf `worldW`/`worldH`.

Die Zielarchitektur ersetzt diese vier Annahmen, ohne eine zweite Weltengine zu bauen:

- **Ein** deterministischer Sampler liefert Gelände, Klima und Wasser pro Koordinate.
- **Chunks** sind nur ein Speicher- und Bake-Cache, nie die Quelle der Wahrheit.
- **Dauerhafte Änderungen** bleiben bei ihren heutigen Besitzern und werden pro
  Koordinate gespeichert, nicht pro Weltarray.
- **Alte Spielstände** bleiben als begrenzte Insel exakt erhalten und öffnen an ihrem
  Rand die unendliche Welt über einen 32 Kacheln breiten Übergang.

Damit bleibt die bestehende Simulation intakt. Es entsteht kein zweites Gelände, keine
zweite Hydrologie und kein zweiter Spielzustand.

---

## 1. Bestandsaufnahme

### 1.1 Realer Datenfluss einer Welt

Von der Gründung bis zum Bild läuft heute diese Kette:

| Schritt | Funktion | Ergebnis |
|---|---|---|
| 1 | `resolveWorldDimensions()` in `js/world/terrain-model.js` | feste `w/h` aus `WORLD_SIZES` (128–576) |
| 2 | `generateWorldData()` | `heights`, `moistures`, `temperatures` als `Float32Array` in `W × H × resolution` |
| 3 | `carveWaterFeatures()` | Flüsse und Seen werden in dasselbe Höhenarray geschnitten |
| 4 | `initWorld()` in `js/world/world.js` | Arrays in `state`, dann Hydrologie, Biome, Ressourcen, Wald, Seltenbiome, Atlas |
| 5 | `prerenderTerrain()` | ein Canvas `terrainPixW × terrainPixH` mit Farbe, Hillshade, Grain und Biomen |
| 6 | `drawTerrain()` / `drawBakedGround()` | sichtbarer Ausschnitt des Canvas plus Detail-Layer und Nebel |
| 7 | `drawWorld()` in `js/presentation/rendering/renderer.js` | Straßen, Felder, Kartenlayer, Entitäten, Bauwerke, Effekte |
| 8 | `serializeSaveSnapshot()` | DTOs; Gelände wird **nicht** gespeichert, sondern aus dem Seed neu gebaut |
| 9 | `migrateSaveSnapshot()` → `validateSaveSnapshot()` → `restoreSaveSnapshot()` | Schema 16, Prüfung, `initWorld()`, dann Overlays |

Die Welt ist also bereits **seed-deterministisch**. Das ist der entscheidende Vorteil:
Ein unendlicher Raum braucht keine gespeicherte Karte, sondern nur eine Funktion
`(seed, x, y) → Gelände` und einen Cache für das, was der Spieler gerade sieht.

### 1.2 Dateneigentümer heute

| Eigentümer | Daten | Lebensdauer |
|---|---|---|
| `js/world/terrain-model.js` | Höhe, Feuchte, Temperatur, Flüsse, Paletten | neu berechnet bei jedem Laden |
| `js/core/state.js` | ein globales `state`-Objekt hält `worldW`, `worldH`, `heightMap`, `moistureMap`, `temperatureMap`, `terrainCanvas`, `explored` und `hydrology` | Laufzeit, ein Besitzer für alle |
| `js/world/world.js` | füllt diese Felder in `initWorld()` und backt `terrainCanvas` | Laufzeit, Gelände neu gebaut |
| `js/world/water.js` | ein Hydrologie-Raster pro Welt | abgeleitet, nie gespeichert |
| `js/systems/resource-geography.js` | `forestStock`, `stoneStock`, `fertility`, `waterAccess` usw. als `W × H` | Baseline erzeugt, Änderungen gespeichert |
| `js/systems/geology.js` | Boden, Schichten, Vorkommen, Werke | Baseline plus Ledger |
| `js/world/forest-ecology.js` | Bestand pro Kachel, rein abgeleitet | deterministisch |
| `js/systems/forest-succession.js`, `js/systems/tree-vegetation.js` | Stock, Alter, Eingriffe | Ledger |
| `js/systems/roads.js` | `state.roads.tiles` als Map `"x:y"` | gespeichert |
| `js/world/entities.js` | Gebäude und Einheiten mit `x, y` | gespeichert |
| `js/systems/world-map.js` + `js/world/world-regions.js` | vier diplomatische Regionen, zehn Provinzen, Karawanen | gespeichert, **schematsch**, nicht kachelbasiert |
| `js/core/save-validation.js` | Schema 16, Caps und Formprüfungen | Persistenzvertrag |

Wichtig: `js/systems/world-map.js` ist **keine** Geländekarte. Es ist die politische
Übersichtskarte mit festen Ankerpunkten (`0…1`). Sie braucht keine Chunks, sondern
eine neue Zuordnung von Provinz zu Weltregion.

### 1.3 Was bereits koordinatenfest ist

Diese Systeme funktionieren ohne Umbau weiter, weil sie pro Kachel oder pro Entität
rechnen:

- Gebäude, Einheiten, Berufe, Routinen und Besitz (`js/world/entities.js`, `js/simulation/villagers.js`).
- Straßen als Koordinaten-Map mit 5.000er-Cap.
- Waldbestand pro Kachel (`forestStandAt(seed, x, y)`), Arten, Alter, Ernte.
- Geologie, Boden, Wasserwerke, Baumvegetation, Hazard-Narben als Ledger.
- Expeditionen: acht Sites, Koordinaten und Dauerzustand.
- Kartenlayer, Auswahl, Baugeist, UI und Panels, solange die Koordinaten gültig sind.

Diese Systeme sind die Grundlage. Sie werden nicht ersetzt.

### 1.4 Die tatsächlichen Begrenzungen

| Stelle | Annahme | Wirkung heute |
|---|---|---|
| `js/core/config.js` `WORLD_W`, `WORLD_H` | 160 als Rückfall | jeder Code, der `state.worldW` nicht liest, rechnet mit 160 |
| `js/world/terrain-model.js` `WORLD_SIZES` | sieben feste Größen, größte 576 | die Karte ist eine Auswahl, kein Raum |
| `sampleHeight(wx, wy, W, H)` | `nx = wx / W`, `ny = wy / H`, dann Formmaske | außerhalb der Karte wird geklemmt; dieselbe Küste wiederholt sich |
| `sampleTemperature(wx, wy, W, H, h, sea)` | `latitude = 1 - abs(wy / H - 0.5) * 2` | die unendliche Ebene bekäme einen einzigen Äquator und Pole an den alten Rechteckkanten |
| `terrainResolutionFor(w, h)` | Auflösung hängt von der **Weltgröße** ab | ein Chunk kann nicht unabhängig gebacken werden |
| `generateWorldData()` | alloziert `pixW × pixH` und füllt alles | Speicher und Startzeit wachsen mit der Fläche |
| `getWorldData()` | ein einziger `cachedWorldKey` / `cachedWorldData` für die ganze Welt | zwei Regionen können nicht gleichzeitig im Cache liegen |
| `state.rivers` | absolute Pixelindizes in `pixW × pixH` | Flussdaten sind ohne die ganze Karte nicht lesbar |
| `carveWaterFeatures()` | globale Kandidatensuche, D8 über das ganze Raster | Flüsse sind ohne ganze Karte nicht reproduzierbar |
| `js/world/world.js` `initWorld()` | baut alle abgeleiteten Weltsysteme auf einmal | jeder Ladevorgang kostet die volle Welt |
| `js/world/world.js` `getHeightAt()` | außerhalb des Arrays `return 0` | „außerhalb“ ist Tiefsee, keine neue Küste |
| `js/world/world.js` `revealArea()` | klemmt auf `0…W/H` | Erkundung endet am Rand |
| `js/presentation/camera.js` `clampCamera()` | Kamera klemmt auf Weltpixel | der Rand ist eine unsichtbare Wand |
| `js/presentation/camera.js` `centerCamera()`, `resize()` | Mitte ist `worldW / 2` | setzt eine endliche Mitte voraus |
| `js/presentation/rendering/terrain.js` `drawBakedGround()` | Quelle ist **ein** `state.terrainCanvas` | ohne Vollbild-Bake kein Bild |
| `js/presentation/rendering/terrain.js` `getFogCanvas()` | Canvas in `W × H` | Nebel ist ein Weltbild |
| `js/presentation/rendering/terrain.js` `visibleTileBounds()` | `endX/endY` werden auf Weltmaß geklemmt | Detail-Layer endet am Rand |
| `js/presentation/rendering/terrain.js` `prepareForestOcclusionField()` | Feld über die ganze Welt | Sichtlinie ist weltgroß |
| `js/presentation/rendering/terrain.js` `seasonalTintOverlay()` | Vollbild-Canvas in `terrainPixW × terrainPixH` | Jahreszeiten-Tönung braucht die ganze Welt |
| `js/presentation/rendering/minimap.js` | Schleife über alle Kacheln | Minimap-Kosten wachsen mit der Fläche |
| `js/systems/resource-geography.js` | `Uint16Array(W × H)` und `length === cells` | Ressourcen brauchen die ganze Welt |
| `js/world/water.js` | Hydrologieraster `width × height` | Wasser braucht die ganze Welt |
| `js/core/save-runtime.js` | `explored.length === worldW` | alte Saves sind rechteckig |
| `js/core/save-validation.js` | `savedCellCount` aus `resolveWorldDimensions()` | jede andere Form wird abgelehnt |
| `js/presentation/build-mode.js` `validPlacement()` | „Outside the realm“ an `0…W/H` | Bauen endet am Rand |
| `js/presentation/input.js` | Pointer außerhalb `0…W/H` wird verworfen | kein Klick jenseits des Randes |
| `js/presentation/rendering/renderer.js` | Straßen-/Feld-Schleifen klemmen auf `worldWidth()-1` | der Rand ist überall |
| `js/simulation/villagers.js` `getReachableTiles()` | Flood-Fill über das ganze Gehfeld | Pfadfindung ist O(Welt) |
| `js/presentation/rendering/biome-identity-render.js` | `x >= worldW` wird verworfen | Biomanzeige endet am Rand |
| `js/core/save-validation.js` Straßen, `js/systems/forest-succession.js`, `js/systems/forest-gathering.js` | Schlüssel `^\d+:\d+$` | negative Koordinaten werden abgelehnt; die Frontier westlich und nördlich des Ursprungs verliert ihre Ledger |
| Terrain- und Nebel-Consumer | 25 Dateien lesen `state.heightMap`/`moistureMap`/`temperatureMap`, 15 lesen `state.explored` | ein Umbau von `js/world/world.js` allein erreicht die Simulation nicht (Anhang A) |
| `js/world/world-regions.js` | zehn Provinzen mit `0…1`-Ankern | Politik ist an eine Karte gebunden |
| `js/systems/goblin-tide.js` | A* alloziert `Int32Array(total)` über alle Terrainpixel | jede Welle kostet die ganze Welt |
| `docs/TECHNICAL_FOUNDATION.md` | nennt 160×160 und 3 Samples | Dokument ist gegenüber dem Code veraltet |

### 1.5 Vorhanden, fehlend, Umbau

| Bereich | Vorhanden | Fehlt | Nötig |
|---|---|---|---|
| Gelände | deterministischer Seed, 14 Klimata, Paletten, Hillshade | koordinatenfester Sampler ohne Weltnormierung | **Umbau** von `sampleHeight` in einen unendlichen Kern; alte Pfade bleiben |
| Flüsse | D8, Seen, Ufer, Hydrologie, 26 Wasserklassen | chunkübergreifende, ordnungsunabhängige Quelle | **neu** grobes Einzugsgebietsnetz plus lokale Kerbe |
| Chunks | keine | Cache, Lebenszyklus, Budget | **neu** `js/world/chunk-store.js` |
| Rendering | sichtbarer Ausschnitt, Detail-Layer, LOD, Bake-Cache | Chunk-Bakes, LOD-Bänder, Nahtgarantie | **Umbau** von `drawBakedGround` |
| Nebel/Minimap | vorhanden, weltgroß | chunkweise Masken, lokales Fenster | **Umbau** |
| Ressourcen | deterministisch pro Kachel, Ledger | Abfrage ohne `W × H`-Array | **Umbau** auf `resourceAt()` plus Ledger |
| Hydrologie | abgeleitetes Raster | Abfrage pro Kachel/Chunk | **Umbau** auf Chunk-Raster plus grobes Netz |
| Pfadfindung | direkter A*, 16/8/4-Gitter, Routen-Cache | chunkweite Hierarchie ohne Welt-Flood | **Erweiterung** des vorhandenen Pfads |
| Persistenz | Schema 16, Migrationen, Validierung | Weltumschlag, Chunk-Deltas, Offsets | **neu** Schema 17 |
| Politik | zehn Provinzen, vier Regionen | Zuordnung zu unendlichen Regionen | **Erweiterung** |
| Visual | hochwertiger Canvas-Wald, Biomen, Wasser | einheitliche Tabletop-Malerei | **Überarbeitung** in Phase 8 |

### 1.6 Systemerhalt

Der Auftrag verlangt, dass jedes vorhandene System weiterlebt. Diese Tabelle ist die
Abnahmeliste pro System. Sie wird in der jeweiligen Phase abgehakt.

| System | Eigentümer | Annahme an die Welt | Lösung | Phase |
|---|---|---|---|---|
| Biome und regionale Vegetation | `js/world/biome-generation.js`, `js/world/vegetation-density.js` | Array-Index und `worldW` | Chunk-IDs plus Region (256) | 5 |
| Wälder und Waldökologie | `js/world/forest-ecology.js`, `js/world/regional-forests.js`, `js/world/forest-dynamics.js` | rein pro Kachel | unverändert; `forestStandAt(seed, x, y)` bleibt Wahrheit | 5 |
| Berge, Täler und Geologie | `js/world/geology.js`, `js/systems/geology.js` | pro Kachel plus Ledger | unverändert; Ledger-Schlüssel bleiben | 5 |
| Flüsse, Seen, Küsten und Hydrologie | `js/world/water.js`, `js/world/coast-ecology.js` | globales Raster | grobes Netz plus lokale Kerbe plus `hydroAt()` | 5 |
| Ressourcen und Rohstoffe | `js/systems/resource-geography.js` | `W × H`-Arrays | `resourceAt()` plus Ledger | 5 |
| Landwirtschaft und Boden | `js/systems/fields.js`, `js/world/building-forms.js` | Höhen-/Feuchte-Arrays | Chunk-Sampler | 5 |
| Gebäude und Bauplätze | `js/world/entities.js`, `js/presentation/build-mode.js` | `0…W/H` | Bereichsprüfung gegen Spielbereich | 3 |
| Straßen und Handelswege | `js/systems/roads.js`, `js/systems/world-map.js` | `"x:y"`, positive Ganzzahlen | negative Schlüsselgrammatik plus bestehende Karawanen | 4 |
| Bewohner und Tiere | `js/simulation/villagers.js`, `js/world/forest-fauna-ecology.js`, `js/systems/forest-fauna.js` | lokale Bewegung, weltweiter Flood-Fill | Nav-Chunks; Fauna bleibt pro Kachel | 6 |
| Jahreszeiten und Klima | `js/world/season.js`, `js/world/weather.js`, `js/systems/climate-drift.js` | keine Weltgröße | unverändert; regionale Klimablende | 1 |
| Naturkatastrophen | `js/systems/environmental-hazards.js`, `js/world/volcano-hazards.js`, `js/world/snow-hazards.js`, `js/systems/hazard-scars.js` | teils Arrays, teils Koordinaten | Koordinaten-Ledger plus Chunk-Sampler | 5 |
| Politische Provinzen und Königreiche | `js/world/world-regions.js`, `js/systems/world-map.js` | `0…1`-Anker | Region (256) plus Katalog | 7 |
| Expeditionen und Entdeckungen | `js/systems/expeditions.js`, `js/systems/biome-resource-state.js`, `js/systems/special-biome-state.js` | feste Site-Zahl, Array-Erkundung | Site-Ringe um die Startregion, Chunk-Erkundung | 7 |
| Seltenbiome und Atlas | `js/systems/biome-resource-state.js`, `js/systems/special-biome-state.js` | ein Atlas pro Welt | Atlas pro Region | 5 |
| Kartenlayer und UI | `js/presentation/rendering/renderer.js`, `js/presentation/rendering/ui.js` | `worldW`-Schleifen | sichtbare Chunks | 3 |
| Speichern und Laden | `js/core/save-runtime.js`, `js/core/save-validation.js`, `js/core/save-migrations.js` | rechteckige Welt | Weltumschlag Schema 17 | 7 |

### 1.7 Gründungsfluss

Der erste Bildschirm verkauft heute eine endliche Karte. Das muss sich mit der
Weltarchitektur ändern, sonst beginnt das Spiel mit einem falschen Versprechen:

| Stelle | Heute | Ziel |
|---|---|---|
| `js/app/main.js` `renderPreview()` | `renderWorldPreview()` malt die ganze Welt und setzt `world-preview-size` auf `dims.w + " × " + dims.h + " TILES"` | malt die **Startregion** und schreibt `ENDLESS · START REGION 176 × 176` |
| `js/app/start-randomizer.js` | wählt aus `WORLD_SIZES` und `WORLD_SHAPES` | wählt Startklima, Startbiom-Stil und einen Startpunkt; keine Weltgröße |
| `js/world/terrain-model.js` `WORLD_SIZES` | sieben Größen von 128 bis 576 | nur noch Startregion-Größe (128 / 176 / 224) für die erste Karte |
| `js/world/terrain-model.js` `WORLD_SHAPES`, `shapeField()` | fünf Formen, normalisiert auf `0…1` | fünf **Regionalstile** (Kontinent, Archipel, Küste, Binnenland, Tal), die als Maske der Startregion und als Nachbarregion-Regel dienen |
| `js/world/terrain-model.js` `renderWorldPreview()` | zeichnet das ganze Rechteck | bekommt `bounds` und zeichnet nur die Startregion plus weichen Rand |

Der Spieler sieht damit weiterhin eine Karte, die er versteht, aber sie ist ein
Ausschnitt und kein Versprechen auf ein Ende. Größe und Form bleiben als Stilwahl
erhalten; sie heißen nur nicht mehr „Welt“.

---

## 2. Zielarchitektur

### 2.1 Koordinatenvertrag

Es gibt genau vier Ebenen. Jede Datei benutzt die passende, keine rechnet selbst.

| Ebene | Einheit | Typ | Definition |
|---|---|---|---|
| Weltpunkt | Kachel, gebrochen | `number` | `x, y` frei, für Kamera und Entitäten |
| Kachel | ganzzahlig | `int` | `tx = floor(x)`, `ty = floor(y)` |
| Chunk | 32 × 32 Kacheln | `int` | `cx = floor(tx / 32)`, `lx = tx - cx * 32` |
| Region | 256 × 256 Kacheln | `int` | `rx = floor(tx / 256)` für Klima, Politik, Entdeckung |

Verbindliche Regeln:

- `js/world/coords.js` ist der **einzige** Ort für `floor`, Modulo, Chunk-Schlüssel
  und Koordinatenprüfung. Ein Guard-Test verbietet `Math.floor(tx / 32)` außerhalb
  dieser Datei.
- Chunk-Schlüssel sind `"cx,cy"` mit `-0` normalisiert.
- Gültiger Spielbereich: **±1.000.000 Kacheln** pro Achse. Das ist keine Kartenkante,
  sondern eine Gleitkomma-Sicherung. Sie wird im UI nie als Grenze gezeigt.
- Negative Koordinaten sind erlaubt und werden mit `Math.floor`, nicht mit `| 0`,
  berechnet.
- Die Kamera rechnet relativ zur Kameraposition, damit große Koordinaten keine
  Präzisionsfehler erzeugen.
- `worldBounds()` liefert im unendlichen Modus `null`. Jeder Aufrufer muss `null`
  beherrschen; ein Test sammelt alle Aufrufer.

### 2.2 Deterministische Erzeugung

Der heutige globale Permutationszustand (`initNoise`) ist für Chunks ungeeignet, weil
die Reihenfolge der Erzeugung das Ergebnis beeinflussen kann. Der unendliche Kern
benutzt deshalb **zustandsloses Rauschen**:

```text
hash32(seed, salt, x, y)      → uint32
unit(seed, salt, x, y)        → [0,1)
valueNoise(seed, salt, x, y)  → bilinear, smoothstep
fbm(seed, salt, x, y, oct)    → 4 Oktaven
```

Eigenschaften, die Tests erzwingen:

1. **Reihenfolgeunabhängig:** 1.000 zufällige Chunk-Ladereihenfolgen erzeugen
   bytegleiche Arrays.
2. **Nahtgleich:** Jeder Randpixel wird aus derselben globalen Sample-Koordinate
   berechnet. Nachbarchunks teilen sich den Randwert exakt.
3. **Kein globaler Stream:** Chunk-Erzeugung liest nie `state.randomStreams` und
   schreibt nie in den Spielzufall.
4. **Versionstreue:** `terrainVersion 4` bleibt für alte Saves bytegleich. Der
   unendliche Kern bekommt `TERRAIN_GENERATION_VERSION 5`.

Form des unendlichen Geländes:

- Statt einer zentrierten Kontinentmaske benutzt der Kern eine **warped
  Land/See-Maske** aus sehr niedriger Frequenz. Sie hat kein Zentrum und keine Kante.
  Der Startpunkt wird durch eine deterministische Spiralsuche auf trockenem Land
  gesucht, nicht durch `W / 2`.
- Der Spieler wählt weiterhin ein **Startklima**. Dieses gilt für die Startregion.
  Über 2.048 Kacheln blendet `climateAt(region)` in Nachbarklimata über. So bleibt
  der Start vertraut, und die Welt wird nach Norden, Süden, Osten und Westen
  glaubwürdig anders. Die Auswahl wird nicht zur unsichtbaren Wand.
- Höhe, Feuchte und Temperatur bleiben kontinuierliche Felder. Es gibt keine
  Kachel-Biomtabelle als Wahrheit; Biome werden weiterhin aus den drei Werten
  klassifiziert.
- `sampleTemperature()` verliert `wy / H`. Version 5 benutzt eine **Klimazone**
  `climateZone(x, y)`: ein niederfrequentes Feld plus Regionstyp. Die Startregion
  erhält exakt das gewählte Klima; jede Region (256) bekommt einen Klimaanteil,
  der über 2.048 Kacheln weich geblendet wird. Damit gibt es keinen einzelnen
  Äquator und keine Pole an einer Rechteckkante.
- `state.rivers` speichert keine absoluten Pixelindizes mehr. Jeder Chunk hält
  seine Flussläufe relativ zu `(cx, cy)`; die grobe Netzdefinition liegt in
  `js/world/infinite-terrain.js`.

### 2.3 Chunk-Lebenszyklus

Ein Chunk ist ein **Cache-Objekt**, kein Spielzustand.

```text
absent → queued → sampling → resident → baking → resident
                                  ↘ dirty → baking
resident → evicted (nur ohne Pin und ohne offene Bake)
```

| Feld | Inhalt |
|---|---|
| `cx, cy` | Chunk-Koordinate |
| `version` | Geländeversion |
| `heights, moistures, temperatures` | `Float32Array(128 × 128)` bei 4 Samples/Kachel |
| `biomeIds` | `Uint8Array(32 × 32)` |
| `hydro` | Kanal, Ufer, Seetyp pro Kachel, abgeleitet |
| `resourceBase` | kompakte Baseline pro Kachel, abgeleitet |
| `bake` | ein Canvas je LOD-Stufe, sonst `null` |
| `revision` | steigt bei Neu-Bake |
| `lastUsed` | LRU |

Regeln:

- **Residenz richtet sich nach Zoom und Viewport, nicht nach einer festen 3 × 3-Insel.**
  Bei `ZOOM_MIN = 0.055`, `CELL = 48` und 600 × 900 zeigt die Kamera 227 × 341
  Kacheln, also 88 Chunks; bei 1440 × 900 sind es etwa 198. Eine feste 3 × 3-Residenz
  würde bei jedem weiten Blick dauernd nachladen.
- **Near-Tier (4 Samples/Kachel):** Kamerachunk plus zwei Ringe, maximal 5 × 5 = 25
  Chunks. Näher an der Kamera wird zuerst geladen.
- **Far-Tier (1 Sample/Kachel):** jeder sichtbare Chunk außerhalb des Near-Tiers,
  maximal 120 Chunks. Er hält nur 32 × 32-Werte und einen 32 × 32-Bake. Beim
  Hineinzoomen wird derselbe Chunk als Near neu gesampelt.
- **Endlos-Zoom:** Für `mode: "endless"` gilt `ZOOM_MIN_ENDLESS = 0.10`; die
  strategische Übersicht ist die politische Weltkarte. Der alte `ZOOM_MIN = 0.055`
  bleibt für begrenzte Legacy-Reiche. Damit bleibt die sichtbare Chunkzahl auch
  bei 1440 × 900 beherrschbar.
- **Erzeugung im Worker:** `js/world/chunk-worker.js` erzeugt Near- und Far-Arrays
  und überträgt sie als Transferables. Der Main Thread empfängt und backt in
  Zeitscheiben. Ohne Worker: maximal 4 ms zusammenhängende Erzeugung pro Frame,
  danach ein Lade-Schleier; kein Frame-Block über dem Budget.
- **Kein Spielwissen im Chunk.** Entitäten, Straßen, Besitz und Ledger liegen
  außerhalb. Ein evicteter Chunk verliert nichts.
- **Deterministischer Neuaufbau:** Ein erneut geladener Chunk ist bytegleich, außer
  der Ledger überschreibt Werte.

Gemessener Ausgangspunkt (dieser Workspace, 2026-12-10): `sampleHeight()` kostet
**0.493 µs/Punkt**; ein 128²-Chunk kostet allein für Höhe **8.08 ms** (Median aus fünf
Läufen). Drei Felder ergeben rund **24 ms** pro Near-Chunk vor Hydrologie,
Ressourcen und Bake. Deshalb ist die Erzeugung im Worker nicht optional.

Geschätzter Speicher pro Chunk:

| Teil | Near (4 Samples) | Far (1 Sample) |
|---|---:|---:|
| drei `Float32Array` | 192 KB | 12 KB |
| Biomen, Hydrologie, Ressourcenbasis | ca. 12 KB | ca. 2 KB |
| Bake RGBA | 64 KB | 4 KB |
| **Summe** | **ca. 268 KB** | **ca. 18 KB** |

25 Near-Chunks (6,7 MB) plus 120 Far-Chunks (2,2 MB) ergeben ca. **8,9 MB**
Gelände-Cache. Das bleibt unter dem 16-MB-Ziel und unter dem heutigen
Vollwelt-Speicher eines großen Reiches.

### 2.4 Besitz und Persistenz

Der wichtigste Grundsatz: **Kein zweiter Besitzer für Spieldaten.**

- `js/world/chunk-store.js` besitzt nur ephemere Geländearrays und Bakes.
- `js/world/world-extent.js` besitzt den persistenten **Weltumschlag**: Modus, Seed,
  Chunk-Größe, Geländeversion, Startpunkt, alte Inselgrenzen, Liste der Chunks mit
  erkundeten Bits.
- Jedes heutige System behält seine Daten und seinen Serializer:
  `js/systems/roads.js` speichert Straßen weiter als `"x:y"`-Map; `js/systems/tree-vegetation.js` speichert
  Bäume weiter als Ledger; `js/systems/geology.js` speichert Werke weiter als Ledger;
  `js/systems/resource-geography.js` speichert weiter nur Abweichungen von der Baseline.
- Der Weltumschlag ist ein **Index**, keine Kopie. Er sagt beim Laden, welche Chunks
  gespeicherte Deltas haben, und ruft dann die vorhandenen Normalizer auf.

Dauerhafte Regel: **Was der Spieler ändert, wird pro Koordinate gespeichert.** Was
aus Seed und Koordinate folgt, wird nie gespeichert. Das hält Saves klein und macht
jede Welt reproduzierbar.

Schlüsselgrammatik: Alle Ledger benutzen `^-?\d+:-?\d+$`. `js/systems/geology.js` und
`js/systems/water.js` erlauben bereits negative Werte. `js/core/save-validation.js`
(Straßen), `js/systems/forest-succession.js` und `js/systems/forest-gathering.js`
lehnen sie heute ab; Phase 2 ändert die Validatoren und migriert bestehende Schlüssel.
Ohne diese Änderung verliert die Frontier westlich und nördlich des Ursprungs ihre
Straßen, Forstfolgen und Erntezeiten.

### 2.5 Rendering und Level of Detail

Der heutige Bake bleibt das Vorbild, wird aber pro Chunk ausgeführt.

| LOD | Wann | Samples/Kachel | Canvas pro Chunk | Inhalt |
|---|---|---|---|---|
| `FAR` | Zoom < 0.12 | 1 | 32 × 32 | Küstenlinie, Land/See, Biomenfarbe, Waldstippel |
| `MID` | 0.12–0.35 | 2 | 64 × 64 | + Relief, Flussbänder, Waldmasse |
| `NEAR` | ≥ 0.35 | 4 | 128 × 128 | + Grain, Ufer, Hachuren, Konturen |
| `DETAIL` | wie heute | 4 | sichtbarer Ausschnitt | bestehender Detail-Layer, Bäume, Boden, Wasser |

Regeln:

- `drawBakedGround()` iteriert **sichtbare Chunk-Koordinaten**, nicht Pixel der Welt.
  Für jeden Chunk: exakter Quellrechteck-Ausschnitt, `drawImage` mit ganzzahligen
  Zielkoordinaten.
- Ein Chunk wird nur neu gebacken, wenn er neu ist, schmutzig wurde oder das
  LOD-Band wechselt. Kein Bake pro Frame.
- Der Bake läuft in Zeitscheiben und schreibt zuerst in ein Offscreen-Canvas; erst
  das fertige Canvas wird getauscht. Kein halber Chunk auf dem Schirm.
- Detail-Layer, Entitäten und UI bleiben unverändert sichtbarkeitsbasiert.
- Der Nebel wird pro Chunk als 32 × 32-Bitmaske geführt und als geglättetes Bild
  gezeichnet. Kein `W × H`-Canvas mehr.
- Die Minimap zeigt ein **lokales Fenster** um die Kamera plus einen Maßstab. Sie
  iteriert nur sichtbare Chunks.
- Der Weltkarten-Layer bleibt schematisch (Diplomatie), wird aber an Weltregionen
  gebunden.

Nahtgarantie:

- Jeder Bake sampelt mit **1 Kachel Überhang** (Apron) für Hillshade, Küstenabstand
  und Kantenlicht.
- Der Randpixel eines Chunks und der Randpixel des Nachbarn benutzen dieselbe globale
  Sample-Koordinate. Ein Test misst den maximalen Farbunterschied über 100 Nähte:
  Ziel **≤ 2/255** pro Kanal.
- Wasser und Flüsse werden aus derselben globalen Quelle geschnitten, nicht pro
  Chunk neu gewürfelt.

### 2.6 Hydrologie ohne Weltarray

Die heutige Hydrologie ist ein abgeleitetes Raster über die ganze Welt. Für
unendliche Räume wird sie dreistufig:

1. **Basisrelief:** `baseHeight(x, y)` ist rein analytisch und kennt keine Flüsse.
2. **Grobes Netz:** Auf einem 16-Kachel-Raster wird D8 auf `baseHeight` gerechnet.
   Das ergibt Quellen, Läufe, Vereinigungen und Senken. Das Netz ist endlich pro
   Region und wird nur für geladene Regionen gehalten.
3. **Lokale Kerbe:** Jeder Kanal wird als Spline mit hashbestimmtem Mittelpunkt-
   Versatz in die Chunk-Samples geschnitten. Die Kerbe ist eine reine Funktion aus
   `baseHeight`, Kanalpfad und lokaler Koordinate. Sie wird mit `min()` angewendet.

Warum das stabil ist:

- Die Reihenfolge der Chunks ändert den Kanalpfad nicht, weil der Pfad aus
  `baseHeight` folgt und nicht aus bereits gekerbten Chunks.
- Zwei Nachbarchunks schneiden dieselbe Kante mit denselben Werten.
- Seen entstehen an lokalen Senken des groben Netzes mit begrenzter Fülltiefe. Die
  Uferlinie folgt der geschnittenen Höhe, nicht einem Stempel.
- Die bestehenden 26 Wasserklassen, Ufer, Auen und Wasserwerke lesen weiterhin
  `hydroAt(tx, ty)`. Nur die Quelle des Rasters ändert sich.

`state.hydrology` darf **kein vollflächiges Raster** bleiben. `js/systems/water.js`
flutet `hydrology.width * hydrology.height` für Hochwasser und Deiche;
`js/presentation/water-panel.js` liest das Raster direkt. Deshalb gilt:

- `hydroAt(tx, ty)` ist die Abfrage für Spiel und Panel.
- Hochwasser rechnet in einem begrenzten lokalen Fenster von maximal 4 Chunks.
- Das Panel liest nur die sichtbare Region und zeigt einen Rand-Hinweis, wenn das
  lokale Fenster endet.
- Der Wasser-Ledger bleibt Eigentümer der Werke; das Raster bleibt abgeleitet.

### 2.7 Vegetation, Ressourcen und Geologie

Diese Systeme sind schon fast koordinatenfest. Der Umbau ist klein:

- `resourceAt(tx, ty)` liefert Baselinewerte aus `hash32(seed, salt, tx, ty)` plus
  regionaler Dichte. Ledger-Overrides werden danach angewendet.
- Die `W × H`-Arrays in `js/systems/resource-geography.js` entfallen im unendlichen Modus.
  Für alte Saves bleibt der Array-Pfad als Legacy-Adapter bestehen.
- `forestStandAt()` bleibt die Wahrheit für Art, Alter und Struktur. Der Holzvorrat
  kommt aus Ledger plus Baseline.
- Geologie und Boden bleiben deterministisch pro Kachel; Werke und Abbaustellen
  bleiben Ledger.
- Die Biomkarte wird nicht mehr als globales `biomeIndexMap` gebaut. Jeder Chunk
  hält seine 32 × 32-IDs; das bestehende Rendering liest sie aus dem Chunk.
- Seltenbiome und Frontier-Atlas werden pro Region (256 Kacheln) erzeugt, nicht pro
  Welt. Die vorhandenen Generatoren werden mit Regionskoordinaten aufgerufen.

### 2.8 Exploration, Nebel und Minimap

- `state.explored` wird durch `exploredAt(tx, ty)` und `revealArea()` auf
  Chunk-Bitmasken ersetzt. Die API bleibt gleich, damit Renderer und Panels wenig
  Änderung brauchen.
- Erkundung ist dauerhaft und wird pro Chunk als RLE gespeichert.
- Der Startradius bleibt 13 % der **Startregion**, nicht der Welt.
- Nebel und Minimap zeichnen nur geladene Chunks.
- Die Weltkarte zeigt weiterhin die politische Region; zusätzlich bekommt sie einen
  „Frontier"-Ring mit den nächsten unerforschten Regionen.

### 2.9 Navigation und Simulation

Die Pfadfindung ist heute bereits mehrstufig, aber weltgroß:

1. `findPathDirect()` sucht mit einem Knoten-Cap von 1.800.
2. `findHierarchicalPath()` versucht danach 16-, 8- und 4-Kachel-Gitter, aber nur
   wenn die direkte Suche am Cap endet und das Ziel mindestens 64 Kacheln entfernt
   ist; die Route wird pro Einheit gecacht.
3. `getReachableTiles()` ist der Fallback und flutet das ganze Gehfeld.

Ziel ist **die Erweiterung dieses Pfades**, kein zweiter Pfadfinder:

- **Nav-Chunk:** 32 × 32 Kacheln, begehbare Zellen, Kosten; der vorhandene
  Kachel-A*-Code wird auf ein lokales Fenster begrenzt.
- **Portale:** Übergänge an den Chunkrändern, deterministisch aus den Zellen.
- **Hierarchie:** Die vorhandenen 16/8/4-Kachel-Gitter bleiben für die lokale
  Verfeinerung; eine 32-Kachel-Chunkebene kommt darüber. Die Route führt zuerst
  über Portale, dann lokal. Sichtbare Einheiten bewegen sich weiter lokal.
- **Cap:** Pfadsuche max. 4 Chunks Radius für normale Bewohner, 9 für Armeen.
  Außerhalb: Ziel wird verworfen oder auf den nächsten erreichbaren Randpunkt
  gesetzt; kein Hänger.
- **Goblin-Tide:** A* nur auf dem lokalen Nav-Fenster, nicht auf dem Pixelraster.
- **Handel und Karawanen:** bereits schematisch, bleiben es.

### 2.10 Politik und Regionen

`js/world/world-regions.js` bleibt der Besitzer der zehn Provinzen. Neu ist die Zuordnung:

- Jede Provinz bekommt eine **Weltregion** `(rx, ry)` und einen Anker darin.
- Die Startregion enthält die heutigen zehn Provinzen und fünf Kronen.
- Frontier-Regionen erhalten bei Bedarf eine kleine, deterministische Provinzliste
  aus demselben Katalog (Name, Ressource, Ertrag). Der `worldMap`-Cap bleibt
  bestehen; neue Regionen werden erst beim Betreten aktiv.
- `js/systems/world-map.js` bleibt eine jährliche, begrenzte Aufgabe. Es iteriert nie über die
  ganze Welt, sondern über die aktiven Regionen.

### 2.11 Alte Spielstände

Das ist der heikelste Teil. Ein altes Save darf **innen exakt gleich** bleiben.

Verfahren:

1. Schema 17 speichert `world.mode = "legacy"`, `seed`, `legacyBounds {w,h}`,
   `terrainVersion 4` und die bisherigen Daten unverändert.
2. Beim Laden wird die alte Insel wie heute über `generateWorldData(seed, options, 4)`
   gebaut. Innerhalb der Insel liest der Sampler die alten Arrays.
3. Außerhalb der Insel liefert der unendliche Kern Version 5.
4. In einem **32 Kacheln breiten Ring** an der Inselgrenze wird die neue Höhe zur
   alten Randhöhe geblendet. Der Übergang ist weich; die alte Innenwelt bleibt
   pixelgleich.
5. Erkundung, Straßen und Gebäude außerhalb der Insel sind normale Ledger-Einträge.
6. Ist die Insel vollständig erkundet, kann der Spieler weiterziehen; es gibt keine
   Meldung „Weltende“, nur offene Frontier.

Neue Reiche starten direkt mit `world.mode = "endless"`.

### 2.12 Fehler- und Notfallpfade

- Chunk-Erzeugung wirft: Chunk bleibt `absent`, das Spiel zeichnet die Grundfarbe
  und schreibt **einen** Diagnoseeintrag. Kein Frame-Stopp, kein Endlos-Retry.
- Bake schlägt fehl: vorheriger Bake bleibt sichtbar; Chunk wird nicht evictet.
- Save-Validierung findet unbekannte Chunk-Felder: speichern, aber nicht anwenden;
  Log mit Feldname, kein Absturz.
- Speicherdruck: Near-Tier auf 3 × 3 senken, Far-Tier halbieren, LOD eine Stufe
  gröber, Detail-Layer pausieren. Der Spieler sieht eine kurze Meldung im
  Debug-HUD, keine Blockade.
- Alter Save mit Schema > 17: wie heute ablehnen.

---

## 3. Datenmodelle

### 3.1 Chunk (Laufzeit)

```js
{
  cx, cy, key: "cx,cy",
  version: 5,
  size: 32,
  samplesPerTile: 4,
  heights: Float32Array,      // 128 × 128
  moistures: Float32Array,
  temperatures: Float32Array,
  biomeIds: Uint8Array,       // 32 × 32
  hydro: Uint8Array,          // Wassertyp pro Kachel
  resourceBase: Uint16Array,  // optional, pro Kachel
  bakes: { far: Canvas|null, mid: Canvas|null, near: Canvas|null },
  revision: 0,
  lastUsed: 0,
  pinned: false
}
```

### 3.2 Weltumschlag (Save-Schema 17)

```js
world: {
  version: 1,
  mode: "endless" | "legacy",
  seed: 123456,
  chunkSize: 32,
  terrainVersion: 5,
  start: { x: 880, y: 880 },
  legacyBounds: { w: 176, h: 176 } | null,
  keyGrammar: "^-?\d+:-?\d+$",
  knownRegions: [ { rx, ry, climate, discovered } ],
  exploredChunks: [ { cx, cy, rle: [start, run, ...] } ],
  chunkIndex: [ { cx, cy, domains: ["forest", "geology", "water"] } ],
  limits: { maxChunks: 4096, maxExploredChunks: 8192 }
}
```

Regeln:

- `chunkIndex` ist nur ein Index. Die Daten liegen in den vorhandenen Modulen.
- Jeder Domain-Ledger bekommt eine koordinatenbasierte Form. Bestehende Felder
  bleiben lesbar; die Migration ist additiv.
- Negative Koordinaten sind gültig. Die Schlüsselgrammatik steht im Umschlag, damit
  alte und neue Saves unterscheidbar bleiben.
- Kein Base64, keine Binärdatei. JSON mit Arrays, wie die heutigen Saves.
- Caps werden beim Speichern **und** beim Laden geprüft.
- `knownRegions` ist auf 256 Einträge begrenzt; ältere Regionen werden aus dem
  deterministischen Katalog neu abgeleitet.

### 3.3 Validierungsregeln

- `cx, cy` sind ganze Zahlen im Bereich ±31.250 (entspricht ±1.000.000 Kacheln).
- Ledger-Schlüssel entsprechen `^-?\d+:-?\d+$`; führende Nullen und `-0` sind
  verboten. Alte Saves mit rein positiven Schlüsseln bleiben gültig.
- `rle` ist eine gerade Liste nichtnegativer Ganzzahlen, Summe exakt 1.024.
- `chunkIndex` darf höchstens 4.096 Einträge haben.
- `exploredChunks` darf höchstens 8.192 Einträge haben.
- Jede Koordinate in Ledgern wird gegen den Spielbereich geprüft.
- Unbekannte Domains werden ignoriert, nicht gelöscht.
- Ein Save mit `mode: "endless"` und fehlendem `seed` wird abgelehnt.

---

## 4. Visuelle Überarbeitung — „Tabletop Atlas“

### 4.1 Referenz und Abgrenzung

Die Referenz ist der Look gedruckter Tabletop-Schlachtpläne, wie ihn
**2minutetabletop** und ähnliche Karten produzieren: Draufsicht, handgemalt,
dichte Materialien, klare Küstenlinien, weiche Aquarellübergänge, ein gezeichnetes
Raster und ein Kartenrahmen, der wie ein physisches Blatt wirkt.

Abgrenzung:

- Keine Dateien, Kacheln oder Layouts der Referenzseite werden kopiert. Der Look
  wird **prozedural** mit dem vorhandenen Renderer erzeugt. Das ist lizenzsicher
  und bleibt deterministisch.
- Kein zweiter Renderer. Die Überarbeitung ersetzt die Farb- und Finish-Schicht
  innerhalb des bestehenden Bake- und Detail-Pfads.

### 4.2 Gestaltungsregeln

1. **Material vor Symbol.** Jede Fläche liest sich als Material: Gras, Erde,
   Fels, Wasser, Schnee, Asche. Keine flachen Farbverläufe.
2. **Tinte trägt die Form.** Küsten, Klippen, Flussufer und Gebäudekanten bekommen
   eine unregelmäßige dunkle Kontur, die wie Federzeichnung bricht.
3. **Licht von Nordwest.** Ein key light, weiche Schatten nach Südost. Keine
   widersprüchlichen Lichtquellen.
4. **Ruhige Fernsicht, dichte Nähe.** Bei kleinem Zoom zählen Silhouette und
   Wasserverlauf; bei großem Zoom zählen Blattwerk, Furchen, Kiesel und Hachuren.
5. **Papier bleibt sichtbar.** Ein sehr feines Korn und eine leichte Vignette geben
   dem Bild eine physische Oberfläche.
6. **Lesbarkeit gewinnt.** UI, Einheiten und Auswahl bleiben über dem Finish klar.
   Kein Effekt darf ein Panel, einen Text oder ein Bedienelement verdecken.

### 4.3 Schichten

| Schicht | Wann | Kosten | Inhalt |
|---|---|---|---|
| 1 Grundwäsche | Bake | einmal pro Chunk | Materialfarbe aus Höhe, Feuchte, Temperatur |
| 2 Pinselwäsche | Bake | einmal | zwei Oktaven Niederfrequenz-Rauschen als Farbversatz |
| 3 Relief | Bake | einmal | Hillshade, Kantenlicht, Ambient-Abschattung |
| 4 Wasser | Bake | einmal | Tiefenbänder, Uferlinie, Schaum, Strömungsrichtung |
| 5 Tinte | Bake, nur NEAR | einmal | Küsten-, Klippen- und Flusskonturen |
| 6 Hachuren | Bake, nur NEAR | einmal | kurze Striche entlang des Gradienten an Steilhängen |
| 7 Papierkorn | Bake | einmal | gekacheltes 256²-Korn, `multiply`, gecacht |
| 8 Objekte | Detail-Layer | sichtbar | Bäume, Boden, Gebäude, Straßen, Felder |
| 9 Kartenrahmen | pro Frame | konstant | Doppellinie, Kompass, Maßstab, Kartusche |
| 10 Raster | pro Frame, optional | sichtbar | 1-Kachel-Raster, 5-Kachel-Betonung |

Die Schichten 1–7 laufen **nur beim Bake**, nie pro Frame. Schicht 9 und 10 sind
zehn bis zwanzig Zeichenoperationen, unabhängig von der Weltgröße.

### 4.4 Materialien je Klima

Ein gemeinsames Finish, aber eigene Motive und Paletten pro Klima:

| Klima | Grundton | Motiv |
|---|---|---|
| temperiert | warmes Oliv, Ocker | Hecken, Obstwiesen, feuchte Senken |
| nördlich | Fichtengrün, Graublau | Nadelhachuren, Schneereste in Nordrinnen |
| Taiga | Tannengrün, Moorbraun | Flechten, Blockfelder, versumpfte Senken |
| Tundra | Graugrün, Rostbraun | Flechten, Frostmuster, flache Wasserlinsen |
| Gebirge | Grau, Schiefer, Elfenbein | Klippenhachuren, Geröllfächer, Schneebänder |
| vulkanisch | Umbra, Aschegrau, Glutrot | Lavazungen, Risse, Rauchschwaden |
| Küste | Türkis, Sand, Weiß | Brandung, Dünen, Salzwiesen |
| Schnee | Blauweiß, Grau | Eiskanten, Windrippen, offene Felsen |
| Savanne | Gold, Rotbraun, Staubgrün | Grasschraffur, Schirmakazien, Termitengänge |
| Sumpf | Moosgrün, Torfbraun | Wasserlinsen, Schilf, nasse Pfade |
| mediterran | Terrakotta, Silbergrün | Terrassen, Olivenhaine, Zypressen |
| arid | Sand, Rotstein | Dünenrippen, Wadis, Oasenringe |
| verzaubert | Indigo, Türkis, Altrosa | unnatürliche Adern, leuchtende Sporen |
| tropisch | Sattgrün, Tiefblau | Blattdächer, Lianen, Dampfschleier |

### 4.5 Finish je LOD

Die LOD-Bänder, Sample-Zahlen und Canvas-Größen stehen in §2.5; es gibt **kein
zweites LOD-System**. Die Finish-Zuordnung ist:

- `FAR`: Grundwäsche, Küstenlinie, Wasserbänder, Waldstippel, Papierkorn.
- `MID`: zusätzlich Relief, Flussrichtung, Ufer, Feldstruktur, erste Hachuren.
- `NEAR`: zusätzlich Tinte, volle Hachuren, Grain, Kiesel, Materialkanten.
- `DETAIL`: die bestehenden Bäume, Boden, Wasserbewegung, Gebäude und Straßen.

Das bestehende Detail-Layer bleibt Eigentümer der Nahsicht. Die Überarbeitung
dupliziert keine Bäume und keinen Boden.

### 4.6 Kartenrahmen

Ein ruhiger Rahmen in Bildschirmkoordinaten, nicht in Weltkoordinaten:

- Doppellinie mit abgerissenen Ecken, wie ein aufgezogenes Blatt.
- Kompassrose unten links, nur bei Zoom < 0.6 sichtbar.
- Maßstab in Kacheln, wechselt mit dem Zoom (10 / 50 / 250 / 1.000).
- Kartusche oben mittig mit Reichsname und Jahr, höchstens 240 px breit.
- Koordinatenanzeige erscheint nur im Debug-HUD, nie im normalen Spiel.
- Bei 600 × 900 muss der Rahmen **null** horizontale Überläufe erzeugen. Die
  Kartusche wird unter 520 px Breite ausgeblendet, der Maßstab bleibt.

### 4.7 Leistungsregeln

- Zusätzliche Bake-Zeit pro Chunk: **≤ 2 ms** auf dem Referenzgerät.
- Zusätzlicher Speicher: eine 256²-Kornkachel (256 KB), sonst nichts.
- Kein `filter`, kein `shadowBlur`, kein Vollbild-`getImageData` pro Frame.
- Kein neues Canvas pro Frame. Bakes werden wiederverwendet.
- Die veröffentlichten Budgets bleiben: **p95 ≤ 55 ms**, **≤ 50 Long Tasks** im
  gemessenen Aktionsfenster, 600 × 900, DPR 2, 4× CPU-Drosselung, Software-Canvas.

### 4.8 Dateien

| Datei | Aufgabe |
|---|---|
| `js/presentation/rendering/tabletop-finish.js` | Schichten 1–7, pro Chunk und LOD |
| `js/presentation/rendering/map-chrome.js` | Rahmen, Kompass, Maßstab, Kartusche, Raster |
| `js/world/tabletop-palette.js` | 14 Klimapaletten und Materialtabellen |
| `js/presentation/rendering/terrain.js` | Bake-Aufruf und LOD-Auswahl |
| `js/presentation/rendering/terrain-atlas.js` | Naht- und Kornvarianten prüfen |
| `css/medieval.css` | Rahmen, Kartusche, Raster-Toggle, responsive Regeln |

### 4.9 Abnahme der visuellen Überarbeitung

- Ein Kontaktblatt mit sechs Biomen bei `NEAR` und `DETAIL`, alle aus echten
  generierten Kacheln.
- Ein Spielerfoto bei 600 × 900, DPR 2, mit HUD, ohne abgeschnittene Bedienung.
- Ein Vorher/Nachher-Vergleich desselben Kachelausschnitts und Seeds.
- Nachweis: p95 und Long Tasks unverändert im Budget; Bake-Zeit im Log.
- Kein Text außerhalb seines Panels, kein horizontaler Überlauf, keine toten
  Controls.

---

## 5. Implementierungssequenz

Jede Phase ist spielbar, testbar und einzeln deploybar. Keine Phase beginnt, bevor
die vorige ihre Abnahmekriterien erfüllt.

### Phase 0 — Bestandsaufnahme (dieser Auftrag)

**Ziel:** Diese Datei ist die verbindliche Grundlage. Keine Laufzeitänderung.
**Dateien:** `game/docs/INFINITE_WORLD_ARCHITECTURE.md`, Index in `docs/README.md`.
**Tests:** keiner nötig; Dokumentenprüfung.
**Risiko:** Plan veraltet. Gegenmaßnahme: Jede Phase aktualisiert die betroffenen
Zeilen dieser Datei.
**Fertig, wenn:** Der Plan im Repository liegt und die Grenzen mit Pfaden und
Symbolen belegt sind.

### Phase 1 — Koordinaten und Sampler

**Ziel:** Ein reiner, unendlicher Geländekern, der alte Welten bytegleich
reproduzieren kann.
**Neue Dateien:** `js/world/coords.js`, `js/world/infinite-terrain.js`,
`js/world/tabletop-palette.js` (nur Daten).
**Änderungen:** `js/world/terrain-model.js` exportiert `sampleHeightV5`, `climateAt`,
`classifyTerrain` bleibt; `initNoise` bleibt für Version 4.
**Messung:** `sampleHeight()` kostet hier 0,493 µs/Punkt, ein 128²-Chunk nur Höhe
8,08 ms. Phase 1 misst den vollen v5-Sampler und legt das Chunk-Budget aus dem
Messwert fest. Erwartung: 18–25 ms pro Near-Chunk, also Worker-Erzeugung.
**Daten:** keine neuen Save-Felder.
**Tests:** `tests/world/coords.test.js`, `tests/world/infinite-terrain.test.js`
(Reihenfolge, Naht, negative Koordinaten, Klima-Blend, Versionstreue).
**Risiko:** Alter Pfad ändert sich. Gegenmaßnahme: Version 4 bleibt unberührt;
Paritätstest über 10.000 zufällige Punkte.
**Fertig, wenn:** Version 5 an 1.000 zufälligen Punkten ohne Weltgröße sampelt,
Reihenfolgeunabhängig ist und Version 4 exakt dieselben Werte wie heute liefert.

### Phase 2 — Chunk-Store und Abfrage-Adapter

**Ziel:** Geländeabfragen laufen über Chunks, ohne das Spiel zu ändern.
**Neue Dateien:** `js/world/chunk-store.js`, `js/world/world-extent.js`.
**Änderungen:** `js/world/world.js` `getHeightAt`, `getMoistureAt`, `getTemperatureAt`,
`getBiomeAt`, `isWaterAt`, `revealArea` delegieren an den Store; Legacy-Arrays
bleiben als Adapter.
**Tests:** `tests/world/chunk-store.test.js` (LRU, Cap, Eviction, Reload-Gleichheit,
Pin, Speicherbudget).
**Consumer:** 25 Dateien lesen `state.heightMap`/`moistureMap`/`temperatureMap`, 15
lesen `state.explored` (Anhang A). Sie bekommen einen Adapter, bevor `js/world/world.js`
umgestellt wird. Ohne diesen Schritt bricht Phase 5 in rund 40 Dateien gleichzeitig.
**Worker:** `js/world/chunk-worker.js` erzeugt und überträgt Arrays. Ohne Worker:
4-ms-Zeitscheibe mit Lade-Schleier, nie ein Frame-Block über dem Budget.
**Risiko:** Zwei Pfade für dieselbe Abfrage. Gegenmaßnahme: Ein Guard-Test verbietet
direkte `state.heightMap`-Zugriffe außerhalb des Adapters, von `js/world/world.js`
und von Tests.
**Fertig, wenn:** Near- und Far-Tier laufen, Eviction/Reload bytegleich ist, die
40 Consumer-Adapter grün sind und alle vorhandenen Geländetests bestehen.

### Phase 3 — Chunk-Bake und Kamera

**Ziel:** Der Spieler kann ohne Rand pansieren; das Bild kommt aus Chunk-Bakes.
**Kamera:** `clampCamera()` klemmt im Endlosmodus nur noch auf ±1.000.000 Kacheln;
`ZOOM_MIN_ENDLESS = 0.10`. Der alte Mindestzoom bleibt für Legacy-Reiche.
**Änderungen:** `js/presentation/rendering/terrain.js` `drawBakedGround`, `getFogCanvas`, `visibleTileBounds`;
`js/presentation/camera.js` `clampCamera`, `centerCamera`, `resize`; `js/presentation/rendering/minimap.js`;
`js/presentation/rendering/renderer.js` Randschleifen; `js/presentation/rendering/biome-identity-render.js`.
**Tests:** `tests/rendering/chunk-bake.test.js` (Naht, LOD, sichtbare Chunks),
`tests/browser/infinite-frontier.mjs` (600 × 900, DPR 2, 4×, Software-Canvas,
2.000 Kacheln Pan, keine Konsolenfehler, p95 im Budget).
**Risiko:** Naht oder Ruckler. Gegenmaßnahme: Apron, LOD-Bänder, Bake-Budget,
Vorher/Nachher-Frame-Log.
**Fertig, wenn:** Pan über 2.000 Kacheln ohne sichtbare Naht, ohne fehlenden Chunk
und ohne Budgetverletzung läuft.

### Phase 4 — Erkundung und Nebel

**Ziel:** Aufdecken, Nebel und Minimap funktionieren jenseits der alten Insel.
**Änderungen:** `js/world/world.js` `revealArea`, `js/presentation/rendering/terrain.js` Nebel, `js/presentation/rendering/minimap.js`,
`js/core/save-runtime.js`, `js/core/save-validation.js`.
**Tests:** `tests/world/exploration-chunks.test.js`,
`tests/browser/infinite-fog.mjs`.
**Risiko:** Save-Größe. Gegenmaßnahme: RLE, Caps, nur erkundete Chunks speichern.
**Fertig, wenn:** 10.000 aufgedeckte Kacheln als RLE unter 40 KB bleiben und ein
Reload exakt dieselbe Sicht zeigt.

### Phase 5 — Ressourcen, Hydrologie und Werke

**Ziel:** Abbau, Wasser, Landwirtschaft und Geologie laufen pro Koordinate.
**Änderungen:** `js/systems/resource-geography.js`, `js/world/water.js`, `js/systems/geology.js`,
`js/systems/tree-vegetation.js`, `js/systems/forest-succession.js`, `js/world/biome-generation.js`,
`js/systems/fields.js`, `js/world/building-forms.js`, `js/world/vegetation-density.js`,
`js/world/transition-biomes.js`, `js/world/volcano-hazards.js`, `js/world/snow-hazards.js`,
`js/world/coast-hazards.js`, `js/presentation/water-panel.js`.
**Reihenfolge:** Erst die 25 Terrain-Consumer aus Anhang A auf den Sampler-Adapter
umstellen, dann die Arrays löschen. Kein Mischbetrieb über einen Release hinaus.
**Tests:** `tests/world/resource-chunks.test.js`, `tests/world/hydro-chunks.test.js`,
`tests/world/geology-chunks.test.js`.
**Risiko:** Flüsse brechen an Chunkgrenzen. Gegenmaßnahme: grobes Netz aus
`baseHeight`, lokale Kerbe, Nahttests an 100 zufälligen Grenzen.
**Fertig, wenn:** Ein Fluss 20 Chunks durchläuft, ohne zu springen; Ressourcen an
jedem Punkt ohne Weltarray abfragbar sind; Ledger-Overrides reloadfest sind.

### Phase 6 — Navigation und Simulation

**Ziel:** Bewohner, Armeen und die Goblin-Tide finden Pfade ohne Welt-Flood.
**Neue Dateien:** `js/simulation/nav-chunks.js`.
**Änderungen:** `js/simulation/villagers.js` (vorhandenes `findHierarchicalPath()`
erweitern, nicht ersetzen), `js/simulation/combat.js`, `js/systems/goblin-tide.js`,
`js/systems/expeditions.js`.
**Tests:** `tests/simulation/nav-chunks.test.js`, `tests/browser/infinite-nav.mjs`.
**Risiko:** Ein Bewohner bleibt stehen. Gegenmaßnahme: Ziel-Cap, Fallback auf
nächstes erreichbares Portal, Diagnosezähler.
**Fertig, wenn:** 200 Bewohner über 9 Chunks verteilt in ≤ 4 ms pro Tick navigieren
und kein Bewohner ohne Pfad hängen bleibt.

### Phase 7 — Persistenz und Migration

**Ziel:** Schema 17, alte Saves als Insel, neue Saves unendlich.
**Änderungen:** `js/core/save-validation.js`, `js/core/save-migrations.js`, `js/core/save-runtime.js`,
`js/world/world-extent.js`.
**Tests:** `tests/core/save-infinite.test.js`, `tests/core/save-legacy-island.test.js`,
`tests/core/save-migration-17.test.js`.
**Risiko:** Alte Saves verlieren Gelände. Gegenmaßnahme: Version 4 bleibt, Insel
wird aus denselben Arrays gebaut, Hash-Vergleich vor/nach Laden.
**Fertig, wenn:** Ein Schema-16-Save bytegleich im Inneren lädt, die Frontier öffnet
und ein Save/Load-Roundtrip mit 200 Chunk-Deltas exakt ist.

### Phase 8 — Tabletop-Atlas

**Ziel:** Die ganze Karte liest sich wie ein handgemalter Tabletop-Plan.
**Dateien:** siehe 4.8.
**Tests:** `tests/browser/tabletop-atlas.mjs`, `tests/rendering/tabletop-finish.test.js`.
**Risiko:** Performance und Lesbarkeit. Gegenmaßnahme: Bake-only, LOD, Budget,
Sichtprüfung bei 600 × 900.
**Fertig, wenn:** Kontaktblatt, Spielerfoto, Vorher/Nachher und Budgetnachweis
vorliegen.

---

## 6. Gesamte Abnahmekriterien

### 6.1 Gemessener Ausgangspunkt

Damit die Ziele nicht aus der Luft kommen, hier der heutige Stand:

| Messung | Wert | Quelle |
|---|---:|---|
| Frame p95, 600 × 900, DPR 2, 4× CPU, Detail `default` | **33,3 ms** | `artifacts/player-session-final/summary.json`, sechs Läufe, 2026-12-09 |
| Long Tasks im selben Fenster | **7–16** | dieselbe Datei |
| Budget | 55 ms / 50 Tasks | `AGENTS.md` |
| `sampleHeight()` | **0,493 µs/Punkt** | Node-Messung in diesem Workspace, 2026-12-10, fünf Läufe, Median |
| 128²-Chunk, nur Höhe | **8,08 ms** | dieselbe Messung |
| Near-Chunk, drei Felder | **ca. 24 ms** vor Hydrologie, Ressourcen und Bake | abgeleitet; Phase 1 misst den vollen Pfad |

Die alten Werte stammen von Commit `db1f09e`; die Architektur ändert daran nichts.
Nach jeder Phase wird derselbe Beweis neu gefahren. Die Zielwerte unten sind
Abnahmegrenzen, keine behaupteten Messungen.

### 6.2 Abnahmeliste

Die unendliche Welt gilt erst als fertig, wenn **alle** Punkte belegt sind:

1. **Kein künstlicher Rand:** Pan von der Startregion über 2.000 Kacheln in vier
   Richtungen ohne Wand, ohne Absturz, ohne fehlenden Chunk.
2. **Nahtfrei:** 100 zufällige Chunkgrenzen mit maximalem Farbunterschied ≤ 2/255.
3. **Deterministisch:** 1.000 zufällige Ladereihenfolgen erzeugen bytegleiche
   Chunks; derselbe Seed und dieselbe Koordinate liefern immer denselben Wert.
4. **Speicherbremse:** Near-Tier ≤ 25, Far-Tier ≤ 120, ≤ 16 MB Gelände-Cache,
   stabile Chunk-Zahl nach fünf Minuten Pan.
5. **Budget:** p95 ≤ 55 ms und ≤ 50 Long Tasks bei 600 × 900, DPR 2, 4× CPU,
   Software-Canvas.
6. **Alte Saves:** Ein Schema-16-Save lädt innen pixelgleich, erkundet und öffnet
   die Frontier; kein Datenverlust.
7. **Speichern:** 200 Chunk-Deltas überleben Save/Load exakt; Save-Größe bleibt
   unter 2 MB für ein typisches Reich.
8. **Simulation:** 200 Bewohner, Handel, Wald, Wasser und Geologie laufen über
   Chunkgrenzen; kein System liest ein `W × H`-Weltarray im unendlichen Modus.
9. **Politik:** Die zehn Provinzen bleiben; Frontier-Regionen entstehen
   deterministisch und nur bei Bedarf.
10. **Visual:** Tabletop-Atlas bei `NEAR` und `DETAIL`, keine abgeschnittene
    Bedienung, kein Text außerhalb seines Panels.
11. **Dokumentation:** `docs/TECHNICAL_FOUNDATION.md`, `docs/WORLD_MAP.md` und
    `docs/TERRAIN_VISUAL_REFERENCE.md` beschreiben den neuen Stand, nicht den alten.

---

## 7. Risiken und Gegenmaßnahmen

| Risiko | Schwere | Gegenmaßnahme |
|---|---|---|
| Flüsse brechen an Chunkgrenzen | hoch | Basisrelief ohne Kerben, grobes D8-Netz, lokale Kerbe, 100-Naht-Test |
| Alte Saves verlieren ihr Aussehen | hoch | Version 4 unverändert, Insel-Adapter, Hash-Vergleich, Blending nur außen |
| Chunk-Erzeugung ruckelt | hoch | Worker, gemessenes Budget, Near/Far-Tier, LOD, Vorlauf, Eviction |
| Speicher wächst unbegrenzt | mittel | Near 25, Far 120, LRU, Speicherdruck-Strategie |
| Koordinaten verlieren Präzision | mittel | ±1.000.000 Kacheln, kamera-relative Mathematik, Test an der Grenze |
| Pfadfindung bleibt O(Welt) | hoch | Nav-Chunks, Portale, Caps, kein Flood-Fill |
| Zwei Wahrheiten für Gelände | hoch | Ein Sampler, ein Store, Guard-Test gegen Direktzugriffe |
| Visual kostet Frames | mittel | Bake-only, LOD, kein Filter pro Frame, Budgetmessung |
| Save-Format wird zu groß | mittel | nur Deltas, RLE, Caps, Validierung |
| Klima wirkt zufällig | mittel | Startklima fix, 2.048-Kachel-Blend, Regionstest |

---

## 8. Offene Entscheidungen

| Frage | Empfehlung | Grund |
|---|---|---|
| Chunk-Größe 32 oder 64? | **32** | 128²-Bake, feine Sichtbarkeit, ca. 9 MB Cache bei 25 Near + 120 Far |
| Alte Saves konvertieren oder Insel lassen? | **Insel mit weichem Rand** | kein Datenverlust, kein Neu-Generieren |
| Klima global oder regional? | **Startklima plus regionaler Blend** | glaubwürdige Reise, kein Bruch am Start |
| Politik pro Region oder pro Kachel? | **pro Region (256)** | zehn Provinzen bleiben lesbar, Kosten bleiben begrenzt |
| Maximale Weltgröße? | **±1.000.000 Kacheln** | Gleitkomma-Sicherheit, praktisch unendlich |
| Tabletop-Raster standardmäßig an? | **dezent an, abschaltbar** | Referenzlook, aber Lesbarkeit bleibt |
| Alte Doku löschen oder nachziehen? | **nachziehen** | `docs/TECHNICAL_FOUNDATION.md` ist bereits veraltet |

---

## 9. Befehle und Beweise

Nach jeder Phase, aus `game/`:

```sh
npm test
npm run spec:audit
npm run verify:evidence
```

Für die Frontier- und Visual-Beweise:

```sh
node tests/browser/infinite-frontier.mjs
node tests/browser/infinite-fog.mjs
node tests/browser/infinite-nav.mjs
node tests/browser/tabletop-atlas.mjs
```

Jeder Beweis muss Commit, Host, Viewport, DPR, CPU-Drosselung, Detailstufe,
Frame-p95, Long Tasks und die echte Phasenfolge aufzeichnen. Ein grüner Workflow
allein ist kein Beweis; `/version.json` auf beiden Hosts muss den Commit tragen.

---

---

## 10. Dokumente, die nachgezogen werden

- `docs/TECHNICAL_FOUNDATION.md`: 160 × 160 und 3 Samples sind veraltet.
- `docs/WORLD_MAP.md`: politische Karte von der Geländekarte trennen.
- `docs/TERRAIN_VISUAL_REFERENCE.md`: neue Tabletop-Referenz aufnehmen.
- `docs/WORLD_KINGDOMS.md`: Provinzanker an Weltregionen binden.
- `docs/SAVE_LOAD_DERIVED_VIEWS.md`: Schema 17 und Chunk-Invalidierung.
- `docs/TERRAIN_PERFORMANCE.md`: Chunk-Budget und Bake-Messung.
- `docs/README.md`: diesen Plan verlinken.

---

## Anhang A — Direkte Consumer der Weltarrays

Diese Liste ist am Basis-Commit gemessen und wird in Phase 2 abgearbeitet. Sie
enthält nur Produktionsdateien, keine Tests.

### A.1 `state.heightMap`, `state.moistureMap`, `state.temperatureMap` (25)

```text
js/systems/biome-resource-state.js
js/systems/geology.js
js/systems/special-biome-state.js
js/systems/forest-gathering.js
js/systems/forest-succession.js
js/systems/goblin-tide.js
js/systems/cross-biome-state.js
js/systems/construction.js
js/systems/expeditions.js
js/systems/resource-geography.js
js/systems/fields.js
js/systems/water.js
js/world/volcano-hazards.js
js/world/transition-biomes.js
js/world/winter-economy.js
js/world/snow-hazards.js
js/world/vegetation-density.js
js/world/entities.js
js/world/coast-hazards.js
js/world/building-forms.js
js/world/world.js
js/presentation/forest-atlas-panel.js
js/presentation/rendering/minimap.js
js/presentation/rendering/terrain.js
js/presentation/rendering/terrain-webgl.js
```

### A.2 `state.explored` (15)

```text
js/systems/biome-resource-state.js
js/systems/special-biome-state.js
js/systems/goblin-tide.js
js/systems/expeditions.js
js/systems/roads.js
js/systems/forest-presentation.js
js/presentation/rendering/special-biome-render.js
js/core/save-runtime.js
js/presentation/rendering/biome-identity-render.js
js/presentation/rendering/optical-atmosphere.js
js/presentation/rendering/goblin-tide-render.js
js/presentation/rendering/minimap.js
js/presentation/rendering/renderer.js
js/world/world.js
js/presentation/rendering/terrain.js
```

Regel: Keine dieser Dateien bekommt einen eigenen Chunk-Zugriff. Sie rufen
`sampleTerrainAt()`, `exploredAt()` oder den jeweiligen Domain-Adapter. Der
Guard-Test aus Phase 2 prüft genau das.

---
