/**
 * core/MapGen.js
 *
 * Generates hex map from scenario mapgen configuration.
 * Creates all axial cells where distance(0,0,q,r) <= mapSize.
 * Supports biome distribution, resource scattering, clusters, rivers,
 * neutral building placement, and clear zones around player starts.
 *
 * Dependencies: core/HexGrid.js
 */

'use strict';

const HexGrid = require('./HexGrid');

/**
 * Simple seedable PRNG (mulberry32)
 */
function createRng(seed) {
  let s = seed | 0;
  return function () {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generate a hex map based on scenario mapgen configuration
 *
 * @param {Object} scenarioConfig - Full scenario configuration object
 * @param {number} mapSize - Radius of map in cells from center
 * @param {number|null} seed - Optional seed for reproducible generation
 * @returns {Map<string, Object>} Map of "q,r" -> Cell
 */
function generateMap(scenarioConfig, mapSize, seed) {
  const rng = createRng(seed != null ? seed : Date.now());
  const map = new Map();
  const mapgen = scenarioConfig.mapgen || {};
  const biomes = scenarioConfig.biomes || {};

  // Build biome weight table
  const biomeWeights = mapgen.biomeWeights || {};
  const biomeEntries = Object.entries(biomeWeights);
  let totalWeight = 0;
  for (const [, w] of biomeEntries) totalWeight += w;
  if (totalWeight === 0) {
    // Fallback: equal weight to all defined biomes
    const names = Object.keys(biomes);
    for (const n of names) biomeWeights[n] = 1 / names.length;
    totalWeight = 1;
    biomeEntries.length = 0;
    biomeEntries.push(...Object.entries(biomeWeights));
  }

  // Generate all cells within radius
  const center = { q: 0, r: 0 };
  for (let q = -mapSize; q <= mapSize; q++) {
    for (let r = -mapSize; r <= mapSize; r++) {
      if (HexGrid.distance(center, { q, r }) > mapSize) continue;
      const key = HexGrid.toKey(q, r);

      // Pick biome by weighted random
      const roll = rng() * totalWeight;
      let cumulative = 0;
      let chosenBiome = biomeEntries[0] ? biomeEntries[0][0] : 'plains';
      for (const [name, weight] of biomeEntries) {
        cumulative += weight;
        if (roll <= cumulative) {
          chosenBiome = name;
          break;
        }
      }

      // Store moveCost from biome definition for pathfinding
      const biomeDef = biomes[chosenBiome] || {};

      map.set(key, {
        q,
        r,
        biome: chosenBiome,
        resource: null,
        unitId: null,
        buildingId: null,
        overlay: null,
        moveCost: biomeDef.moveCost || 1,
      });
    }
  }

  // Apply clusters (override biome in contiguous groups)
  const clusters = mapgen.clusters || [];
  for (const cluster of clusters) {
    const { biome, minSize, maxSize, count } = cluster;
    for (let i = 0; i < (count || 1); i++) {
      const size = Math.floor(rng() * (maxSize - minSize + 1)) + minSize;
      // Pick random starting cell
      const keys = Array.from(map.keys());
      const startKey = keys[Math.floor(rng() * keys.length)];
      const startPos = HexGrid.fromKey(startKey);

      // BFS growth
      const visited = new Set([startKey]);
      const queue = [startPos];
      let placed = 0;

      while (queue.length > 0 && placed < size) {
        const idx = Math.floor(rng() * queue.length);
        const pos = queue.splice(idx, 1)[0];
        const k = HexGrid.toKey(pos.q, pos.r);
        const cell = map.get(k);
        if (!cell) continue;

        cell.biome = biome;
        const biomeDef = biomes[biome] || {};
        cell.moveCost = biomeDef.moveCost || 1;
        placed++;

        const nbrs = HexGrid.neighbors(pos.q, pos.r);
        for (const n of nbrs) {
          const nk = HexGrid.toKey(n.q, n.r);
          if (!visited.has(nk) && map.has(nk)) {
            visited.add(nk);
            queue.push(n);
          }
        }
      }
    }
  }

  // Generate rivers (chains of water cells)
  const rivers = mapgen.rivers || {};
  const riverCount = rivers.count || 0;
  for (let i = 0; i < riverCount; i++) {
    const minLen = rivers.minLength || 10;
    const maxLen = rivers.maxLength || 30;
    const length = Math.floor(rng() * (maxLen - minLen + 1)) + minLen;

    // Pick random start on edge
    const edgeCells = [];
    for (const [key, cell] of map) {
      if (HexGrid.distance(center, { q: cell.q, r: cell.r }) >= mapSize - 2) {
        edgeCells.push(cell);
      }
    }
    if (edgeCells.length === 0) continue;

    let current = edgeCells[Math.floor(rng() * edgeCells.length)];
    const visited = new Set();

    for (let step = 0; step < length; step++) {
      const key = HexGrid.toKey(current.q, current.r);
      if (visited.has(key)) break;
      visited.add(key);

      const cell = map.get(key);
      if (!cell) break;
      cell.biome = 'water';
      const biomeDef = biomes['water'] || {};
      cell.moveCost = biomeDef.moveCost || 1;

      // Move toward center with some randomness
      const nbrs = HexGrid.neighbors(current.q, current.r);
      const validNbrs = nbrs.filter(n => {
        const nk = HexGrid.toKey(n.q, n.r);
        return map.has(nk) && !visited.has(nk);
      });
      if (validNbrs.length === 0) break;

      // Bias toward center
      validNbrs.sort((a, b) =>
        HexGrid.distance(a, center) - HexGrid.distance(b, center)
      );
      // Pick from top half with random
      const pick = Math.floor(rng() * Math.min(3, validNbrs.length));
      current = validNbrs[pick];
    }
  }

  // Scatter resources
  const scatters = mapgen.scatters || [];
  for (const scatter of scatters) {
    const { resource, biome: biomeName, density } = scatter;
    const resDef = (scenarioConfig.resources || {})[resource] || {};

    for (const [, cell] of map) {
      if (biomeName && cell.biome !== biomeName) continue;
      if (cell.resource) continue;
      if (rng() < (density || 0.1)) {
        cell.resource = {
          type: resource,
          amount: resDef.maxDeposit || 100,
          maxAmount: resDef.maxDeposit || 100,
        };
      }
    }
  }

  // Place neutral buildings
  const neutralBuildings = mapgen.neutralBuildings || [];
  for (const nb of neutralBuildings) {
    const { type, count, biome: biomeName } = nb;
    let placed = 0;
    const candidates = [];
    for (const [key, cell] of map) {
      if (biomeName && cell.biome !== biomeName) continue;
      if (!cell.unitId && !cell.buildingId) {
        candidates.push(key);
      }
    }
    // Shuffle candidates
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    for (const key of candidates) {
      if (placed >= (count || 1)) break;
      const cell = map.get(key);
      // Mark for neutral building — actual building entity created by TurnManager init
      cell._neutralBuilding = type;
      placed++;
    }
  }

  // Store metadata for later use
  map._clearAroundStart = mapgen.clearAroundStart || 0;
  map._rng = rng;
  map._mapSize = mapSize;

  return map;
}

/**
 * Find suitable starting positions for players, evenly distributed
 */
function findStartPositions(map, playerCount, mapSize) {
  const positions = [];
  const radius = Math.floor(mapSize * 0.6);

  for (let i = 0; i < playerCount; i++) {
    const angle = (2 * Math.PI * i) / playerCount;
    const q = Math.round(radius * Math.cos(angle));
    const r = Math.round(radius * Math.sin(angle));

    // Find nearest valid cell
    const key = HexGrid.toKey(q, r);
    if (map.has(key)) {
      positions.push({ q, r });
    } else {
      // Search nearby
      let found = false;
      for (let d = 1; d <= 5 && !found; d++) {
        const ring = HexGrid.ring({ q, r }, d);
        for (const c of ring) {
          const ck = HexGrid.toKey(c.q, c.r);
          if (map.has(ck)) {
            positions.push({ q: c.q, r: c.r });
            found = true;
            break;
          }
        }
      }
      if (!found) positions.push({ q: 0, r: 0 });
    }
  }

  return positions;
}

/**
 * Clear resources around a start position
 */
function clearAroundStart(map, pos, radius) {
  const cells = HexGrid.cellsInRadius(pos, radius);
  for (const c of cells) {
    const key = HexGrid.toKey(c.q, c.r);
    const cell = map.get(key);
    if (cell) {
      cell.resource = null;
    }
  }
}

module.exports = {
  generateMap,
  findStartPositions,
  clearAroundStart,
  createRng,
};
