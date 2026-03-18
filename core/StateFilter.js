/**
 * core/StateFilter.js
 *
 * Filters the full world state for a specific player based on
 * their visible cells from Fog of War. Observers can get full
 * state if the scenario allows it.
 *
 * Dependencies: core/HexGrid.js
 */

'use strict';

const HexGrid = require('./HexGrid');

/**
 * Filter world state for a specific player
 *
 * @param {Object} worldState - Full world state
 * @param {string} playerId - Player to filter for
 * @param {Set<string>} visibleCells - Currently visible cell keys
 * @returns {Object} Filtered state for the client
 */
function filterForPlayer(worldState, playerId, visibleCells) {
  const player = worldState.players.get(playerId);
  if (!player) return null;

  // Observers with full access
  if (player.isObserver) {
    const scenario = worldState.scenario || {};
    if (scenario.observers && scenario.observers.fogOfWar === false) {
      return buildFullState(worldState);
    }
  }

  const result = {
    step: worldState.step,
    cells: [],
    units: [],
    buildings: [],
    neutrals: [],
    resources: { ...(player.resources || {}) },
    scores: {},
    diplomacy: {},
    pendingTrades: [],
    foggedCells: [],
    events: worldState._stepEvents || [],
  };

  // Cells — visible get full data, previously seen get fog data
  for (const key of visibleCells) {
    const cell = worldState.map.get(key);
    if (cell) {
      result.cells.push({
        q: cell.q, r: cell.r, biome: cell.biome,
        resource: cell.resource ? { ...cell.resource } : null,
        unitId: cell.unitId, buildingId: cell.buildingId,
        overlay: cell.overlay,
      });
    }
  }

  // Fogged cells (previously seen but not currently visible)
  if (player.seenCells) {
    for (const key of player.seenCells) {
      if (visibleCells.has(key)) continue;
      const cell = worldState.map.get(key);
      if (cell) {
        result.foggedCells.push({
          q: cell.q, r: cell.r, biome: cell.biome, seen: true,
        });
      }
    }
  }

  // Units — own units always visible, enemy units only if in visible cell
  for (const unit of worldState.units.values()) {
    if (unit.hp <= 0) continue;
    if (unit.playerId === playerId) {
      result.units.push(serializeUnit(unit, true));
    } else {
      const key = HexGrid.toKey(unit.pos.q, unit.pos.r);
      if (visibleCells.has(key)) {
        result.units.push(serializeUnit(unit, false));
      }
    }
  }

  // Buildings
  for (const building of worldState.buildings.values()) {
    if (building.hp <= 0) continue;
    if (building.playerId === playerId) {
      result.buildings.push(serializeBuilding(building, true));
    } else {
      const key = HexGrid.toKey(building.pos.q, building.pos.r);
      if (visibleCells.has(key)) {
        result.buildings.push(serializeBuilding(building, false));
      }
    }
  }

  // Neutrals
  for (const neutral of worldState.neutrals.values()) {
    if (neutral.hp <= 0) continue;
    const key = HexGrid.toKey(neutral.pos.q, neutral.pos.r);
    if (visibleCells.has(key)) {
      result.neutrals.push({
        id: neutral.id, type: neutral.type,
        hp: neutral.hp, maxHp: neutral.maxHp,
        pos: { q: neutral.pos.q, r: neutral.pos.r },
      });
    }
  }

  // Scores (public for all players)
  for (const p of worldState.players.values()) {
    if (!p.isObserver) {
      result.scores[p.id] = p.score || 0;
    }
  }

  // Diplomacy
  for (const [key, state] of worldState.diplomacy) {
    if (key.includes(playerId)) {
      result.diplomacy[key] = { status: state.status };
    }
  }

  // Pending trades for this player
  for (const trade of worldState.trades.values()) {
    if (trade.toPlayerId === playerId && trade.status === 'pending') {
      result.pendingTrades.push({
        id: trade.id, from: trade.fromPlayerId,
        give: { ...trade.give }, want: { ...trade.want },
        expiresAt: trade.expiresAt,
      });
    }
  }

  return result;
}

function serializeUnit(unit, isOwn) {
  const data = {
    id: unit.id, playerId: unit.playerId, type: unit.type,
    hp: unit.hp, maxHp: unit.maxHp,
    pos: { q: unit.pos.q, r: unit.pos.r },
    status: unit.status,
    level: unit.level || 1,
    morale: unit.morale || 100,
    experience: unit.experience || 0,
    abilities: [...(unit.abilities || [])],
  };

  if (isOwn) {
    data.scriptName = unit.scriptName;
    data.inventory = { ...(unit.inventory || {}) };
    data.attack = unit.attack;
    data.defense = unit.defense;
    data.range = unit.range;
    data.speed = unit.speed;
  }

  return data;
}

function serializeBuilding(building, isOwn) {
  const data = {
    id: building.id, playerId: building.playerId, type: building.type,
    hp: building.hp, maxHp: building.maxHp,
    pos: { q: building.pos.q, r: building.pos.r },
    level: building.level || 1,
  };

  if (isOwn) {
    data.productionQueue = [...(building.productionQueue || [])];
    data.productionProgress = building.productionProgress || 0;
    data.storage = { ...(building.storage || {}) };
    data.storageCapacity = { ...(building.storageCapacity || {}) };
    data.scriptName = building.scriptName;
  }

  return data;
}

function buildFullState(worldState) {
  const result = {
    step: worldState.step,
    cells: [],
    units: [],
    buildings: [],
    neutrals: [],
    resources: {},
    scores: {},
    diplomacy: {},
    pendingTrades: [],
    foggedCells: [],
    events: worldState._stepEvents || [],
  };

  for (const cell of worldState.map.values()) {
    result.cells.push({
      q: cell.q, r: cell.r, biome: cell.biome,
      resource: cell.resource ? { ...cell.resource } : null,
      unitId: cell.unitId, buildingId: cell.buildingId,
      overlay: cell.overlay,
    });
  }

  for (const unit of worldState.units.values()) {
    if (unit.hp <= 0) continue;
    result.units.push(serializeUnit(unit, true));
  }

  for (const building of worldState.buildings.values()) {
    if (building.hp <= 0) continue;
    result.buildings.push(serializeBuilding(building, true));
  }

  for (const neutral of worldState.neutrals.values()) {
    if (neutral.hp <= 0) continue;
    result.neutrals.push({
      id: neutral.id, type: neutral.type,
      hp: neutral.hp, maxHp: neutral.maxHp,
      pos: { q: neutral.pos.q, r: neutral.pos.r },
    });
  }

  for (const p of worldState.players.values()) {
    if (!p.isObserver) {
      result.scores[p.id] = p.score || 0;
    }
  }

  for (const [key, state] of worldState.diplomacy) {
    result.diplomacy[key] = { status: state.status };
  }

  return result;
}

module.exports = { filterForPlayer };
