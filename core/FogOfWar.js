/**
 * core/FogOfWar.js
 *
 * Computes visible cells for a player using BFS from all their units
 * and buildings, respecting per-entity visionRange and biome modifiers.
 * Updates player.seenCells with newly discovered cells.
 *
 * Dependencies: core/HexGrid.js
 */

'use strict';

const HexGrid = require('./HexGrid');

/**
 * Calculate the effective vision range for a unit or building on a given cell
 */
function effectiveVision(entity, scenario, map) {
  let vision = entity.visionRange || 3;
  const cellKey = HexGrid.toKey(entity.pos.q, entity.pos.r);
  const cell = map.get(cellKey);
  if (cell && scenario && scenario.biomes) {
    const biomeData = scenario.biomes[cell.biome];
    if (biomeData) {
      if (biomeData.visionBonus) vision += biomeData.visionBonus;
      if (biomeData.visionPenalty) vision -= biomeData.visionPenalty;
    }
  }
  return Math.max(vision, 0);
}

/**
 * Get all cells visible to a player based on their units and buildings.
 * Uses BFS from each entity up to its vision range.
 * Also updates player.seenCells.
 *
 * @param {string} playerId
 * @param {Object} worldState - The full world state
 * @returns {Set<string>} Set of "q,r" keys for currently visible cells
 */
function getVisibleCells(playerId, worldState) {
  const player = worldState.players.get(playerId);
  if (!player) return new Set();

  const visible = new Set();
  const scenario = worldState.scenario || {};
  const map = worldState.map;

  // Collect all entities owned by this player
  const entities = [];

  for (const unit of worldState.units.values()) {
    if (unit.playerId === playerId) {
      entities.push(unit);
    }
  }

  for (const building of worldState.buildings.values()) {
    if (building.playerId === playerId) {
      entities.push(building);
    }
  }

  // BFS from each entity
  for (const entity of entities) {
    const vision = effectiveVision(entity, scenario, map);
    const cells = HexGrid.cellsInRadius(entity.pos, vision);
    for (const c of cells) {
      const key = HexGrid.toKey(c.q, c.r);
      if (map.has(key)) {
        visible.add(key);
      }
    }
  }

  // Update seenCells (persistent fog memory)
  if (!player.seenCells) {
    player.seenCells = new Set();
  }
  for (const key of visible) {
    player.seenCells.add(key);
  }

  return visible;
}

module.exports = { getVisibleCells };
