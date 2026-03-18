/**
 * scenarios/cyberpunk/scenario.js
 *
 * Cyberpunk — Post-apocalyptic scenario.
 * Robots, hackers, radiation zones. Metal and energy economy.
 *
 * Dependencies: Loaded by ScenarioLoader.js via DSL injection
 */

scenario("cyberpunk", s => {

  // ── META ──────────────────────────────────────────────────────
  s.name("Cyberpunk");
  s.description("Post-apocalyptic wasteland — robots, hackers, radiation");
  s.version("1.0.0");
  s.author("CodeHex Team");
  s.thumbnail("thumbnail.png");

  // ── GLOBAL RULES ─────────────────────────────────────────────
  s.rules({
    friendlyFire:      false,
    logisticsMode:     true,
    moraleSystem:      false,
    experienceSystem:  true,
    resourceCaps:      true,
    globalResourcePool: false,
    nightCycle:        false,
    weather:           false,
    siegeMode:         true,
  });

  // ── BIOMES ───────────────────────────────────────────────────
  s.biome("wasteland", {
    color:        "#8a7a5a",
    moveCost:     1,
    defenseBonus: 0,
    impassable:   false,
    spawnWeight:  1.0,
  });
  s.biome("ruins", {
    color:         "#5a5a5a",
    moveCost:      2,
    defenseBonus:  20,
    impassable:    false,
    visionPenalty: 1,
  });
  s.biome("toxic_swamp", {
    color:         "#4a6a2a",
    moveCost:      2,
    damagePerTurn: 5,
    impassable:    false,
  });
  s.biome("crater", {
    color:        "#3a3a3a",
    moveCost:     3,
    defenseBonus: 10,
    impassable:   false,
    visionBonus:  1,
  });
  s.biome("acid_lake", {
    color:      "#44aa44",
    impassable: true,
  });
  s.biome("highway", {
    color:        "#6a6a6a",
    moveCost:     1,
    defenseBonus: -10,
    impassable:   false,
  });

  // ── RESOURCES ────────────────────────────────────────────────
  s.resource("metal", {
    color:         "#aabbcc",
    rarity:        "common",
    maxDeposit:    400,
    harvestAmount: 15,
    regenRate:     0,
  });
  s.resource("energy", {
    color:         "#44ddff",
    rarity:        "uncommon",
    maxDeposit:    200,
    harvestAmount: 10,
    regenRate:     2,
    decayRate:     1,
  });
  s.resource("chips", {
    color:         "#ff8844",
    rarity:        "rare",
    maxDeposit:    100,
    harvestAmount: 5,
  });
  s.resource("fuel", {
    color:         "#cc8844",
    rarity:        "common",
    maxDeposit:    300,
    harvestAmount: 20,
    decayRate:     1,
  });

  s.resourceCap("metal",  3000);
  s.resourceCap("energy", 1000);
  s.resourceCap("chips",  500);
  s.resourceCap("fuel",   1500);

  // ── UNITS ────────────────────────────────────────────────────
  s.unit("drone", {
    hp: 50, attack: 15, defense: 5,
    range: 2, speed: 2, visionRange: 4,
    cost: { metal: 30, energy: 10 }, productionTime: 2,
    color: "#44ddff",
    abilities: ["scan"],
    carryCap: 20,
    levels: [
      { level: 1, expRequired: 0,  bonuses: {} },
      { level: 2, expRequired: 80, bonuses: { speed: 1 } },
    ],
    expPerKill: 30,
  });

  s.unit("mech", {
    hp: 200, attack: 50, defense: 25,
    range: 1, speed: 1, visionRange: 3,
    cost: { metal: 100, fuel: 30 }, productionTime: 5,
    color: "#4488ff",
    abilities: ["missile_barrage"],
    upkeep: { fuel: 2 },
    levels: [
      { level: 1, expRequired: 0,   bonuses: {} },
      { level: 2, expRequired: 150, bonuses: { attack: 10, defense: 5 } },
      { level: 3, expRequired: 400, bonuses: { attack: 20, defense: 10 } },
    ],
    expPerKill: 60,
  });

  s.unit("hacker", {
    hp: 30, attack: 10, defense: 2,
    range: 3, speed: 1, visionRange: 5,
    cost: { metal: 20, chips: 15 }, productionTime: 3,
    color: "#ff44ff",
    abilities: ["emp", "hack"],
    upkeep: { energy: 1 },
  });

  s.unit("tank", {
    hp: 300, attack: 80, defense: 40,
    range: 2, speed: 1, visionRange: 2,
    cost: { metal: 150, fuel: 50 }, productionTime: 7,
    color: "#668844",
    abilities: ["artillery_strike"],
    aoeRadius: 1,
    upkeep: { fuel: 3 },
  });

  s.unit("scavenger", {
    hp: 40, attack: 5, defense: 3,
    range: 1, speed: 2, visionRange: 3,
    cost: { metal: 15 }, productionTime: 1,
    color: "#ccaa44",
    carryCap: 50,
  });

  s.unit("mutant", {
    hp: 150, attack: 40, defense: 10,
    range: 1, speed: 1, visionRange: 3,
    neutral: true,
    color: "#44ff44",
    immunities: ["toxic"],
    spawnGroup: 3,
  });

  s.unit("rogue_ai", {
    hp: 400, attack: 100, defense: 20,
    range: 3, speed: 1, visionRange: 5,
    neutral: true,
    color: "#ff0044",
    abilities: ["laser_beam"],
    aoeRadius: 1,
    immunities: ["emp"],
  });

  // ── ABILITIES ────────────────────────────────────────────────
  s.ability("scan", {
    cooldown: 3, range: 5,
    cost: { energy: 5 },
  });

  s.ability("missile_barrage", {
    cooldown: 4, range: 3,
    damage: 60, aoeRadius: 1,
    cost: { fuel: 10 },
  });

  s.ability("emp", {
    cooldown: 5, range: 3,
    damage: 20,
    effect: "stunned", effectDuration: 3,
    cost: { energy: 15 },
    damageType: "emp",
  });

  s.ability("hack", {
    cooldown: 8, range: 4,
    damage: 0,
    effect: "hacked", effectDuration: 5,
    cost: { chips: 10 },
  });

  s.ability("artillery_strike", {
    cooldown: 6, range: 5,
    damage: 100, aoeRadius: 2,
    cost: { fuel: 15 },
    targetType: "building",
  });

  s.ability("laser_beam", {
    cooldown: 2, range: 4,
    damage: 80, aoeRadius: 0,
    cost: {},
    damageType: "energy",
  });

  // ── BUILDINGS ────────────────────────────────────────────────
  s.building("command_center", {
    hp: 800, defense: 15, size: 1,
    cost: { metal: 200 },
    produces: ["drone", "scavenger", "hacker"],
    visionRange: 5,
    aura: "signal_boost",
    auraRadius: 4,
    storage: { metal: 500, energy: 300 },
    maxLevel: 3,
    levels: [
      { level: 1, upgradeCost: {},                                bonuses: {} },
      { level: 2, upgradeCost: { metal: 150 },                   bonuses: { hp: 400, defense: 5 } },
      { level: 3, upgradeCost: { metal: 300, chips: 50 },        bonuses: { hp: 800, produces: ["tank"] } },
    ],
  });

  s.building("factory", {
    hp: 400, defense: 5, size: 1,
    cost: { metal: 120 },
    produces: ["drone", "mech"],
    productionSpeedBonus: 1,
    maxLevel: 2,
    levels: [
      { level: 1, upgradeCost: {},                          bonuses: {} },
      { level: 2, upgradeCost: { metal: 80, chips: 20 },   bonuses: { productionSpeedBonus: 2 } },
    ],
  });

  s.building("turret", {
    hp: 250, defense: 10, size: 1,
    cost: { metal: 60 },
    attack: 30, range: 4,
    autoAttack: true,
    visionRange: 4,
    maxLevel: 3,
    levels: [
      { level: 1, upgradeCost: {},              bonuses: {} },
      { level: 2, upgradeCost: { metal: 40 },   bonuses: { attack: 15, range: 1 } },
      { level: 3, upgradeCost: { metal: 80 },   bonuses: { attack: 25, range: 1 } },
    ],
  });

  s.building("generator", {
    hp: 150, size: 1,
    cost: { metal: 50 },
    passiveHarvest: { energy: 8 },
  });

  s.building("refinery", {
    hp: 200, size: 1,
    cost: { metal: 70 },
    passiveHarvest: { fuel: 5 },
    mustBePlacedOn: "crater",
  });

  s.building("firewall", {
    hp: 400, defense: 25, size: 1,
    cost: { metal: 40, chips: 10 },
    passable: false,
    ownTeamPassable: true,
  });

  s.building("recycler", {
    hp: 120, size: 1,
    cost: { metal: 30 },
    passiveHarvest: { metal: 3 },
    mustBePlacedOn: "ruins",
  });

  s.building("lab", {
    hp: 200, size: 1,
    cost: { metal: 100, chips: 30 },
    produces: ["hacker"],
    aura: "exp_boost",
    auraRadius: 4,
    auraEffect: { expMultiplier: 1.5 },
  });

  // ── AURAS ────────────────────────────────────────────────────
  s.aura("signal_boost", {
    effect: { morale: 10 },
    stackable: false,
  });
  s.aura("exp_boost", {
    effect: { expMultiplier: 1.5 },
    stackable: false,
  });

  // ── STATUS EFFECTS ───────────────────────────────────────────
  s.statusEffect("stunned", {
    duration: 3,
    blocksMove: true,
    blocksAttack: true,
    color: "#44ddff",
  });
  s.statusEffect("hacked", {
    duration: 5,
    blocksAttack: true,
    color: "#ff44ff",
  });
  s.statusEffect("irradiated", {
    duration: 4,
    damagePerTurn: 8,
    damageType: "toxic",
    color: "#44ff44",
  });

  // ── OVERLAYS ─────────────────────────────────────────────────
  s.overlay("radiation", {
    color: "#44ff44", opacity: 0.4,
    damagePerTurn: 10,
    spreadChance: 0.05,
    duration: 20,
  });
  s.overlay("emp_field", {
    color: "#44ddff", opacity: 0.3,
    duration: 5,
  });

  // ── MAP GENERATION ───────────────────────────────────────────
  s.mapgen(g => {
    g.biome("wasteland",   0.35);
    g.biome("ruins",       0.25);
    g.biome("toxic_swamp", 0.10);
    g.biome("crater",      0.15);
    g.biome("acid_lake",   0.08);
    g.biome("highway",     0.07);

    g.scatter("metal",  { biome: "ruins",     density: 0.18 });
    g.scatter("energy", { biome: "wasteland", density: 0.10 });
    g.scatter("chips",  { biome: "ruins",     density: 0.05 });
    g.scatter("fuel",   { biome: "crater",    density: 0.12 });

    g.clusters("ruins",       { minSize: 4, maxSize: 15, count: 10 });
    g.clusters("toxic_swamp", { minSize: 3, maxSize: 8,  count: 6 });
    g.clusters("highway",     { minSize: 8, maxSize: 25, count: 3 });

    g.rivers({ count: 1, minLength: 8, maxLength: 20 });
    g.clearAroundStart(3);

    g.placeNeutralBuilding("bunker", { count: 4, biome: "ruins" });
  });

  // ── RANDOM EVENTS ────────────────────────────────────────────
  s.event("rogue_ai_activation", {
    chance: 0.015, minStep: 25, maxPerGame: 3,
    message: "WARNING: Rogue AI unit activated!",
    effect: e => e.spawnNeutral("rogue_ai", e.randomCell({ biome: "ruins" })),
  });

  s.event("mutant_horde", {
    chance: 0.01, minStep: 30,
    message: "Mutants emerge from the toxic swamps!",
    effect: e => {
      var cells = e.randomCells(2, { biome: "toxic_swamp" });
      cells.forEach(function(cell) { e.spawnNeutralGroup("mutant", 3, cell); });
    },
  });

  s.event("radiation_leak", {
    chance: 0.012, minStep: 15,
    message: "Radiation leak detected!",
    effect: e => {
      var cells = e.randomCells(5, { biome: "wasteland" });
      cells.forEach(function(cell) {
        e.addOverlay(cell, "radiation", { duration: 15 });
      });
    },
  });

  s.event("scrap_discovery", {
    chance: 0.02, minStep: 10,
    message: "Scrap metal cache discovered!",
    effect: e => {
      var cell = e.randomCell({ biome: "ruins" });
      e.addResource(cell, "metal", 300);
    },
  });

  s.event("emp_storm", {
    chance: 0.008, minStep: 40,
    message: "Electromagnetic storm! All units stunned!",
    effect: e => {
      e.allUnits().forEach(function(u) { e.applyStatus(u, "stunned"); });
    },
  });

  s.event("energy_surge", {
    chance: 0.01,
    message: "Energy surge! All players receive bonus energy.",
    effect: e => {
      e.giveAllPlayers("energy", 50);
    },
  });

  // ── START CONDITIONS ─────────────────────────────────────────
  s.startCondition(function(p) {
    p.give("metal",  150);
    p.give("energy",  80);
    p.give("fuel",    60);
    p.spawnUnit("drone",     p.startPos, { scriptName: "default_drone.js" });
    p.spawnUnit("scavenger", p.startPos, { scriptName: "default_scavenger.js" });
    p.spawnUnit("mech",      p.startPos, {});
    p.buildBuilding("command_center", p.startPos);
    p.buildBuilding("generator",      p.nearPos(1));
  });

  // ── RESPAWN ──────────────────────────────────────────────────
  s.respawn({
    allowed:    true,
    delay:      15,
    startFresh: true,
    keepScore:  false,
  });

  // ── OBSERVERS ────────────────────────────────────────────────
  s.observers({
    allowed:  true,
    fogOfWar: false,
    maxCount: 10,
  });

  // ── SPRITES ──────────────────────────────────────────────────
  s.sprites({
    units: {
      drone:     { file: "drone_sheet.png",  frameW: 48, frameH: 48,
        animations: {
          idle:   { row: 0, frames: 4, fps: 6 },
          move:   { row: 1, frames: 4, fps: 10 },
          attack: { row: 2, frames: 3, fps: 8 },
        }},
      mech:      { file: "mech_sheet.png",   frameW: 64, frameH: 64,
        animations: {
          idle:   { row: 0, frames: 2, fps: 2 },
          move:   { row: 1, frames: 6, fps: 6 },
          attack: { row: 2, frames: 4, fps: 8 },
        }},
      rogue_ai:  { file: "rogue_ai_sheet.png", frameW: 96, frameH: 96,
        scale: 1.5,
        animations: {
          idle:   { row: 0, frames: 4, fps: 4 },
          attack: { row: 1, frames: 5, fps: 10 },
        }},
    },
    buildings: {
      command_center: { file: "command_center.png", scale: 1.8,
        damaged: "command_center_damaged.png" },
      turret:         { file: "turret.png", scale: 1.0 },
      generator:      { file: "generator_sheet.png", frameW: 64, frameH: 64,
        animations: { idle: { row: 0, frames: 4, fps: 3 } }},
    },
    biomes: {
      wasteland:  { file: "tile_wasteland.png" },
      ruins:      { file: "tile_ruins.png" },
      toxic_swamp: { file: "tile_toxic.png" },
      crater:     { file: "tile_crater.png" },
      acid_lake:  { file: "tile_acid.png" },
      highway:    { file: "tile_highway.png" },
    },
    resources: {
      metal:  { icon: "icon_metal.png",  sprite: "pile_metal.png"  },
      energy: { icon: "icon_energy.png", sprite: "orb_energy.png"  },
      chips:  { icon: "icon_chips.png",  sprite: "pile_chips.png"  },
      fuel:   { icon: "icon_fuel.png",   sprite: "barrel_fuel.png" },
    },
    effects: {
      missile_barrage: { file: "fx_missile.png",   frameW: 48, frameH: 48, frames: 6, fps: 12, loop: false },
      emp:             { file: "fx_emp.png",        frameW: 64, frameH: 64, frames: 5, fps: 10, loop: false },
      laser_beam:      { file: "fx_laser.png",      frameW: 32, frameH: 32, frames: 4, fps: 15, loop: false },
    },
  });

  // ── AUDIO ────────────────────────────────────────────────────
  s.audio({
    music:  ["theme_cyber_1.ogg", "theme_cyber_2.ogg"],
    sounds: {
      attack:    "laser_hit.ogg",
      build:     "welding.ogg",
      death:     "explosion_small.ogg",
      levelup:   "upgrade_beep.ogg",
      event:     "alarm.ogg",
      produce:   "factory_hum.ogg",
      select:    "beep.ogg",
      emp:       "emp_pulse.ogg",
      explosion: "explosion_big.ogg",
    },
  });

  // ── UI THEME ─────────────────────────────────────────────────
  s.uiTheme({
    font:           "Orbitron",
    primaryColor:   "#00ccff",
    secondaryColor: "#0a0a1a",
    accentColor:    "#ff4400",
    fogColor:       "#0a0a0a",
    fogOpacity:     0.9,
    fogEdge:        "hard",
    minimapBg:      "#050510",
  });
});
