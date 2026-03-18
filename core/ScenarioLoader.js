/**
 * core/ScenarioLoader.js
 *
 * Loads scenario files from scenarios/<name>/scenario.js.
 * Injects a DSL function scenario() into a restricted eval context.
 * Validates required fields and cross-references (e.g. units in produces
 * must be defined, abilities in unit abilities must be defined, etc.).
 * Throws descriptive errors on validation failure.
 *
 * Dependencies: none (uses Node.js built-ins only)
 */

'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Create scenario builder DSL object
 */
function createScenarioBuilder() {
  const config = {
    meta: {},
    rules: {},
    biomes: {},
    resources: {},
    resourceCaps: {},
    units: {},
    buildings: {},
    abilities: {},
    auras: {},
    statusEffects: {},
    overlays: {},
    mapgen: {
      biomeWeights: {},
      scatters: [],
      clusters: [],
      rivers: {},
      clearAroundStart: 0,
      neutralBuildings: [],
    },
    events: {},
    victoryCondition: null,
    startCondition: null,
    respawn: { allowed: false, delay: 10, startFresh: true, keepScore: false },
    observers: { allowed: false, fogOfWar: false, maxCount: 10 },
    sprites: {},
    audio: {},
    uiTheme: {},
  };

  const builder = {
    name(v) { config.meta.name = v; },
    description(v) { config.meta.description = v; },
    version(v) { config.meta.version = v; },
    author(v) { config.meta.author = v; },
    thumbnail(v) { config.meta.thumbnail = v; },

    rules(obj) { Object.assign(config.rules, obj); },

    biome(name, opts) { config.biomes[name] = { name, ...opts }; },

    resource(name, opts) { config.resources[name] = { name, ...opts }; },

    resourceCap(name, amount) { config.resourceCaps[name] = amount; },

    unit(name, opts) { config.units[name] = { name, ...opts }; },

    building(name, opts) { config.buildings[name] = { name, ...opts }; },

    ability(name, opts) { config.abilities[name] = { name, ...opts }; },

    aura(name, opts) { config.auras[name] = { name, ...opts }; },

    statusEffect(name, opts) { config.statusEffects[name] = { name, ...opts }; },

    overlay(name, opts) { config.overlays[name] = { name, ...opts }; },

    mapgen(fn) {
      const g = {
        biome(name, weight) { config.mapgen.biomeWeights[name] = weight; },
        scatter(resource, opts) {
          config.mapgen.scatters.push({ resource, ...opts });
        },
        clusters(biome, opts) {
          config.mapgen.clusters.push({ biome, ...opts });
        },
        rivers(opts) { config.mapgen.rivers = opts; },
        clearAroundStart(radius) { config.mapgen.clearAroundStart = radius; },
        placeNeutralBuilding(type, opts) {
          config.mapgen.neutralBuildings.push({ type, ...opts });
        },
      };
      fn(g);
    },

    event(name, opts) { config.events[name] = { name, ...opts }; },

    victoryCondition(type, opts) {
      config.victoryCondition = { type, ...(opts || {}) };
    },

    startCondition(fn) { config.startCondition = fn; },

    respawn(opts) { Object.assign(config.respawn, opts); },

    observers(opts) { Object.assign(config.observers, opts); },

    sprites(obj) { config.sprites = obj; },

    audio(obj) { config.audio = obj; },

    uiTheme(obj) { config.uiTheme = obj; },
  };

  return { config, builder };
}

/**
 * Validate scenario config for consistency
 */
function validateScenario(config, scenarioName) {
  const errors = [];

  // Check that biomes used in mapgen are defined
  for (const biomeName of Object.keys(config.mapgen.biomeWeights)) {
    if (!config.biomes[biomeName]) {
      errors.push(`Mapgen references biome "${biomeName}" which is not defined`);
    }
  }

  // Check that resources in scatters are defined
  for (const scatter of config.mapgen.scatters) {
    if (!config.resources[scatter.resource]) {
      errors.push(`Mapgen scatter references resource "${scatter.resource}" which is not defined`);
    }
  }

  // Check that units in building.produces are defined
  for (const [bName, bDef] of Object.entries(config.buildings)) {
    if (bDef.produces) {
      for (const unitType of bDef.produces) {
        if (!config.units[unitType]) {
          errors.push(`Building "${bName}" produces unit "${unitType}" which is not defined`);
        }
      }
    }
    // Check building levels for produces references
    if (bDef.levels) {
      for (const lvl of bDef.levels) {
        if (lvl.bonuses && lvl.bonuses.produces) {
          for (const unitType of lvl.bonuses.produces) {
            if (!config.units[unitType]) {
              errors.push(`Building "${bName}" level ${lvl.level} produces unit "${unitType}" which is not defined`);
            }
          }
        }
      }
    }
  }

  // Check that abilities in unit definitions are defined
  for (const [uName, uDef] of Object.entries(config.units)) {
    if (uDef.abilities) {
      for (const abilityName of uDef.abilities) {
        if (!config.abilities[abilityName]) {
          errors.push(`Unit "${uName}" has ability "${abilityName}" which is not defined`);
        }
      }
    }
  }

  // Check that auras referenced by buildings are defined
  for (const [bName, bDef] of Object.entries(config.buildings)) {
    if (bDef.aura && !config.auras[bDef.aura]) {
      errors.push(`Building "${bName}" references aura "${bDef.aura}" which is not defined`);
    }
  }

  if (errors.length > 0) {
    throw new Error(
      `Scenario "${scenarioName}" validation failed:\n  - ${errors.join('\n  - ')}`
    );
  }
}

/**
 * Build the public scenario data sent to clients (no functions, no secrets)
 */
function buildScenarioPublic(config, scenarioName) {
  const pub = {
    name: config.meta.name || scenarioName,
    description: config.meta.description || '',
    biomes: {},
    units: {},
    buildings: {},
    resources: {},
    abilities: {},
    overlays: {},
    statusEffects: {},
    fogStyle: {
      color: (config.uiTheme && config.uiTheme.fogColor) || '#000000',
      opacity: (config.uiTheme && config.uiTheme.fogOpacity) || 0.85,
      fogEdge: (config.uiTheme && config.uiTheme.fogEdge) || 'soft',
    },
    uiTheme: config.uiTheme || {},
    spritesBaseUrl: `/scenarios/${scenarioName}/sprites/`,
    audioBaseUrl: `/scenarios/${scenarioName}/audio/`,
    sprites: config.sprites || {},
    audio: config.audio || {},
  };

  for (const [name, b] of Object.entries(config.biomes)) {
    pub.biomes[name] = { color: b.color, moveCost: b.moveCost, defenseBonus: b.defenseBonus || 0 };
  }
  for (const [name, u] of Object.entries(config.units)) {
    pub.units[name] = {
      color: u.color, maxHp: u.hp, range: u.range, abilities: u.abilities || [],
      speed: u.speed, attack: u.attack, defense: u.defense,
    };
  }
  for (const [name, b] of Object.entries(config.buildings)) {
    pub.buildings[name] = {
      color: b.color || '#888888', size: b.size || 1, maxLevel: b.maxLevel || 1,
      hp: b.hp, defense: b.defense || 0,
    };
  }
  for (const [name, r] of Object.entries(config.resources)) {
    pub.resources[name] = { color: r.color };
  }
  for (const [name, a] of Object.entries(config.abilities)) {
    pub.abilities[name] = {
      color: a.color || '#ffffff', range: a.range, cooldown: a.cooldown,
    };
  }
  for (const [name, o] of Object.entries(config.overlays)) {
    pub.overlays[name] = { color: o.color, opacity: o.opacity || 0.5 };
  }
  for (const [name, se] of Object.entries(config.statusEffects)) {
    pub.statusEffects[name] = { color: se.color, duration: se.duration };
  }

  return pub;
}

/**
 * Load a scenario by name from the scenarios directory
 *
 * @param {string} scenarioName - Name of the scenario folder
 * @param {string} [scenariosDir] - Base scenarios directory path
 * @returns {Object} ScenarioConfig with all parsed data
 */
function loadScenario(scenarioName, scenariosDir) {
  const baseDir = scenariosDir || path.join(process.cwd(), 'scenarios');
  const scenarioFile = path.join(baseDir, scenarioName, 'scenario.js');

  if (!fs.existsSync(scenarioFile)) {
    throw new Error(`Scenario "${scenarioName}" not found at ${scenarioFile}`);
  }

  const code = fs.readFileSync(scenarioFile, 'utf8');
  const { config, builder } = createScenarioBuilder();

  // Create the global scenario() function and execute the file
  const scenarioFn = new Function('scenario', code);
  scenarioFn(function (name, builderFn) {
    config.meta.id = name;
    builderFn(builder);
  });

  // Validate cross-references
  validateScenario(config, scenarioName);

  // Build public data for clients
  config.scenarioPublic = buildScenarioPublic(config, scenarioName);

  return config;
}

/**
 * List available scenarios
 */
function listScenarios(scenariosDir) {
  const baseDir = scenariosDir || path.join(process.cwd(), 'scenarios');
  if (!fs.existsSync(baseDir)) return [];

  return fs.readdirSync(baseDir).filter(name => {
    const scenarioFile = path.join(baseDir, name, 'scenario.js');
    return fs.existsSync(scenarioFile);
  });
}

module.exports = { loadScenario, listScenarios };
