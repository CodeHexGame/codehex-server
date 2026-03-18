/**
 * core/HexGrid.js
 *
 * Hex grid utilities using axial coordinate system (q, r).
 * Cell key format: "q,r".
 * Distance formula: (|dq| + |dr| + |dq+dr|) / 2.
 * Six neighbors: [+1,0], [-1,0], [0,+1], [0,-1], [+1,-1], [-1,+1].
 *
 * Dependencies: none
 */

'use strict';

// Six axial neighbor direction vectors
const DIRECTIONS = [
  { q: +1, r:  0 },
  { q: -1, r:  0 },
  { q:  0, r: +1 },
  { q:  0, r: -1 },
  { q: +1, r: -1 },
  { q: -1, r: +1 },
];

/**
 * Convert axial coordinates to a map key string
 */
function toKey(q, r) {
  return `${q},${r}`;
}

/**
 * Parse a map key string back to axial coordinates
 */
function fromKey(key) {
  const [q, r] = key.split(',').map(Number);
  return { q, r };
}

/**
 * Get the six neighboring positions of a hex cell
 */
function neighbors(q, r) {
  return DIRECTIONS.map(d => ({ q: q + d.q, r: r + d.r }));
}

/**
 * Calculate hex distance between two axial positions
 */
function distance(a, b) {
  const dq = b.q - a.q;
  const dr = b.r - a.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

/**
 * Get all cells forming a ring at given radius around center
 */
function ring(center, radius) {
  if (radius === 0) return [{ q: center.q, r: center.r }];

  const results = [];
  // Start at direction 4 (q-1, r+1) scaled by radius
  let q = center.q + DIRECTIONS[4].q * radius;
  let r = center.r + DIRECTIONS[4].r * radius;

  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < radius; j++) {
      results.push({ q, r });
      q += DIRECTIONS[i].q;
      r += DIRECTIONS[i].r;
    }
  }
  return results;
}

/**
 * Get all cells within a given radius of center (filled circle)
 */
function cellsInRadius(center, r) {
  const results = [];
  for (let rad = 0; rad <= r; rad++) {
    results.push(...ring(center, rad));
  }
  return results;
}

/**
 * A* pathfinding on hex grid
 * @param {Object} from - Start position { q, r }
 * @param {Object} to - Target position { q, r }
 * @param {Map} map - World map Map<"q,r", Cell>
 * @param {Function} passable - (cell, q, r) => boolean, determines if a cell can be traversed
 * @returns {Object[]|null} Array of positions from start to end, or null if no path
 */
function pathfind(from, to, map, passable) {
  const startKey = toKey(from.q, from.r);
  const endKey = toKey(to.q, to.r);

  if (startKey === endKey) return [{ q: from.q, r: from.r }];

  const endCell = map.get(endKey);
  if (!endCell || !passable(endCell, to.q, to.r)) return null;

  const openSet = new Map(); // key -> { q, r, g, f }
  const cameFrom = new Map(); // key -> parentKey
  const gScore = new Map(); // key -> cost from start

  gScore.set(startKey, 0);
  const startF = distance(from, to);
  openSet.set(startKey, { q: from.q, r: from.r, g: 0, f: startF });

  while (openSet.size > 0) {
    // Find node in openSet with lowest f score
    let currentKey = null;
    let currentNode = null;
    let lowestF = Infinity;

    for (const [key, node] of openSet) {
      if (node.f < lowestF) {
        lowestF = node.f;
        currentKey = key;
        currentNode = node;
      }
    }

    if (currentKey === endKey) {
      // Reconstruct path
      const path = [];
      let k = endKey;
      while (k) {
        const pos = fromKey(k);
        path.unshift(pos);
        k = cameFrom.get(k);
      }
      return path;
    }

    openSet.delete(currentKey);

    const nbrs = neighbors(currentNode.q, currentNode.r);
    for (const n of nbrs) {
      const nKey = toKey(n.q, n.r);
      const nCell = map.get(nKey);
      if (!nCell) continue;
      if (!passable(nCell, n.q, n.r)) continue;

      // Movement cost defaults to 1 if not specified
      const moveCost = nCell.moveCost || 1;
      const tentativeG = gScore.get(currentKey) + moveCost;

      if (tentativeG < (gScore.get(nKey) ?? Infinity)) {
        cameFrom.set(nKey, currentKey);
        gScore.set(nKey, tentativeG);
        const f = tentativeG + distance(n, to);
        openSet.set(nKey, { q: n.q, r: n.r, g: tentativeG, f });
      }
    }
  }

  return null; // No path found
}

module.exports = {
  DIRECTIONS,
  toKey,
  fromKey,
  neighbors,
  distance,
  ring,
  cellsInRadius,
  pathfind,
};
