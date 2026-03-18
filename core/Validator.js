/**
 * core/Validator.js
 *
 * Validates commands produced by player scripts against the current world state.
 * Filters out invalid commands (dead actors, invisible targets, insufficient
 * resources, out-of-range actions, etc.) and returns only valid ones.
 *
 * Dependencies: core/HexGrid.js
 */

'use strict';

const HexGrid = require('./HexGrid');

/**
 * Validate a list of commands against the world state.
 * Returns only the commands that are legal.
 *
 * @param {Array} commands - All commands from all players
 * @param {Object} worldState - Current world state
 * @returns {Array} Valid commands
 */
function validate(commands, worldState) {
  const valid = [];
  const scenario = worldState.scenario || {};
  const occupiedTargets = new Set(); // Track move destinations to prevent collisions

  for (const cmd of commands) {
    try {
      if (validateCommand(cmd, worldState, scenario, occupiedTargets)) {
        valid.push(cmd);
      }
    } catch (e) {
      // Silently drop invalid commands, log for debugging
      const player = worldState.players.get(cmd.playerId);
      if (player) {
        if (!player.logs) player.logs = [];
        player.logs.push({
          level: 'warn',
          msg: `Invalid command ${cmd.type}: ${e.message}`,
          step: worldState.step,
        });
      }
    }
  }

  return valid;
}

function validateCommand(cmd, worldState, scenario, occupiedTargets) {
  switch (cmd.type) {
    case 'move': return validateMove(cmd, worldState, scenario, occupiedTargets);
    case 'attack': return validateAttack(cmd, worldState, scenario);
    case 'produce': return validateProduce(cmd, worldState, scenario);
    case 'build': return validateBuild(cmd, worldState, scenario);
    case 'harvest': return validateHarvest(cmd, worldState, scenario);
    case 'collect': return validateHarvest(cmd, worldState, scenario); // alias
    case 'ability': return validateAbility(cmd, worldState, scenario);
    case 'flee': return validateFlee(cmd, worldState);
    case 'patrol': return validatePatrol(cmd, worldState);
    case 'follow': return validateFollow(cmd, worldState);
    case 'deliver': return validateDeliver(cmd, worldState);
    case 'set_script': return true; // Always valid
    case 'send_message': return validateMessage(cmd, worldState);
    case 'broadcast_message': return true;
    case 'upgrade': return validateUpgrade(cmd, worldState, scenario);
    case 'repair': return validateRepair(cmd, worldState);
    case 'production_loop': return validateProductionLoop(cmd, worldState, scenario);
    case 'trade_offer': return validateTradeOffer(cmd, worldState);
    case 'trade_accept': return validateTradeAccept(cmd, worldState);
    case 'trade_reject': return validateTradeReject(cmd, worldState);
    case 'diplomacy_propose': return true;
    case 'diplomacy_war': return true;
    case 'diplomacy_accept': return true;
    case 'diplomacy_reject': return true;
    case 'chat': return true;
    default: return false;
  }
}

function getActor(cmd, worldState) {
  const unit = worldState.units.get(cmd.actorId);
  if (unit && unit.playerId === cmd.playerId && unit.hp > 0) return unit;
  const building = worldState.buildings.get(cmd.actorId);
  if (building && building.playerId === cmd.playerId && building.hp > 0) return building;
  return null;
}

function validateMove(cmd, worldState, scenario, occupiedTargets) {
  const unit = worldState.units.get(cmd.actorId);
  if (!unit || unit.playerId !== cmd.playerId || unit.hp <= 0) return false;

  const { q, r } = cmd.target;
  const targetKey = HexGrid.toKey(q, r);
  const cell = worldState.map.get(targetKey);
  if (!cell) return false;

  // Check if biome is impassable
  const biomeDef = scenario.biomes && scenario.biomes[cell.biome];
  if (biomeDef && biomeDef.impassable) {
    // Check allowedUnits
    if (!biomeDef.allowedUnits || !biomeDef.allowedUnits.includes(unit.type)) {
      return false;
    }
  }

  // Check distance (unit can move up to speed cells per step)
  const dist = HexGrid.distance(unit.pos, cmd.target);
  if (dist > (unit.speed || 1)) return false;

  // Check collision — only one unit per cell
  if (occupiedTargets.has(targetKey)) return false;
  if (cell.unitId && cell.unitId !== unit.id) return false;

  // Check for impassable buildings
  if (cell.buildingId) {
    const building = worldState.buildings.get(cell.buildingId);
    if (building) {
      const bDef = scenario.buildings && scenario.buildings[building.type];
      if (bDef && bDef.passable === false) {
        // Check ownTeamPassable
        if (bDef.ownTeamPassable && building.playerId === unit.playerId) {
          // OK
        } else {
          return false;
        }
      }
    }
  }

  // Check status effects blocking movement
  if (unit.statusEffects) {
    for (const effect of unit.statusEffects) {
      const effectDef = scenario.statusEffects && scenario.statusEffects[effect.name];
      if (effectDef && effectDef.blocksMove) return false;
    }
  }

  occupiedTargets.add(targetKey);
  return true;
}

function validateAttack(cmd, worldState, scenario) {
  const unit = worldState.units.get(cmd.actorId);
  if (!unit || unit.playerId !== cmd.playerId || unit.hp <= 0) return false;

  // Check status effects blocking attack
  if (unit.statusEffects) {
    for (const effect of unit.statusEffects) {
      const effectDef = scenario.statusEffects && scenario.statusEffects[effect.name];
      if (effectDef && effectDef.blocksAttack) return false;
    }
  }

  // Find target (can be unit or building)
  const targetUnit = worldState.units.get(cmd.targetId);
  const targetBuilding = worldState.buildings.get(cmd.targetId);
  const targetNeutral = worldState.neutrals.get(cmd.targetId);

  const target = targetUnit || targetBuilding || targetNeutral;
  if (!target || target.hp <= 0) return false;

  // Check friendly fire
  if (target.playerId === cmd.playerId) {
    if (!scenario.rules || !scenario.rules.friendlyFire) return false;
  }

  // Check range
  const dist = HexGrid.distance(unit.pos, target.pos);
  if (dist > (unit.range || 1)) return false;

  return true;
}

function validateProduce(cmd, worldState, scenario) {
  const building = worldState.buildings.get(cmd.actorId);
  if (!building || building.playerId !== cmd.playerId || building.hp <= 0) return false;

  const bDef = scenario.buildings && scenario.buildings[building.type];
  if (!bDef) return false;

  // Check if building can produce this unit type
  let canProduce = (bDef.produces || []).includes(cmd.unitType);

  // Check level bonuses for additional produces
  if (!canProduce && bDef.levels) {
    for (const lvl of bDef.levels) {
      if (lvl.level <= building.level && lvl.bonuses && lvl.bonuses.produces) {
        if (lvl.bonuses.produces.includes(cmd.unitType)) {
          canProduce = true;
          break;
        }
      }
    }
  }

  if (!canProduce) return false;

  // Check unit cost
  const unitDef = scenario.units && scenario.units[cmd.unitType];
  if (!unitDef) return false;

  const player = worldState.players.get(cmd.playerId);
  if (!player) return false;

  if (unitDef.cost) {
    for (const [res, amount] of Object.entries(unitDef.cost)) {
      if ((player.resources[res] || 0) < amount) return false;
    }
  }

  return true;
}

function validateBuild(cmd, worldState, scenario) {
  const unit = worldState.units.get(cmd.actorId);
  if (!unit || unit.playerId !== cmd.playerId || unit.hp <= 0) return false;

  const { q, r } = cmd.target;
  const targetKey = HexGrid.toKey(q, r);
  const cell = worldState.map.get(targetKey);
  if (!cell) return false;

  // Must be adjacent or on the same cell
  const dist = HexGrid.distance(unit.pos, cmd.target);
  if (dist > 1) return false;

  // Cell must not already have a building
  if (cell.buildingId) return false;

  const bDef = scenario.buildings && scenario.buildings[cmd.buildingType];
  if (!bDef) return false;

  // Check mustBePlacedOn
  if (bDef.mustBePlacedOn && cell.biome !== bDef.mustBePlacedOn) return false;

  // Check impassable biome
  const biomeDef = scenario.biomes && scenario.biomes[cell.biome];
  if (biomeDef && biomeDef.impassable) return false;

  // Check cost
  const player = worldState.players.get(cmd.playerId);
  if (!player) return false;

  if (bDef.cost) {
    for (const [res, amount] of Object.entries(bDef.cost)) {
      if ((player.resources[res] || 0) < amount) return false;
    }
  }

  return true;
}

function validateHarvest(cmd, worldState, scenario) {
  const unit = worldState.units.get(cmd.actorId);
  if (!unit || unit.playerId !== cmd.playerId || unit.hp <= 0) return false;

  const { q, r } = cmd.target;
  const targetKey = HexGrid.toKey(q, r);
  const cell = worldState.map.get(targetKey);
  if (!cell || !cell.resource || cell.resource.amount <= 0) return false;

  // Must be adjacent or on the same cell
  const dist = HexGrid.distance(unit.pos, cmd.target);
  if (dist > 1) return false;

  return true;
}

function validateAbility(cmd, worldState, scenario) {
  const unit = worldState.units.get(cmd.actorId);
  if (!unit || unit.playerId !== cmd.playerId || unit.hp <= 0) return false;

  // Check unit has this ability
  if (!unit.abilities || !unit.abilities.includes(cmd.abilityName)) return false;

  const aDef = scenario.abilities && scenario.abilities[cmd.abilityName];
  if (!aDef) return false;

  // Check range
  if (cmd.target) {
    const dist = HexGrid.distance(unit.pos, cmd.target);
    if (dist > (aDef.range || 1)) return false;
  }

  // Check cooldown (stored in unit.vars._cooldowns)
  if (unit.vars && unit.vars._cooldowns && unit.vars._cooldowns[cmd.abilityName]) {
    if (unit.vars._cooldowns[cmd.abilityName] > worldState.step) return false;
  }

  // Check ability cost
  if (aDef.cost) {
    const player = worldState.players.get(cmd.playerId);
    if (!player) return false;
    for (const [res, amount] of Object.entries(aDef.cost)) {
      if ((player.resources[res] || 0) < amount) return false;
    }
  }

  return true;
}

function validateFlee(cmd, worldState) {
  const unit = worldState.units.get(cmd.actorId);
  return !!(unit && unit.playerId === cmd.playerId && unit.hp > 0);
}

function validatePatrol(cmd, worldState) {
  const unit = worldState.units.get(cmd.actorId);
  if (!unit || unit.playerId !== cmd.playerId || unit.hp <= 0) return false;
  return cmd.positions && cmd.positions.length > 0;
}

function validateFollow(cmd, worldState) {
  const unit = worldState.units.get(cmd.actorId);
  if (!unit || unit.playerId !== cmd.playerId || unit.hp <= 0) return false;
  const target = worldState.units.get(cmd.targetId);
  return !!(target && target.hp > 0);
}

function validateDeliver(cmd, worldState) {
  const unit = worldState.units.get(cmd.actorId);
  if (!unit || unit.playerId !== cmd.playerId || unit.hp <= 0) return false;
  const building = worldState.buildings.get(cmd.buildingId);
  return !!(building && building.playerId === cmd.playerId && building.hp > 0);
}

function validateMessage(cmd, worldState) {
  const unit = worldState.units.get(cmd.actorId);
  if (!unit || unit.playerId !== cmd.playerId) return false;
  const target = worldState.units.get(cmd.targetUnitId);
  return !!(target && target.playerId === cmd.playerId);
}

function validateUpgrade(cmd, worldState, scenario) {
  const building = worldState.buildings.get(cmd.actorId);
  if (!building || building.playerId !== cmd.playerId || building.hp <= 0) return false;

  const bDef = scenario.buildings && scenario.buildings[building.type];
  if (!bDef || !bDef.levels) return false;

  const nextLevel = building.level + 1;
  const lvlDef = bDef.levels.find(l => l.level === nextLevel);
  if (!lvlDef) return false;

  // Check upgrade cost
  const player = worldState.players.get(cmd.playerId);
  if (!player) return false;

  if (lvlDef.upgradeCost) {
    for (const [res, amount] of Object.entries(lvlDef.upgradeCost)) {
      if ((player.resources[res] || 0) < amount) return false;
    }
  }

  return true;
}

function validateRepair(cmd, worldState) {
  const building = worldState.buildings.get(cmd.actorId);
  if (!building || building.playerId !== cmd.playerId) return false;
  return building.hp < building.maxHp;
}

function validateProductionLoop(cmd, worldState, scenario) {
  const building = worldState.buildings.get(cmd.actorId);
  if (!building || building.playerId !== cmd.playerId || building.hp <= 0) return false;

  const bDef = scenario.buildings && scenario.buildings[building.type];
  if (!bDef) return false;

  return (bDef.produces || []).includes(cmd.unitType);
}

function validateTradeOffer(cmd, worldState) {
  const player = worldState.players.get(cmd.playerId);
  if (!player) return false;
  const target = worldState.players.get(cmd.targetPlayerId);
  if (!target || !target.alive) return false;

  // Check player has the resources to give
  if (cmd.give) {
    for (const [res, amount] of Object.entries(cmd.give)) {
      if ((player.resources[res] || 0) < amount) return false;
    }
  }

  return true;
}

function validateTradeAccept(cmd, worldState) {
  const trade = worldState.trades.get(cmd.tradeId);
  if (!trade || trade.toPlayerId !== cmd.playerId || trade.status !== 'pending') return false;

  // Check accepter has the wanted resources
  const player = worldState.players.get(cmd.playerId);
  if (!player) return false;
  if (trade.want) {
    for (const [res, amount] of Object.entries(trade.want)) {
      if ((player.resources[res] || 0) < amount) return false;
    }
  }

  return true;
}

function validateTradeReject(cmd, worldState) {
  const trade = worldState.trades.get(cmd.tradeId);
  return !!(trade && trade.toPlayerId === cmd.playerId && trade.status === 'pending');
}

module.exports = { validate };
