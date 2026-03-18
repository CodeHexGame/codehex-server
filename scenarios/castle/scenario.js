/**
 * scenarios/castle/scenario.js
 *
 * Castle — Medieval fantasy scenario.
 * Knights, mages, dragons. Classic hex strategy with morale and experience.
 *
 * Dependencies: Loaded by ScenarioLoader.js via DSL injection
 */

scenario("castle", s => {

  // ── META ──────────────────────────────────────────────────────
  s.name("Castle");
  s.description("Medieval fantasy — knights, mages, dragons");
  s.version("1.0.0");
  s.author("CodeHex Team");
  s.thumbnail("thumbnail.png");

  // ── GLOBAL RULES ─────────────────────────────────────────────
  s.rules({
    friendlyFire:      false,
    logisticsMode:     false,
    moraleSystem:      true,
    experienceSystem:  true,
    resourceCaps:      true,
    globalResourcePool: false,
    nightCycle:        false,
    weather:           false,
    siegeMode:         true,
  });

  // ── BIOMES ───────────────────────────────────────────────────
  s.biome("plains", {
    color:        "#8db360",
    moveCost:     1,
    defenseBonus: 0,
    harvestBonus: 0,
    impassable:   false,
    spawnWeight:  1.0,
  });
  s.biome("forest", {
    color:         "#2d5a1b",
    moveCost:      2,
    defenseBonus:  15,
    harvestBonus:  0,
    impassable:    false,
    visionPenalty: 1,
  });
  s.biome("mountain", {
    color:        "#7a7a7a",
    moveCost:     3,
    defenseBonus: 25,
    attackBonus:  10,
    impassable:   false,
    visionBonus:  2,
  });
  s.biome("water", {
    color:        "#3a6fa8",
    impassable:   true,
    allowedUnits: ["ship"],
  });
  s.biome("lava", {
    color:         "#ff4400",
    moveCost:      2,
    damagePerTurn: 10,
    impassable:    false,
  });

  // ── RESOURCES ────────────────────────────────────────────────
  s.resource("gold", {
    color:         "#f5c518",
    rarity:        "rare",
    maxDeposit:    200,
    regenRate:     0,
    harvestAmount: 10,
    decayRate:     0,
  });
  s.resource("stone", {
    color: "#aaaaaa", rarity: "common",
    maxDeposit: 500, harvestAmount: 20,
  });
  s.resource("mana", {
    color: "#8844ff", rarity: "rare",
    maxDeposit: 100, harvestAmount: 5, regenRate: 1,
  });
  s.resource("food", {
    color: "#88cc44", rarity: "common",
    maxDeposit: 300, harvestAmount: 15,
    decayRate: 2,
  });

  s.resourceCap("gold",  1000);
  s.resourceCap("stone", 2000);
  s.resourceCap("mana",  500);
  s.resourceCap("food",  1000);

  // ── UNITS ────────────────────────────────────────────────────
  s.unit("knight", {
    hp: 100, attack: 30, defense: 15,
    range: 1, speed: 1, visionRange: 3,
    cost: { gold: 50 }, productionTime: 3,
    color: "#4488ff",
    abilities: ["charge"],
    carryCap: 0,
    upkeep: { gold: 1 },
    neutral: false,
    levels: [
      { level: 1, expRequired: 0,   bonuses: {} },
      { level: 2, expRequired: 100, bonuses: { attack: 5, defense: 3 } },
      { level: 3, expRequired: 300, bonuses: { attack: 10, defense: 5, speed: 1 } },
    ],
    expPerKill: 50,
  });

  s.unit("archer", {
    hp: 60, attack: 20, defense: 5,
    range: 3, speed: 1, visionRange: 4,
    cost: { gold: 30 }, productionTime: 2,
    color: "#44cc44",
    abilities: ["volley"],
  });

  s.unit("mage", {
    hp: 40, attack: 60, defense: 3,
    range: 2, speed: 1, visionRange: 3,
    cost: { gold: 40, mana: 20 }, productionTime: 4,
    color: "#aa44ff",
    abilities: ["fireball", "healAlly"],
    upkeep: { mana: 2 },
  });

  s.unit("catapult", {
    hp: 80, attack: 80, defense: 2,
    range: 5, speed: 1, visionRange: 2,
    cost: { stone: 100, gold: 50 }, productionTime: 6,
    color: "#aa8844",
    abilities: ["bombardment"],
    aoeRadius: 1,
  });

  s.unit("dragon", {
    hp: 500, attack: 150, defense: 30,
    range: 2, speed: 2, visionRange: 6,
    neutral: true,
    color: "#ff4400",
    abilities: ["fireBreath"],
    aoeRadius: 1,
    immunities: ["fire"],
  });

  s.unit("skeleton", {
    hp: 30, attack: 15, defense: 0,
    range: 1, speed: 1, visionRange: 2,
    neutral: true,
    color: "#cccccc",
    spawnGroup: 5,
  });

  // ── ABILITIES ────────────────────────────────────────────────
  s.ability("charge", {
    cooldown: 5, range: 3,
    damageMulti: 2.0,
    effect: "stun", effectDuration: 2,
    cost: {},
  });

  s.ability("fireball", {
    cooldown: 3, range: 3,
    damage: 80, aoeRadius: 1,
    cost: { mana: 20 },
    damageType: "fire",
  });

  s.ability("volley", {
    cooldown: 4, range: 4,
    damage: 15, targetsCount: 3,
    cost: {},
  });

  s.ability("healAlly", {
    cooldown: 3, range: 2,
    healAmount: 40,
    cost: { mana: 15 },
    targetType: "ally",
  });

  s.ability("fireBreath", {
    cooldown: 2, range: 2,
    damage: 100, aoeRadius: 1,
    damageType: "fire",
    cost: {},
  });

  s.ability("bombardment", {
    cooldown: 6, range: 5,
    damage: 120, aoeRadius: 2,
    targetType: "building",
    cost: { stone: 10 },
  });

  // ── BUILDINGS ────────────────────────────────────────────────
  s.building("castle", {
    hp: 1000, defense: 20, size: 1,
    cost: { stone: 200 },
    produces: ["knight", "archer", "mage"],
    visionRange: 5,
    aura: "morale_boost",
    auraRadius: 3,
    storage: { gold: 500, stone: 500 },
    maxLevel: 3,
    levels: [
      { level: 1, upgradeCost: {},                             bonuses: {} },
      { level: 2, upgradeCost: { stone: 100 },                bonuses: { hp: 500, defense: 10 } },
      { level: 3, upgradeCost: { stone: 200, gold: 100 },     bonuses: { hp: 1000, produces: ["catapult"] } },
    ],
  });

  s.building("barracks", {
    hp: 300, defense: 5, size: 1,
    cost: { stone: 80 },
    produces: ["knight", "archer"],
    productionSpeedBonus: 1,
    maxLevel: 2,
    levels: [
      { level: 1, upgradeCost: {},                        bonuses: {} },
      { level: 2, upgradeCost: { stone: 60, gold: 40 },  bonuses: { productionSpeedBonus: 2 } },
    ],
  });

  s.building("tower", {
    hp: 300, defense: 10, size: 1,
    cost: { stone: 50 },
    attack: 25, range: 4,
    autoAttack: true,
    visionRange: 5,
    maxLevel: 3,
    levels: [
      { level: 1, upgradeCost: {},               bonuses: {} },
      { level: 2, upgradeCost: { stone: 40 },    bonuses: { attack: 10, range: 1 } },
      { level: 3, upgradeCost: { stone: 80 },    bonuses: { attack: 20, range: 2 } },
    ],
  });

  s.building("tavern", {
    hp: 200, size: 1,
    cost: { gold: 80 },
    aura: "morale_boost",
    auraRadius: 4,
    auraEffect: { morale: 15 },
  });

  s.building("mine", {
    hp: 150, size: 1,
    cost: { stone: 40 },
    passiveHarvest: { gold: 5 },
    mustBePlacedOn: "mountain",
  });

  s.building("academy", {
    hp: 250, size: 1,
    cost: { gold: 150, mana: 50 },
    produces: ["mage"],
    aura: "exp_boost",
    auraRadius: 5,
    auraEffect: { expMultiplier: 1.5 },
  });

  s.building("wall", {
    hp: 500, defense: 30, size: 1,
    cost: { stone: 30 },
    passable: false,
    ownTeamPassable: true,
  });

  s.building("farm", {
    hp: 100, size: 1,
    cost: { stone: 20 },
    passiveHarvest: { food: 10 },
    mustBePlacedOn: "plains",
  });

  // ── AURAS ────────────────────────────────────────────────────
  s.aura("morale_boost", {
    effect: { morale: 15 },
    stackable: false,
  });
  s.aura("exp_boost", {
    effect: { expMultiplier: 1.5 },
    stackable: false,
  });

  // ── STATUS EFFECTS ───────────────────────────────────────────
  s.statusEffect("stun", {
    duration: 2,
    blocksMove: true,
    blocksAttack: true,
    color: "#ffff00",
  });
  s.statusEffect("burn", {
    duration: 3,
    damagePerTurn: 10,
    damageType: "fire",
    color: "#ff4400",
  });
  s.statusEffect("poison", {
    duration: 5,
    damagePerTurn: 5,
    color: "#44ff44",
  });

  // ── OVERLAYS ─────────────────────────────────────────────────
  s.overlay("fire", {
    color: "#ff4400", opacity: 0.5,
    damagePerTurn: 15,
    spreadChance: 0.1,
    duration: 10,
  });
  s.overlay("holy_ground", {
    color: "#ffff88", opacity: 0.3,
    effect: { healPerTurn: 5, moraleBonus: 20 },
    duration: -1,
  });

  // ── MAP GENERATION ───────────────────────────────────────────
  s.mapgen(g => {
    g.biome("plains",   0.40);
    g.biome("forest",   0.25);
    g.biome("mountain", 0.20);
    g.biome("water",    0.10);
    g.biome("lava",     0.05);

    g.scatter("gold",  { biome: "mountain", density: 0.12 });
    g.scatter("stone", { biome: "plains",   density: 0.20 });
    g.scatter("mana",  { biome: "forest",   density: 0.06 });
    g.scatter("food",  { biome: "plains",   density: 0.15 });

    g.clusters("forest",   { minSize: 5, maxSize: 20, count: 8 });
    g.clusters("mountain", { minSize: 3, maxSize: 10, count: 6 });

    g.rivers({ count: 2, minLength: 10, maxLength: 30 });
    g.clearAroundStart(3);

    g.placeNeutralBuilding("ruins", { count: 5, biome: "plains" });
  });

  // ── RANDOM EVENTS ────────────────────────────────────────────
  s.event("dragon_attack", {
    chance: 0.02, minStep: 20, maxPerGame: 5,
    message: "A dragon appears from the mountains!",
    effect: e => e.spawnNeutral("dragon", e.randomCell({ biome: "mountain" })),
  });

  s.event("undead_uprising", {
    chance: 0.005, minStep: 50,
    message: "The dead rise from their graves!",
    effect: e => {
      var cells = e.randomCells(3, { biome: "plains" });
      cells.forEach(function(cell) { e.spawnNeutralGroup("skeleton", 5, cell); });
    },
  });

  s.event("gold_rush", {
    chance: 0.01, minStep: 10,
    message: "Gold discovered in the mountains!",
    effect: e => {
      var cell = e.randomCell({ biome: "mountain" });
      e.addResource(cell, "gold", 200);
    },
  });

  s.event("plague", {
    chance: 0.008, minStep: 30,
    message: "A plague sweeps across the land!",
    effect: e => {
      e.allUnits().forEach(function(u) { e.applyStatus(u, "poison"); });
    },
  });

  s.event("magical_storm", {
    chance: 0.01, minStep: 40,
    message: "A magical storm rages!",
    effect: e => {
      e.allCells({ biome: "forest" }).forEach(function(cell) {
        e.addOverlay(cell, "fire", { duration: 5 });
      });
    },
  });

  s.event("holy_ground", {
    chance: 0.005,
    message: "Sacred ground is revealed!",
    effect: e => {
      var cell = e.randomCell();
      e.addOverlay(cell, "holy_ground", { duration: -1 });
    },
  });

  s.event("tournament", {
    chance: 0.003, minStep: 60,
    message: "A royal tournament begins! Glory awaits.",
    effect: e => e.startGlobalEvent("tournament", { duration: 20, scoreMultiplier: 2 }),
  });

  // ── START CONDITIONS ─────────────────────────────────────────
  s.startCondition(function(p) {
    p.give("gold",  100);
    p.give("stone",  50);
    p.give("food",   80);
    p.spawnUnit("knight", p.startPos, { scriptName: "default_warrior.js" });
    p.spawnUnit("archer", p.startPos, { scriptName: "default_archer.js"  });
    p.buildBuilding("castle",   p.startPos);
    p.buildBuilding("barracks", p.nearPos(1));
  });

  // ── RESPAWN ──────────────────────────────────────────────────
  s.respawn({
    allowed:    true,
    delay:      10,
    startFresh: true,
    keepScore:  false,
  });

  // ── OBSERVERS ────────────────────────────────────────────────
  s.observers({
    allowed:  false,
    fogOfWar: false,
    maxCount: 10,
  });

  // ── SPRITES ──────────────────────────────────────────────────
  s.sprites({
    units: {
      knight: { file: "knight_sheet.png", frameW: 64, frameH: 64,
        animations: {
          idle:   { row: 0, frames: 4, fps: 4 },
          move:   { row: 1, frames: 6, fps: 8 },
          attack: { row: 2, frames: 5, fps: 10 },
          die:    { row: 3, frames: 6, fps: 6, loop: false },
        }},
      dragon: { file: "dragon_sheet.png", frameW: 128, frameH: 128,
        scale: 2.0,
        animations: {
          idle:   { row: 0, frames: 4, fps: 3 },
          attack: { row: 1, frames: 6, fps: 8 },
          die:    { row: 2, frames: 8, fps: 6, loop: false },
        }},
    },
    buildings: {
      castle: { file: "castle.png", scale: 1.8,
        damaged: "castle_damaged.png",
        ruined:  "castle_ruined.png" },
      tower:  { file: "tower.png", scale: 1.2 },
      farm:   { file: "farm_sheet.png", frameW: 64, frameH: 64,
        animations: { idle: { row: 0, frames: 3, fps: 2 } }},
    },
    biomes: {
      plains:   { file: "tile_plains.png" },
      forest:   { file: "tile_forest.png" },
      mountain: { file: "tile_mountain.png" },
      water:    { file: "tile_water_sheet.png", frameW: 64, frameH: 64,
        animations: { idle: { row: 0, frames: 4, fps: 2 } }},
    },
    resources: {
      gold:  { icon: "icon_gold.png",  sprite: "pile_gold.png"  },
      stone: { icon: "icon_stone.png", sprite: "pile_stone.png" },
      mana:  { icon: "icon_mana.png",  sprite: "orb_mana.png"   },
    },
    effects: {
      fireball:  { file: "fx_fireball.png",  frameW: 32, frameH: 32,
        frames: 6, fps: 12, loop: false },
      explosion: { file: "fx_explosion.png", frameW: 64, frameH: 64,
        frames: 8, fps: 15, loop: false },
      healAlly:  { file: "fx_heal.png",      frameW: 32, frameH: 32,
        frames: 5, fps: 8,  loop: false },
    },
  });

  // ── AUDIO ────────────────────────────────────────────────────
  s.audio({
    music:  ["theme_castle_1.ogg", "theme_castle_2.ogg"],
    sounds: {
      attack:    "sword_hit.ogg",
      build:     "hammer.ogg",
      death:     "death.ogg",
      levelup:   "fanfare.ogg",
      event:     "horn.ogg",
      produce:   "bell.ogg",
      select:    "click.ogg",
      fireball:  "fire_whoosh.ogg",
      explosion: "boom.ogg",
    },
  });

  // ── UI THEME ─────────────────────────────────────────────────
  s.uiTheme({
    font:           "MedievalSharp",
    primaryColor:   "#8b6914",
    secondaryColor: "#2c1810",
    accentColor:    "#d4aa44",
    fogColor:       "#000000",
    fogOpacity:     0.85,
    fogEdge:        "soft",
    minimapBg:      "#1a1208",
  });
});
