// 1.2.23.2-16 — the fieldwork layer of the fifteen frontier biomes.
//
// Pure data, merged into the one existing frontier ledger. Each family gains
// five linked field notes (find, examine, interpret, conclude, apply), two
// three-step orders and two extra cycles. The notes and orders are deliberate
// player actions, not another automatic counter; the cycles keep using the
// existing bounded yearly settle pass.
const freeze = Object.freeze;
const reward = (value = {}) => freeze({
    gold: 0, food: 0, wood: 0, stone: 0, morale: 0, legitimacy: 0,
    relation: 0, military: 0, magic: 0, corruption: 0, goods: 0,
    prestige: 0, condition: 0, extent: 0, charter: false, ...value,
});
const note = (id, stage, label, detail, requires, grant) => freeze({
    id, stage, label, detail, requires: freeze({ ...requires }), reward: reward(grant),
});
const step = (id, label, detail, requires, cost, grant) => freeze({
    id, label, detail, requires: freeze({ ...requires }), cost: freeze({ gold: 0, wood: 0, stone: 0, ...cost }), reward: reward(grant),
});
const order = (id, label, detail, steps, completion) => freeze({
    id, label, detail, steps: freeze(steps), completion: reward(completion),
});
const cycle = (id, label, rhythm, detail, period, phaseLabels, harvestPhase, regenerationPhase, grant) => freeze({
    id, label, rhythm, detail, period, phaseLabels: freeze(phaseLabels),
    harvestPhase, regenerationPhase, reward: reward(grant), identity: true,
});
const family = value => freeze({
    notes: freeze(value.notes),
    orders: freeze(value.orders),
    cycles: freeze(value.cycles),
    chainReward: reward(value.chainReward),
});

export const BIOME_FRONTIER_FIELDWORK = freeze({
    "savanna-dry-woodland": family({
        notes: [
            note("sav-fn-1", 1, "Rotgras-Brandspur", "Eine alte Brandlinie ist im Rotgras noch lesbar: Asche, offene Samen und die erste grüne Kante markieren den sicheren Feuerkorridor.", { surveyed: true }, { gold: 20, food: 4 }),
            note("sav-fn-2", 2, "Termitenhügel-Querschnitt", "Der Querschnitt zeigt feuchte Kammern, Wurzelreste und die Generationenfolge des Hügels. Der Boden unter dem Gras ist ein eigener Wasserspeicher.", { deep: true }, { gold: 26, wood: 4 }),
            note("sav-fn-3", 3, "Herdenpfad im Gras", "Die Herde folgt nicht dem kürzesten Weg, sondern dem alten Termitenrand. Der Pfad verbindet Brandfenster, Tränke und Marktplatz.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("sav-fn-4", 4, "Feuerbruch-Charta", "Die Feuerbruchlinie ist mit dem Relikt am alten Viehkraal verbunden. Erst die Signatur macht aus der Spur eine gemeinsame Verpflichtung.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("sav-fn-5", 5, "Redpass-Saatgutregister", "Das Register hält jede Grassorte, jeden Brandmonat und jede Herdenrotation fest. Der Redpass wird damit zu einer lesbaren, wiederholbaren Landschaft.", { signature: 4 }, { gold: 58, goods: 2 }),
        ],
        orders: [
            order("sav-fo-1", "Die rote Weide wieder öffnen", "Die alte Weide ist von Dornbusch und falschen Bränden geschnitten. Drei Schritte führen von der Brandlinie über die erste Herde bis zur Ratsurkunde.", [
                step("sav-fo-1-s1", "Brandlinie abgehen", "Die sichere Feuerlinie mit dem alten Kraalwall vergleichen und die offene Grasfläche markieren.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("sav-fo-1-s2", "Erste Herde zurückführen", "Eine kleine Herde an den Termitenrand führen; ihr Weg öffnet die Grassaat und trägt den Samen in die offene Fläche.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, relation: 1 }),
                step("sav-fo-1-s3", "Feuerbruch im Rat verankern", "Die Weide mit der Signatur und der lokalen Vertretung verbinden, damit der nächste Brand nicht wieder zur Strafe wird.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, prestige: 1 }),
            ], { gold: 55, legitimacy: 0.5, condition: 1 }),
            order("sav-fo-2", "Saatgut und Markt zugleich", "Die Savanne kann Getreide, Harz und Feuerkord liefern, wenn die Entnahme den Wurzelstock schont. Der Auftrag verbindet Tiefenprobe, Ernte und Markt.", [
                step("sav-fo-2-s1", "Tiefe Wurzelprobe", "Eine Wurzelprobe aus dem Termitenrand nehmen und die Samenbank unter dem Brandhorizont lesen.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("sav-fo-2-s2", "Ernte ohne Kahlschlag", "Eine Handvoll Ember Pods und Harz nehmen, ohne den Wurzelstock zu öffnen.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("sav-fo-2-s3", "Redpass-Markt beliefern", "Eine charge Firecord oder Saatgut über den alten Karawanenweg liefern und den Preis gegen die nächste Dürre sichern.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("sav-fc-1", "Rotgras-Weidejahr", "KURZRHYTHMUS · 5 JAHRE", "Das Gras kehrt im Kurzrhythmus zurück: Erstgrün, Brandfenster, Herde und Ruhe wechseln in fünf Jahren. Das Brandfenster zahlt Futter, die Ruhephase regeneriert den Termitenrand.", 5, ["Erstgrün", "Brandfenster", "Herde", "Ruhe"], 1, 3, { gold: 18, food: 6, condition: 1 }),
            cycle("sav-fc-2", "Große Herdenwanderung", "ESKALATION · 13 JAHRE", "Die große Wanderung sammelt sich über Jahre, bis Zug, Kalben und Staub das ganze Redpass tragen. Der Höhepunkt zahlt Gold, Nahrung und diplomatische Beziehungen.", 13, ["Sammlung", "Zug", "Kalben", "Staub"], 2, 3, { gold: 65, food: 18, relation: 1, morale: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, goods: 2 },
    }),
    "mangrove": family({
        notes: [
            note("man-fn-1", 1, "Wurzelnetz bei Ebbe", "Bei Ebbe liegt das Wurzelnetz frei: Stützpflanzen, Atemwurzeln und die erste Fischbrut zeigen, wo der Schlick noch lebt.", { surveyed: true }, { gold: 20, food: 4 }),
            note("man-fn-2", 2, "Salzkeil im Brackwasser", "Der Salzkeil wandert mit dem Mond. Eine Messreihe über drei Tiden trennt den lebenden Kanal vom versalzten Nebenarm.", { deep: true }, { gold: 26, wood: 4 }),
            note("man-fn-3", 3, "Krabbenkolonie am Schlick", "Die Krabben graben nicht zufällig: ihre Gänge halten den Schlick offen und tragen die Propagulen in den Windschatten.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("man-fn-4", 4, "Sturmflut-Markierung", "Die alte Flutmarke am Fischwehr-Relikt liegt höher als der neue Deich. Der Unterschied erklärt, warum der Root Weir wandern muss.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("man-fn-5", 5, "Brackwater-Nursery-Charta", "Die Charta verbindet Tide, Propagulenbank, Krabben und den Markt. Jede künftige Ernte wird an der Nursery gemessen.", { signature: 4 }, { gold: 58, wood: 8 }),
        ],
        orders: [
            order("man-fo-1", "Den Creek wieder öffnen", "Ein verlandeter Creek erstickt den inneren Basin. Drei Schritte bringen Tide, Wurzel und Wächter wieder zusammen.", [
                step("man-fo-1-s1", "Creek-Mündung peilen", "Die alte Mündung bei Niedrigwasser peilen und die erste Sohle freilegen.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("man-fo-1-s2", "Propagulen setzen", "Propagulen am freigelegten Ufer setzen und mit einem provisorischen Root Weir halten.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, wood: 4 }),
                step("man-fo-1-s3", "Tide im Rat verankern", "Die Öffnung mit der Signatur und den Nachbarhäfen abstimmen, damit der nächste Sturm nicht erneut schließt.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, relation: 1 }),
            ], { gold: 55, relation: 1, condition: 1 }),
            order("man-fo-2", "Propagulen für den Markt", "Die Nursery kann Überschuss liefern, wenn der Markt die Wurzel nicht ausbeutet. Tiefenprobe, Krabbenernte und Tannin verbinden Ökologie und Handel.", [
                step("man-fo-2-s1", "Salzprofil lesen", "Ein Salzprofil aus dem inneren Basin nehmen und die trinkbare Linie markieren.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("man-fo-2-s2", "Krabben schonend ernten", "Nur die großen Männchen nehmen und die tragenden Weibchen im Schlick lassen.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("man-fo-2-s3", "Tannin und Matten liefern", "Tannin und Root-Weir-Matten an die Küstenhäfen liefern, ohne die junge Nursery zu schneiden.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("man-fc-1", "Gezeiten-Nursery-Rhythmus", "KURZRHYTHMUS · 5 JAHRE", "Fünf Jahre folgen Blüte, Propagule, Siedlung und Springtide. Die Springtide öffnet den Markt, die Siedlung zahlt in Holz und Futter.", 5, ["Blüte", "Propagule", "Siedlung", "Springtide"], 3, 2, { gold: 18, wood: 4, food: 4 }),
            cycle("man-fc-2", "Delta-Jahrhundert", "ESKALATION · 13 JAHRE", "Silt, Wurzeln und Kanäle verschieben das Delta über dreizehn Jahre. Die Kanalverlagerung zahlt Gold, Beziehungen und eine neue Handelsroute.", 13, ["Siltstoß", "Wurzelhub", "Kanalwechsel", "Delta-Ruhe"], 2, 3, { gold: 65, wood: 10, relation: 1, morale: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, wood: 10 },
    }),
    "coral-coast": family({
        notes: [
            note("cor-fn-1", 1, "Korallenskelett am Riffdach", "Am Riffdach liegt ein frisches Skelett neben gesunder Staghorn-Koralle. Die Bruchkante zeigt, wo der letzte Sturm den Rahmen geöffnet hat.", { surveyed: true }, { gold: 20, food: 4 }),
            note("cor-fn-2", 2, "Fischzensus am Riffdach", "Der Zensus zählt Cleaner Wrasse, Papageifische und die ersten Jungfische. Ein Riff ohne Putzer ist kein stabiles Riff.", { deep: true }, { gold: 26, wood: 4 }),
            note("cor-fn-3", 3, "Thermalquelle im Riff", "Eine warme Quelle unter dem Riff erklärt die Sulfur-Flecken. Der Thermal Garden ist kein Schaden, sondern ein zweiter Lebensraum.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("cor-fn-4", 4, "Spawning-Reserve am Wehr", "Die alte Fischwehr-Relikte markieren die Laichbucht. Die Reserve muss außerhalb der Bootsgasse liegen, sonst kehrt der Schwarm nicht zurück.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("cor-fn-5", 5, "Turquoise-Riff-Charta", "Die Charta verbindet Nursery, Zensus, Laichbucht und Perlenmarkt. Jede künftige Ernte wird am Riffdach geprüft.", { signature: 4 }, { gold: 58, goods: 2 }),
        ],
        orders: [
            order("cor-fo-1", "Das Riffdach stabilisieren", "Das gebrochene Riffdach verliert Sand und Laichgrund. Drei Schritte setzen Rahmen, Putzer und Reserve wieder zusammen.", [
                step("cor-fo-1-s1", "Bruchkante kartieren", "Die Bruchkante bei Niedrigwasser kartieren und die stabile Rahmenlinie markieren.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("cor-fo-1-s2", "Reef Frame setzen", "Einen neuen Reef Frame setzen und mit Korallenplugs besiedeln.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, goods: 1 }),
                step("cor-fo-1-s3", "Laichbucht schützen", "Die Laichbucht mit dem Zensus und der lokalen Fischerordnung absichern.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, prestige: 1 }),
            ], { gold: 55, prestige: 1, condition: 1 }),
            order("cor-fo-2", "Perlenzement und Fischmarkt", "Das Riff liefert Lime, Spawn und Glas, aber nur eine schonende Ernte hält den Markt über die Saison. Tiefe, Ernte und Handel werden verbunden.", [
                step("cor-fo-2-s1", "Rifflücke vermessen", "Die Tiefe der alten Riffkammer messen und die sichere Entnahmestelle festlegen.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("cor-fo-2-s2", "Spawn schonend nehmen", "Eine kleine Spawn-Probe nehmen, ohne die Laichwolke zu öffnen.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("cor-fo-2-s3", "Pearl Cement liefern", "Pearl Cement und Reef Glass an die Küstenwerkstatt liefern und den Preis gegen die Sturmzeit sichern.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("cor-fc-1", "Riff-Laichjahr", "KURZRHYTHMUS · 5 JAHRE", "Fünf Jahre folgen Spawn, Larven, Siedlung und Laichfenster. Das Laichfenster zahlt Nahrung und Güter, die Siedlung repariert den Rahmen.", 5, ["Spawn", "Larven", "Siedlung", "Laichfenster"], 3, 2, { gold: 18, food: 4, goods: 1 }),
            cycle("cor-fc-2", "Korallen-Generation", "ESKALATION · 13 JAHRE", "Die Riffgeneration wächst über dreizehn Jahre von der Pionierkoralle zum geschlossenen Dach. Die Schließung zahlt Prestige, Gold und eine neue Laichbucht.", 13, ["Pionier", "Wachstum", "Dach", "Laichbucht"], 2, 3, { gold: 65, goods: 2, prestige: 1, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, goods: 2 },
    }),
    "alpine-grassland": family({
        notes: [
            note("alp-fn-1", 1, "Schneekante am Grat", "Die Schneekante liegt tiefer als im Vorjahr. Ein Pfosten aus dem alten Shieling zeigt, wie schnell die Weidezeit schrumpft.", { surveyed: true }, { gold: 20, food: 4 }),
            note("alp-fn-2", 2, "Weidegrenze im Fels", "Die Weidegrenze folgt nicht der Höhe, sondern dem Wasserfilm auf dem Fels. Eine Tiefenprobe trennt sicheren Grund von der Rutschfläche.", { deep: true }, { gold: 26, wood: 4 }),
            note("alp-fn-3", 3, "Lawinenzunge", "Die Lawinenzunge trägt feinen Stein und Samen aus dem Hochland. Wo sie liegen bleibt, wächst in wenigen Jahren eine neue Weide.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("alp-fn-4", 4, "Shieling-Urkunde", "Die alte Shieling-Urkunde nennt Weide, Wasser und Winterweg. Ohne die Signatur bleibt sie ein Papier ohne gemeinsamen Auftrag.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("alp-fn-5", 5, "Hochweide-Charta", "Die Charta verbindet Schneegrenze, Shieling, Herde und Markt. Jede künftige Almzeit wird an der Schneekante gemessen.", { signature: 4 }, { gold: 58, food: 8 }),
        ],
        orders: [
            order("alp-fo-1", "Die Hochweide sichern", "Der Shieling-Pfad ist nach dem letzten Winter unklar. Drei Schritte verbinden Schneemessung, Hay Reserve und Hochweide-Charta.", [
                step("alp-fo-1-s1", "Schneepfosten setzen", "Neue Schneepfosten am Grat setzen und den alten Shieling-Pfad freilegen.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("alp-fo-1-s2", "Hay-Reserve anlegen", "Eine Hay-Reserve für die erste Herde anlegen und trocken unterstellen.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, food: 4 }),
                step("alp-fo-1-s3", "Hochweide verankern", "Die Weide mit der Signatur und den Alpgenossen als gemeinsame Charta verankern.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, relation: 1 }),
            ], { gold: 55, legitimacy: 0.5, condition: 1 }),
            order("alp-fo-2", "Filz und Bergkäse", "Wolle, Snowbell und Kräuter tragen den Winter. Der Auftrag verbindet Tiefenprobe, Herdenarbeit und den Markt der Talorte.", [
                step("alp-fo-2-s1", "Felswasser messen", "Das Wasser unter der Weide messen und die sichere Tränke markieren.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("alp-fo-2-s2", "Wolle scheren", "Die erste Schur nehmen, ohne die winterfeste Decke der Herde zu öffnen.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("alp-fo-2-s3", "Filz und Cordial liefern", "Alpine Felt und Highland Cordial an die Talorte liefern und den Winterweg offen halten.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("alp-fc-1", "Schneeschmelz-Weidejahr", "KURZRHYTHMUS · 5 JAHRE", "Fünf Jahre folgen Schneeschmelze, erste Weide, Hochsommer und erster Frost. Die Hochweide zahlt Futter und Wolle, der Frost repariert die Grasnarbe.", 5, ["Schneeschmelze", "Erste Weide", "Hochsommer", "Erster Frost"], 1, 3, { gold: 18, food: 6, wood: 3 }),
            cycle("alp-fc-2", "Gletscher-Generation", "ESKALATION · 13 JAHRE", "Der Gletscher zieht sich über dreizehn Jahre zurück und gibt neue Felsböden frei. Die Freigabe zahlt Stein, Prestige und eine neue Hochweide.", 13, ["Rückzug", "Felsboden", "Pionierweide", "Neue Alm"], 2, 3, { gold: 65, stone: 10, prestige: 1, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, food: 10 },
    }),
    "subarctic-shrub": family({
        notes: [
            note("sub-fn-1", 1, "Tauwürfel im Torf", "Ein Tauwürfel hat den Torf geöffnet. Die freigelegten Wurzeln riechen nach Methan, und der alte Winterweg ist nicht mehr sicher.", { surveyed: true }, { gold: 20, food: 4 }),
            note("sub-fn-2", 2, "Beerenbank unter dem Moos", "Unter dem Moos liegt eine alte Beerenbank aus Cloudberry und Birch Sap. Die Tiefenprobe zeigt, wie der Permafrost sie konserviert hat.", { deep: true }, { gold: 26, wood: 4 }),
            note("sub-fn-3", 3, "Permafrost-Sprung", "Der Sprung im Permafrost folgt einem alten Bachlauf. Wo das Wasser austritt, entsteht ein neuer Thaw Pond.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("sub-fn-4", 4, "Winterweide-Pakt", "Der alte Pakt am Rentiergruben-Relikt nennt Winterweide, Thaw Pond und wandernde Herde. Die Signatur macht daraus eine lesbare Grenze.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("sub-fn-5", 5, "Dwarf-Birch-Winterregister", "Das Register verbindet Thaw Stakes, Beerenbank und Winterweide. Jede künftige Frostzeit wird daran geprüft.", { signature: 4 }, { gold: 58, wood: 8 }),
        ],
        orders: [
            order("sub-fo-1", "Den Tauwürfel-Pfad sperren", "Der alte Pfad führt über einen frischen Tauwürfel. Drei Schritte sichern die Herde, den Pfad und den Winterfrieden.", [
                step("sub-fo-1-s1", "Tauwürfel vermessen", "Die Kante des Tauwürfels vermessen und den alten Pfad umlegen.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("sub-fo-1-s2", "Thaw Stake setzen", "Einen neuen Thaw Stake setzen und die Winterweide abstecken.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, food: 4 }),
                step("sub-fo-1-s3", "Winterpakt erneuern", "Den Winterpakt mit der Signatur und den Rentierhaltern erneuern.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, relation: 1 }),
            ], { gold: 55, relation: 1, condition: 1 }),
            order("sub-fo-2", "Beeren und Birkenteer", "Cloudberry, Peat und Birch Tar tragen den Winter. Der Auftrag verbindet Tiefenprobe, schonende Ernte und den Handel mit den Nordhäfen.", [
                step("sub-fo-2-s1", "Permafrostkern lesen", "Einen flachen Kern aus dem sicheren Torf lesen und die alte Beerenbank datieren.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("sub-fo-2-s2", "Beeren schonend pflücken", "Cloudberry und Moosbeere pflücken, ohne die Wurzeldecke zu öffnen.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("sub-fo-2-s3", "Birch Tar liefern", "Birch Tar und Permafrost Salve an die Nordhäfen liefern und den Wintervorrat sichern.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("sub-fc-1", "Tauwetter-Beerengang", "KURZRHYTHMUS · 5 JAHRE", "Fünf Jahre folgen Schneeschmelze, Beerengang, Frost und Ruhe. Der Beerengang zahlt Nahrung und Holz, die Ruhe schließt den Thaw Pond.", 5, ["Schneeschmelze", "Beerengang", "Frost", "Ruhe"], 1, 3, { gold: 18, food: 6, wood: 4 }),
            cycle("sub-fc-2", "Permafrost-Generation", "ESKALATION · 13 JAHRE", "Der Permafrost zieht sich über dreizehn Jahre zurück und legt neue Ponds frei. Die Freilegung zahlt Wasser, Nahrung und einen neuen Winterweg.", 13, ["Taubeginn", "Pondbildung", "Neuer Pfad", "Winterweg"], 2, 3, { gold: 65, food: 16, relation: 1, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, wood: 10 },
    }),
    "ice-desert": family({
        notes: [
            note("ice-fn-1", 1, "Blaueis-Transsekt", "Das Blaueis ist klar und alt. Ein Transsekt zeigt, wo der Schelf trägt und wo die erste Spalte unter dem Schnee verborgen liegt.", { surveyed: true }, { gold: 20, food: 4 }),
            note("ice-fn-2", 2, "Krill-Schwarm unter dem Schelf", "Unter dem Schelfrand sammelt sich Krill an der warmen Wasserlinie. Die Tiefenprobe verbindet Schelf, Lead und die erste Fischnahrung.", { deep: true }, { gold: 26, wood: 4 }),
            note("ice-fn-3", 3, "Spaltenmarke im Weiß", "Die alte Spaltenmarke ist unter dem Schnee verschwunden. Ein neuer Cairn muss höher stehen, sonst findet ihn der nächste Whiteout nicht.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("ice-fn-4", 4, "Polar-Refugium am Cairn", "Der alte Survey Cairn markiert den einzigen windgeschützten Punkt. Das Refugium kann nur dort stehen, wo die Marke bleibt.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("ice-fn-5", 5, "White-Shelf-Karte", "Die Karte verbindet Transsekt, Spaltenmarke, Refugium und Krillgrund. Jede künftige Route wird an der Schelfkante geprüft.", { signature: 4 }, { gold: 58, stone: 8 }),
        ],
        orders: [
            order("ice-fo-1", "Die Schelfkante vermessen", "Die Schelfkante bricht jedes Jahr weiter ab. Drei Schritte sichern Route, Refugium und die Karte für die nächste Expedition.", [
                step("ice-fo-1-s1", "Schelfkante peilen", "Die neue Schelfkante peilen und die alte Route markieren.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("ice-fo-1-s2", "Shelf Core ziehen", "Einen Shelf Core ziehen und die Schichten am Rand lesen.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, stone: 4 }),
                step("ice-fo-1-s3", "Polar Refuge öffnen", "Das Polar Refuge am Cairn öffnen und die Karte an die Nordhäfen geben.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, prestige: 1 }),
            ], { gold: 55, prestige: 1, condition: 1 }),
            order("ice-fo-2", "Eislinsen und Polar tauen", "Blue Ice, Krill Meal und Ice Lens sind wertvoll, aber der Schelf verliert jede Saison an Rand. Tiefe, Ernte und Handel werden verbunden.", [
                step("ice-fo-2-s1", "Krillgrund loten", "Den Krillgrund unter dem Lead loten und die sichere Entnahmestelle markieren.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("ice-fo-2-s2", "Krill schonend nehmen", "Eine kleine Krillmenge nehmen und den Schwarm unter dem Schelf lassen.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("ice-fo-2-s3", "Ice Lens liefern", "Ice Lens und Polar Rope an die Nordhäfen liefern und die Route für den Winter sichern.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("ice-fc-1", "Shelf-Kernjahr", "KURZRHYTHMUS · 5 JAHRE", "Fünf Jahre folgen Kälte, Kernbohrung, Schmelze und neuer Frost. Die Kernbohrung zahlt Stein und Prestige, der Frost schließt die Spalten.", 5, ["Kälte", "Kernbohrung", "Schmelze", "Neuer Frost"], 1, 3, { gold: 18, stone: 6, prestige: 1 }),
            cycle("ice-fc-2", "Polare Generation", "ESKALATION · 13 JAHRE", "Der Schelf durchläuft über dreizehn Jahre Wachstum, Kalbung und Rückzug. Die neue Kante zahlt Stein, Gold und eine sichere Route.", 13, ["Wachstum", "Kalbung", "Rückzug", "Neue Kante"], 2, 3, { gold: 65, stone: 12, relation: 1, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, stone: 12 },
    }),
    "underground-lakes": family({
        notes: [
            note("und-fn-1", 1, "Wasserstandsmarke im Sumpf", "Die alte Marke am Lampennischen-Relikt liegt höher als der heutige Sumpf. Der Unterschied zeigt, wie viel Wasser der Berg noch hält.", { surveyed: true }, { gold: 20, food: 4 }),
            note("und-fn-2", 2, "Blindfisch im Siphon", "Der Blindfisch steht im Siphon gegen die Strömung. seine Körperhaltung verrät, ob der Abfluss frei ist oder der Druck steigt.", { deep: true }, { gold: 26, wood: 4 }),
            note("und-fn-3", 3, "Kalzit-Säule im Dom", "Die Kalzit-Säule wächst nur, wo Wasser und Luft im Gleichgewicht sind. Ihre Ringe sind ein lesbarer Jahreskalender.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("und-fn-4", 4, "Tiefen-Refugium am Flutmark", "Das Refugium liegt über der alten Flutmarke, aber unter dem neuen Riss. Nur die Signatur hält den Weg dorthin offen.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("und-fn-5", 5, "Cathedral-Wasserbuch", "Das Wasserbuch verbindet Sumpf, Flow Gate, Refugium und Lampenöl. Jede künftige Kammer wird an der Marke geprüft.", { signature: 4 }, { gold: 58, stone: 10 }),
        ],
        orders: [
            order("und-fo-1", "Den Sumpf ledern", "Der Sumpf steigt und der untere Gang ist nicht mehr passierbar. Drei Schritte sichern Wasserstand, Flow Gate und Refugium.", [
                step("und-fo-1-s1", "Wasserstand ablesen", "Die Marke am Siphon ablesen und den sicheren Gang markieren.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("und-fo-1-s2", "Flow Gate setzen", "Ein Flow Gate setzen und den Sumpf auf den alten Abfluss zurückführen.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, stone: 4 }),
                step("und-fo-1-s3", "Refugium öffnen", "Das Tiefen-Refugium öffnen und die Wasserrechte im Höhlenrat verankern.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, prestige: 1 }),
            ], { gold: 55, legitimacy: 0.5, condition: 1 }),
            order("und-fo-2", "Lampenöl und Sumpfzement", "Fischöl, Guano und Kalzit tragen die Tiefe. Der Auftrag verbindet Tiefenprobe, schonende Ernte und den Markt der Bergstädte.", [
                step("und-fo-2-s1", "Siphon loten", "Den Siphon loten und die sichere Entnahmestelle über der Flutmarke festlegen.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("und-fo-2-s2", "Guano schonend nehmen", "Guano aus dem trockenen Seitengang nehmen, ohne die Fledermauswand zu öffnen.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("und-fo-2-s3", "Lampenöl liefern", "Cave Lamp Oil und Sumpf Cement an die Bergstädte liefern und den Tiefenweg offen halten.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("und-fc-1", "Sumpf-Wasserjahr", "KURZRHYTHMUS · 5 JAHRE", "Fünf Jahre folgen Regen, Anstieg, klarer Siphon und Rückzug. Der klare Siphon zahlt Stein und Nahrung, der Rückzug öffnet die trockene Galerie.", 5, ["Regen", "Anstieg", "Klarer Siphon", "Rückzug"], 2, 3, { gold: 18, stone: 6, food: 4 }),
            cycle("und-fc-2", "Höhlen-Generation", "ESKALATION · 13 JAHRE", "Die Höhle verschiebt über dreizehn Jahre Wasser, Kalzit und Gang. Die neue Kammer zahlt Stein, Prestige und einen sicheren Tiefenweg.", 13, ["Wasserweg", "Kalzitwachstum", "Neue Kammer", "Tiefenweg"], 2, 3, { gold: 65, stone: 12, prestige: 1, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, stone: 14 },
    }),
    "magic-primeval": family({
        notes: [
            note("mag-fn-1", 1, "Oath-Stein im Moos", "Der Oath-Stein ist von Glamour-Moos überwachsen. Seine Runen sind nur bei Kerzenlicht lesbar und nennen drei alte Grenzen.", { surveyed: true }, { gold: 20, food: 4 }),
            note("mag-fn-2", 2, "Veil-Pfad bei Nacht", "Der Veil-Pfad erscheint erst nach Mitternacht. Eine Tiefenprobe mit Silber-Heron-Federn zeigt, welche Abzweigung im Sommer bleibt.", { deep: true }, { gold: 26, wood: 4 }),
            note("mag-fn-3", 3, "Court-Motte im Licht", "Die Court-Motte trägt den Geruch des Sommers durch den Winter. Ihre Flugbahn verbindet Oath-Stein, Veil-Pfad und den schlafenden Hof.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("mag-fn-4", 4, "Sleeping-Accord am Horn", "Das alte Hornmasken-Relikt liegt am Rand des Hofes. Der Accord bleibt nur gültig, wenn die Maske den Namen des Hofes trägt.", { signature: 2, any: [{ form: 1 }, { signature: 3 }] }, { gold: 42, prestige: 1 }),
            note("mag-fn-5", 5, "Thorn-Court-Charta", "Die Charta verbindet Oath-Stein, Veil-Pfad, Hof und Wood. Jede künftige Gabe wird am Namen des Hofes gemessen.", { signature: 4 }, { gold: 58, prestige: 2 }),
        ],
        orders: [
            order("mag-fo-1", "Den Veil-Pfad öffnen", "Der Veil-Pfad ist nach dem letzten Glamour-Flood versetzt. Drei Schritte verbinden Oath-Stein, Pfad und Hofnamen.", [
                step("mag-fo-1-s1", "Oath-Stein lesen", "Die drei Grenzen am Oath-Stein lesen und den sicheren Einstieg markieren.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("mag-fo-1-s2", "Veil-Pfad gehen", "Den Veil-Pfad bei Nacht gehen und den Hofnamen an der Gabelung nennen.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, goods: 1 }),
                step("mag-fo-1-s3", "Accord erneuern", "Den Sleeping-Accord mit dem Hof und der Waldcharta erneuern.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, prestige: 1 }),
            ], { gold: 55, prestige: 1, condition: 1 }),
            order("mag-fo-2", "Court-Wein und Glamour-Tinte", "Oath Acorns, Veil Dew und Court Wine sind Gaben, keine Ware. Der Auftrag verbindet Tiefenprobe, Ernte und den Markt der Sterblichen.", [
                step("mag-fo-2-s1", "Veil-Tiefe lesen", "Die Tiefe des Veils an der alten Wurzel lesen und die sichere Sammelstelle markieren.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("mag-fo-2-s2", "Eicheln als Gabe nehmen", "Oath Acorns als Gabe nehmen und dem Hof eine Gegengabe lassen.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("mag-fo-2-s3", "Court Wine liefern", "Court Wine und Glamour Ink an die Waldhäfen liefern, ohne den Hof zu verpflichten.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("mag-fc-1", "Court-Jahreskreis", "KURZRHYTHMUS · 5 JAHRE", "Fünf Jahre folgen Oath, Veil, Court und Schlaf. Der Court öffnet die Gabe, der Schlaf schließt den Pfad und regeneriert den Wald.", 5, ["Oath", "Veil", "Court", "Schlaf"], 2, 3, { gold: 18, food: 4, magic: 0.2, prestige: 1 }),
            cycle("mag-fc-2", "Glamour-Generation", "ESKALATION · 13 JAHRE", "Der Hof träumt über dreizehn Jahre tief und gibt beim Erwachen einen neuen Pfad frei. Das Erwachen zahlt Prestige, Gold und Wildmagie.", 13, ["Tiefer Schlaf", "Traum", "Erwachen", "Neuer Pfad"], 2, 3, { gold: 65, prestige: 2, magic: 0.8, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 3, condition: 2, magic: 0.5 },
    }),
    "cursed-wasteland": family({
        notes: [
            note("cur-fn-1", 1, "Salzlinie im Grau", "Die Salzlinie ist noch sichtbar, aber an zwei Stellen schwarz. Der weiße Elmbark zeigt, wo der Fluch noch schläft.", { surveyed: true }, { gold: 20, food: 4 }),
            note("cur-fn-2", 2, "Namensstein ohne Namen", "Der Namensstein ist absichtlich leer. Eine Tiefenprobe unter dem Stein findet die alte Liste der Namen, die der Fluch nicht halten konnte.", { deep: true }, { gold: 26, wood: 4 }),
            note("cur-fn-3", 3, "Grabmotte am Hügel", "Die Grabmotte sitzt nur auf unversiegelten Gräbern. Ihre Flügel zeichnen die Linie, die der Grey Watch noch fehlt.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("cur-fn-4", 4, "Grey-Watch-Pakt am Posten", "Der alte Grey-Watch-Posten steht an der Salzlinie. Der Pakt verlangt einen Namen, einen Schlüssel und eine gemeinsame Nachtwache.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("cur-fn-5", 5, "Grey-Line-Wachtbuch", "Das Wachtbuch verbindet Salzlinie, Namensstein, Grabmotte und Posten. Jede künftige Wache wird an der Linie geprüft.", { signature: 4 }, { gold: 58, stone: 8 }),
        ],
        orders: [
            order("cur-fo-1", "Die Salzlinie halten", "Zwei Schwarzstellen haben die Salzlinie unterbrochen. Drei Schritte verbinden Grenze, Namen und Nachtwache.", [
                step("cur-fo-1-s1", "Salzlinie abgehen", "Die Salzlinie abgehen und die zwei Schwarzstellen markieren.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("cur-fo-1-s2", "Namenstein setzen", "Einen neuen Namensstein setzen und die alte Liste darunter sichern.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, stone: 4 }),
                step("cur-fo-1-s3", "Grey Watch stellen", "Die Grey Watch an die Linie stellen und die Salzrechte im Rat verankern.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, military: 1 }),
            ], { gold: 55, military: 1, condition: 1 }),
            order("cur-fo-2", "Ward-Kreide und schwarzes Glas", "Grave Salt, Wound Resin und Black Glass sind knapp, aber der Fluch macht jede Ernte riskant. Tiefe, Ernte und Markt werden verbunden.", [
                step("cur-fo-2-s1", "Grabgrund lesen", "Den Grund unter dem Namensstein lesen und die sichere Salzkammer markieren.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("cur-fo-2-s2", "Salz schonend brechen", "Grave Salt brechen, ohne die versiegelte Schicht zu öffnen.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("cur-fo-2-s3", "Ward Chalk liefern", "Ward Chalk und Black Glass an die Grenzhäuser liefern und die Linie für den Winter sichern.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("cur-fc-1", "Ward-Wachjahr", "KURZRHYTHMUS · 5 JAHRE", "Fünf Jahre folgen Salz, Name, Wache und Ruhe. Die Wache zahlt Stein und Moral, die Ruhe senkt die Korruption an der Linie.", 5, ["Salz", "Name", "Wache", "Ruhe"], 1, 3, { gold: 18, stone: 5, morale: 1, corruption: -0.2 }),
            cycle("cur-fc-2", "Fluch-Generation", "ESKALATION · 13 JAHRE", "Der Fluch zieht sich über dreizehn Jahre zusammen und öffnet am Ende eine neue Grenze. Die Grenze zahlt Gold, Prestige und eine sicherere Ward.", 13, ["Druck", "Riss", "Neue Grenze", "Ward"], 2, 3, { gold: 65, stone: 10, prestige: 1, corruption: -0.5 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, stone: 12 },
    }),
    "fungal-crystal": family({
        notes: [
            note("fun-fn-1", 1, "Leuchtspore im Schacht", "Im alten Luftschacht schweben Lantern Spores gegen den Luftzug. Ihre Richtung zeigt, welcher Vent noch offen ist.", { surveyed: true }, { gold: 20, food: 4 }),
            note("fun-fn-2", 2, "Kristallstaub im Luftzug", "Der Kristallstaub legt sich nur auf der kalten Seite ab. Eine Tiefenprobe trennt den trockenen Garten vom warmen Sporennest.", { deep: true }, { gold: 26, wood: 4 }),
            note("fun-fn-3", 3, "Flutmolch im Sumpf", "Der Flutmolch steht im Wasserfilm auf dem Quarz. Seine Hautfarbe verrät, ob der Vent noch atmet.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("fun-fn-4", 4, "Prism-Vent-Charta am Schacht", "Der alte Sporenmasken-Relikt liegt neben dem Vent. Die Charta verlangt einen offenen Schacht, eine kalte Kammer und einen Wächter.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("fun-fn-5", 5, "Crowncap-Tiefenbuch", "Das Tiefenbuch verbindet Vent, Quarz, Flutmolch und Luftschloss. Jede künftige Ernte wird am Luftzug geprüft.", { signature: 4 }, { gold: 58, stone: 8 }),
        ],
        orders: [
            order("fun-fo-1", "Den Vent frei halten", "Ein warmer Sporenbloom hat den Vent verstopft. Drei Schritte verbinden Luftschacht, Air Lock und Kristallgarten.", [
                step("fun-fo-1-s1", "Luftzug messen", "Den Luftzug am Schacht messen und die verstopfte Kammer markieren.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("fun-fo-1-s2", "Vent Shaft öffnen", "Den Vent Shaft öffnen und die Sporen in den kalten Gang leiten.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, stone: 4 }),
                step("fun-fo-1-s3", "Air Lock setzen", "Ein Air Lock setzen und die Ventrechte im Tiefenrat verankern.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, prestige: 1 }),
            ], { gold: 55, prestige: 1, condition: 1 }),
            order("fun-fo-2", "Kaltlicht und Prisma", "Lantern Spores und Crystal Dust leuchten nur, wenn der Vent sauber bleibt. Tiefe, Ernte und Markt werden verbunden.", [
                step("fun-fo-2-s1", "Kristallkammer loten", "Die Kristallkammer loten und die kalte Entnahmestelle markieren.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("fun-fo-2-s2", "Sporen schonend nehmen", "Lantern Spores ernten, ohne den Vent zu schließen.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("fun-fo-2-s3", "Cold Lantern liefern", "Cold Lantern und Prism Powder an die Bergstädte liefern und den Luftweg offen halten.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("fun-fc-1", "Sporen-Ventjahr", "KURZRHYTHMUS · 5 JAHRE", "Fünf Jahre folgen Sporenfall, Vent, Kristallwachstum und Trockenheit. Der Vent zahlt Nahrung und Stein, die Trockenheit reinigt den Garten.", 5, ["Sporenfall", "Vent", "Kristallwachstum", "Trockenheit"], 1, 3, { gold: 18, food: 5, stone: 4 }),
            cycle("fun-fc-2", "Kristall-Generation", "ESKALATION · 13 JAHRE", "Der Quarz wächst über dreizehn Jahre in die Kammer und öffnet am Ende einen neuen Spiegelgang. Der Gang zahlt Stein, Gold und eine neue Luftroute.", 13, ["Keim", "Wachstum", "Spiegelgang", "Neue Luft"], 2, 3, { gold: 65, stone: 12, goods: 1, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, stone: 12 },
    }),
    "magic-transfigured": family({
        notes: [
            note("tra-fn-1", 1, "Erste-Form-Narbe", "Die Narbe am First-form-Scar ist noch warm. Sie zeigt, welche Pflanze zuerst die neue Form angenommen hat.", { surveyed: true }, { gold: 20, food: 4 }),
            note("tra-fn-2", 2, "Glaslaub im Echo", "Glaslaub klingt bei jedem Schritt anders. Eine Tiefenprobe trennt das echte Echo der Form vom nachhallenden Namen.", { deep: true }, { gold: 26, wood: 4 }),
            note("tra-fn-3", 3, "Zwei Formen an einem Pfad", "Am Prism Shard stehen Winter- und Sommerform gleichzeitig. Der Pfad ist nur lesbar, wenn beide Namen getrennt bleiben.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("tra-fn-4", 4, "Prism-Accord im Glas", "Der Prism Accord verlangt eine aktive Form und einen Namen, den die Site behalten kann. Die Startform ist der erste Beweis.", { signature: 2, form: 1 }, { gold: 42, prestige: 1 }),
            note("tra-fn-5", 5, "Form-Grammatik-Register", "Das Register verbindet Narbe, Echo, zweite Form und Accord. Jede künftige Umschreibung wird an der Grammatik geprüft.", { signature: 4 }, { gold: 58, prestige: 2 }),
        ],
        orders: [
            order("tra-fo-1", "Die Form lesen", "Die Site hat zwei Formen, aber nur eine lesbare Grammatik. Drei Schritte verbinden Narbe, Echo und Accord.", [
                step("tra-fo-1-s1", "Narbe ablesen", "Die First-form-Narbe ablesen und die erste Form benennen.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("tra-fo-1-s2", "Echo prüfen", "Das Echo an der zweiten Form prüfen und den falschen Namen ausschließen.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, goods: 1 }),
                step("tra-fo-1-s3", "Accord schließen", "Den Prism Accord mit der aktiven Form und dem Waldrat schließen.", { signature: 2, form: 1 }, { gold: 14, wood: 6 }, { gold: 30, prestige: 1 }),
            ], { gold: 55, prestige: 1, condition: 1 }),
            order("tra-fo-2", "Spiegellinse und Echokord", "Glass Leaves und Echo Nectar sind nur in der richtigen Form stabil. Der Auftrag verbindet Tiefenprobe, Ernte und Markt.", [
                step("tra-fo-2-s1", "Echo-Tiefe lesen", "Die Tiefe des Echos an der Glaswurzel lesen und die sichere Sammelstelle markieren.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("tra-fo-2-s2", "Glaslaub ernten", "Glaslaub ernten, ohne die aktive Form zu zerbrechen.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("tra-fo-2-s3", "Mirror Lens liefern", "Mirror Lens und Echo Cord an die Prism-Werkstatt liefern und die Form für den Winter sichern.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("tra-fc-1", "Formwechsel-Jahr", "KURZRHYTHMUS · 5 JAHRE", "Fünf Jahre folgen Winterform, Echo, Sommerform und Rückkehr. Der Wechsel zahlt Güter und Wildmagie, die Rückkehr senkt die Korruption.", 5, ["Winterform", "Echo", "Sommerform", "Rückkehr"], 2, 3, { gold: 18, goods: 2, magic: 0.3 }),
            cycle("tra-fc-2", "Echo-Generation", "ESKALATION · 13 JAHRE", "Die Site trägt über dreizehn Jahre beide Formen und gibt am Ende eine dritte Lesart frei. Die Lesart zahlt Prestige, Gold und einen neuen Spiegelpfad.", 13, ["Erste Form", "Zweite Form", "Dritte Lesart", "Spiegelpfad"], 2, 3, { gold: 65, prestige: 2, goods: 2, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 3, condition: 2, goods: 2 },
    }),
    "rare-community": family({
        notes: [
            note("rar-fn-1", 1, "Relikt-Orchidee am Hang", "Die Relict Orchid blüht nur an einer Stelle am Serpentin-Hang. Ihr Pollen verrät, welche Bestäuber noch zwischen den Patches wandern.", { surveyed: true }, { gold: 20, food: 4 }),
            note("rar-fn-2", 2, "Serpentin-Farn im Geröll", "Der Serpentine Fern hält den Mineralboden gegen den Regen. Eine Tiefenprobe zeigt, wie dünn die lebende Kruste über dem Geröll ist.", { deep: true }, { gold: 26, wood: 4 }),
            note("rar-fn-3", 3, "Metapopulations-Zählung", "Die Zählung verbindet Relict Skipper, Orchidee und Farn. Drei kleine Patches sind noch verbunden, zwei sind isoliert.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("rar-fn-4", 4, "Guardian-Pakt am Stein", "Der alte Stein markiert den Pfad zwischen den Patches. Der Pakt verlangt einen Korridor, eine Saatgutbank und einen Wächter.", { signature: 2, relic: 2 }, { gold: 42, prestige: 1 }),
            note("rar-fn-5", 5, "Refugium-Netzwerkbuch", "Das Netzwerkbuch verbindet Orchidee, Farn, Skipper und Korridor. Jede künftige Zählung wird am ganzen Netz gemessen.", { signature: 4 }, { gold: 58, prestige: 2 }),
        ],
        orders: [
            order("rar-fo-1", "Den Korridor öffnen", "Zwei Relikt-Patches sind isoliert. Drei Schritte verbinden Zählung, Korridor und Guardian-Pakt.", [
                step("rar-fo-1-s1", "Patches zählen", "Die Relikt-Patches zählen und die isolierten Stellen markieren.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("rar-fo-1-s2", "Korridor schneiden", "Einen schmalen Korridor durch das Geröll schneiden und mit Serpentin-Farn befestigen.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, food: 4 }),
                step("rar-fo-1-s3", "Guardian-Pakt schließen", "Den Guardian-Pakt mit den lokalen Sammlern und dem Waldrat schließen.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, relation: 1 }),
            ], { gold: 55, relation: 1, condition: 1 }),
            order("rar-fo-2", "Saatgut-Tausch und Markt", "Die seltene Community kann Saatgut liefern, wenn jede Entnahme die Metapopulation stärkt. Tiefe, Tausch und Markt werden verbunden.", [
                step("rar-fo-2-s1", "Mineralboden lesen", "Den Mineralboden unter dem Farn lesen und die sichere Samenstelle markieren.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("rar-fo-2-s2", "Saatgut tauschen", "Saatgut mit dem Nachbarpatch tauschen, ohne den lokalen Genpool zu leeren.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("rar-fo-2-s3", "Refugium-Markt beliefern", "Relict-Saatgut und Orchideenhonig an den Refugium-Markt liefern und den Korridor bezahlen.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("rar-fc-1", "Refugium-Austauschjahr", "KURZRHYTHMUS · 5 JAHRE", "Fünf Jahre folgen Blüte, Bestäuber, Samen und Tausch. Der Tausch zahlt Nahrung und Beziehungen, die Ruhe stabilisiert den Mineralboden.", 5, ["Blüte", "Bestäuber", "Samen", "Tausch"], 2, 3, { gold: 18, food: 5, relation: 1, condition: 1 }),
            cycle("rar-fc-2", "Metapopulations-Generation", "ESKALATION · 13 JAHRE", "Die Metapopulation wächst über dreizehn Jahre von zwei Relikt-Patches zu einem Netz. Das Netz zahlt Prestige, Gold und einen dauerhaften Korridor.", 13, ["Relikt", "Kolonisierung", "Netz", "Korridor"], 2, 3, { gold: 65, prestige: 2, relation: 2, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 3, condition: 2, food: 10 },
    }),
    "historic-landform": family({
        notes: [
            note("his-fn-1", 1, "Pflugfurche unter Gras", "Unter dem neuen Gras liegt eine alte Pflugfurche. Ihre Richtung verrät, wo der Hof seine erste Tenne hatte.", { surveyed: true }, { gold: 20, food: 4 }),
            note("his-fn-2", 2, "Orchard-Wall im Boden", "Die Orchard-Wall ist im Boden als Steinlinie lesbar. Eine Tiefenprobe findet die Wurzelgruben der alten Bäume.", { deep: true }, { gold: 26, wood: 4 }),
            note("his-fn-3", 3, "Charter-Stein am Hof", "Der Charter Stone nennt drei Familien, zwei Wege und eine Mühle. Der Stein ist die älteste lesbare Grenze der Site.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("his-fn-4", 4, "Living-Museum am Fundament", "Das Manor Foundation trägt noch die Spur des ersten Herds. Zwei Heritage-Werke machen daraus ein begehbares Museum.", { signature: 2, any: [{ heritage: 2 }, { signature: 3 }] }, { gold: 42, prestige: 1 }),
            note("his-fn-5", 5, "Old-Ridge-Heritage-Buch", "Das Heritage-Buch verbindet Furche, Wall, Charter und Museum. Jede künftige Rekonstruktion wird an den sechs Werken geprüft.", { signature: 4 }, { gold: 58, prestige: 2 }),
        ],
        orders: [
            order("his-fo-1", "Die alte Furche lesen", "Der Hof ist unter Gras und Schutt begraben. Drei Schritte verbinden Furche, Wall und Charter.", [
                step("his-fo-1-s1", "Furche abgehen", "Die alte Pflugfurche abgehen und den Hofgrund markieren.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("his-fo-1-s2", "Wall freilegen", "Die Orchard-Wall freilegen und die alte Wurzelgrube sichern.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, stone: 4 }),
                step("his-fo-1-s3", "Charter lesen", "Den Charter Stone lesen und die drei Familien im Rat anerkennen.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, prestige: 1 }),
            ], { gold: 55, prestige: 1, condition: 1 }),
            order("his-fo-2", "Apfel und Heritage-Mehl", "Old-field Grain, Orchard Apples und Heritage Flour tragen den Hof. Der Auftrag verbindet Tiefenprobe, Ernte und den Markt der alten Straße.", [
                step("his-fo-2-s1", "Wurzelgrube lesen", "Die Wurzelgruben unter dem Wall lesen und die alte Apfelsorte bestimmen.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("his-fo-2-s2", "Alte Sorte ernten", "Orchard Apples ernten, ohne die letzte alte Wurzel zu beschädigen.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("his-fo-2-s3", "Heritage Flour liefern", "Heritage Flour und Cider Vinegar an die alte Straße liefern und das Museum mitfinanzieren.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("his-fc-1", "Ernte-Erinnerungsjahr", "KURZRHYTHMUS · 5 JAHRE", "Fünf Jahre folgen Blüte, Ernte, Kelter und offene Tenne. Die Ernte zahlt Nahrung und Gold, die offene Tenne macht das Museum sichtbar.", 5, ["Blüte", "Ernte", "Kelter", "Offene Tenne"], 1, 3, { gold: 18, food: 6, prestige: 1 }),
            cycle("his-fc-2", "Heritage-Generation", "ESKALATION · 13 JAHRE", "Der alte Hof wird über dreizehn Jahre von der Furche bis zum lebenden Museum rekonstruiert. Das Museum zahlt Prestige, Gold und eine dauerhafte Charta.", 13, ["Furche", "Wiederaufbau", "Museum", "Charta"], 2, 3, { gold: 65, prestige: 2, legitimacy: 1, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 3, condition: 2, goods: 2 },
    }),
    "climate-shift": family({
        notes: [
            note("cli-fn-1", 1, "Birkensteppe am Waldrand", "Die Birkensteppe schiebt sich in die alte Waldkante. Junge Birken und trockene Gräser zeigen, wie schnell der Standort kippt.", { surveyed: true }, { gold: 20, food: 4 }),
            note("cli-fn-2", 2, "Trockene Eiche im Wind", "Die trockene Eiche hält noch Wasser in der tiefen Wurzel. Eine Tiefenprobe zeigt, wie lange der Wald seine letzte Reserve tragen kann.", { deep: true }, { gold: 26, wood: 4 }),
            note("cli-fn-3", 3, "Wandernde Baumgrenze", "Die Baumgrenze wandert nicht gleichmäßig: sie folgt dem Windschatten und dem alten Bachlauf. Drei Linien sind bereits lesbar.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("cli-fn-4", 4, "Assisted-Migration-Pakt", "Der alte Grenzstein markiert den neuen Standort für die trockenfeste Eiche. Der Pakt verlangt Samen, Schatten und eine gemeinsame Route.", { signature: 2, any: [{ climate: 1 }, { signature: 3 }] }, { gold: 42, prestige: 1 }),
            note("cli-fn-5", 5, "Moving-Treeline-Register", "Das Register verbindet Birkensteppe, trockene Eiche, Baumgrenze und Pakt. Jede künftige Pflanzung wird an der wandernden Linie gemessen.", { signature: 4 }, { gold: 58, prestige: 2 }),
        ],
        orders: [
            order("cli-fo-1", "Die Baumgrenze begleiten", "Die Baumgrenze verschiebt sich schneller als die alte Karte. Drei Schritte verbinden Steppe, Eiche und Assisted Migration.", [
                step("cli-fo-1-s1", "Neue Linie markieren", "Die neue Baumgrenze markieren und die alte Karte daneben legen.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("cli-fo-1-s2", "Schatteninsel pflanzen", "Eine kleine Schatteninsel aus trockenfester Eiche pflanzen und gegen den Wind sichern.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, wood: 4 }),
                step("cli-fo-1-s3", "Migration verankern", "Die Assisted Migration mit der Signatur und den Nachbarwäldern verankern.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, relation: 1 }),
            ], { gold: 55, relation: 1, condition: 1 }),
            order("cli-fo-2", "Feather-Grass-Saatgut", "Die Steppe kann Saatgut und Trockenholz liefern, aber die Linie darf nicht kippen. Tiefe, Ernte und Markt werden verbunden.", [
                step("cli-fo-2-s1", "Wurzelreserve lesen", "Die Wurzelreserve der trockenen Eiche lesen und die sichere Sammelstelle markieren.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("cli-fo-2-s2", "Steppengras ernten", "Feather-Grass-Saatgut ernten, ohne die letzte Schatteninsel zuöffnen.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("cli-fo-2-s3", "Trockenholz liefern", "Trockenholz und Saatgut an die Waldhäfen liefern und die neue Linie mitfinanzieren.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("cli-fc-1", "Trockenjahr", "KURZRHYTHMUS · 5 JAHRE", "Fünf Jahre folgen Frühlingsregen, Trockenstress, Samenflug und erste Erholung. Der Samenflug zahlt Nahrung und Holz, die Erholung senkt die Erosion.", 5, ["Frühlingsregen", "Trockenstress", "Samenflug", "Erholung"], 2, 3, { gold: 18, food: 4, wood: 4, condition: 1 }),
            cycle("cli-fc-2", "Klima-Generation", "ESKALATION · 13 JAHRE", "Die Baumgrenze wandert über dreizehn Jahre merklich nach Norden. Die neue Linie zahlt Holz, Gold und eine belastbare Klima-Charta.", 13, ["Alte Linie", "Wanderung", "Neue Linie", "Klima-Charta"], 2, 3, { gold: 65, wood: 12, prestige: 1, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, wood: 12 },
    }),
    "catastrophe-belt": family({
        notes: [
            note("cat-fn-1", 1, "Pionier-Salzmarschen", "Die erste Saltmarsh Grass steht auf dem alten Sturmstrand. Ihre Wurzeln halten den Schlick, bevor die nächste Flut ihn wieder öffnet.", { surveyed: true }, { gold: 20, food: 4 }),
            note("cat-fn-2", 2, "Asche-Birke nach dem Sturm", "Die Ash Birch treibt aus einem verbrannten Stamm. Eine Tiefenprobe zeigt, wie tief die Ascheschicht den neuen Boden düngt.", { deep: true }, { gold: 26, wood: 4 }),
            note("cat-fn-3", 3, "Offene Lagune im Bruch", "Die offene Lagune folgt der alten Bruchlinie. Bei Springflut verbindet sie sich mit dem Meer und bringt neue Pioniere.", { signature: 2 }, { gold: 34, goods: 1 }),
            note("cat-fn-4", 4, "Succession-Garden am Mound", "Der alte Refuge Mound liegt über der höchsten Flutmarke. Der Garden braucht einen trockenen Kern und eine offene Salzwiese.", { signature: 2, any: [{ succession: true }, { signature: 3 }] }, { gold: 42, prestige: 1 }),
            note("cat-fn-5", 5, "Drowned-Coast-Wiederaufbau", "Der Wiederaufbau verbindet Pioniergras, Asche-Birke, Lagune und Refuge. Jede künftige Katastrophe wird am Garden gemessen.", { signature: 4 }, { gold: 58, goods: 2 }),
        ],
        orders: [
            order("cat-fo-1", "Die Lagune wieder schließen", "Die Lagune hat den alten Weg geöffnet und der Saltmarsh ist noch dünn. Drei Schritte verbinden Pionier, Bruch und Refuge.", [
                step("cat-fo-1-s1", "Bruchlinie abgehen", "Die alte Bruchlinie abgehen und den sicheren Refuge-Punkt markieren.", { surveyed: true }, { gold: 6 }, { food: 4, condition: 1 }),
                step("cat-fo-1-s2", "Saltmarsh pflanzen", "Saltmarsh Grass auf den Pionierstrand pflanzen und mit Stroh gegen die Flut sichern.", { signature: 1 }, { gold: 10, wood: 4 }, { gold: 18, food: 4 }),
                step("cat-fo-1-s3", "Refuge erneuern", "Den Refuge Mound erneuern und die Succession im Küstenrat verankern.", { signature: 2 }, { gold: 14, wood: 6 }, { gold: 30, military: 1 }),
            ], { gold: 55, relation: 1, condition: 1 }),
            order("cat-fo-2", "Pionierziegel und Storm Lash", "Ash Glass, Saltmarsh Hay und Pioneer Brick sind nach jedem Sturm knapp. Tiefe, Ernte und Markt werden verbunden.", [
                step("cat-fo-2-s1", "Ascheschicht lesen", "Die Ascheschicht unter der Birke lesen und die sichere Ziegelgrube markieren.", { deep: true }, { gold: 8 }, { gold: 16, stone: 4 }),
                step("cat-fo-2-s2", "Pioniergras ernten", "Saltmarsh Hay ernten, ohne den neuen Schlick zu öffnen.", { any: [{ harvested: 1 }, { notes: 2 }] }, { gold: 10, stone: 4 }, { gold: 20, food: 4 }),
                step("cat-fo-2-s3", "Pioneer Brick liefern", "Pioneer Brick und Storm Lash an die Küstenhäfen liefern und den nächsten Wiederaufbau vorfinanzieren.", { any: [{ notes: 3 }, { cycleHarvests: 1 }] }, { gold: 12, wood: 4 }, { gold: 34, goods: 1 }),
            ], { gold: 50, relation: 1, goods: 1 }),
        ],
        cycles: [
            cycle("cat-fc-1", "Sturm-Nachfolgejahr", "KURZRHYTHMUS · 5 JAHRE", "Fünf Jahre folgen Sturm, Pionier, Salzwiese und Refuge. Der Pionier zahlt Nahrung und Holz, das Refuge senkt die Erosion.", 5, ["Sturm", "Pionier", "Salzwiese", "Refuge"], 1, 3, { gold: 18, food: 5, wood: 4, condition: 1 }),
            cycle("cat-fc-2", "Katastrophen-Generation", "ESKALATION · 13 JAHRE", "Die Küste durchläuft über dreizehn Jahre Sturm, Bruch, Succession und Wiederaufbau. Der Wiederaufbau zahlt Gold, Prestige und eine neue Refuge-Linie.", 13, ["Sturm", "Bruch", "Succession", "Wiederaufbau"], 2, 3, { gold: 65, prestige: 1, goods: 2, condition: 1 }),
        ],
        chainReward: { gold: 85, prestige: 2, condition: 2, goods: 2 },
    }),
});
