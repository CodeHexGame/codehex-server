/**
 * core/GameAPI.js
 *
 * Builds sandboxed API contexts for player scripts.
 * Provides unit.*, building.*, and game.* interfaces that push
 * commands to a queue instead of mutating state directly.
 *
 * Dependencies: core/HexGrid.js
 */

'use strict';

const HexGrid = require('./HexGrid');

/**
 * Create the API context exposed to a unit script
 *
 * @param {Object} unit - The unit entity
 * @param {Object} worldState - Full world state (read-only access mediated by visible cells)
 * @param {Set<string>} visibleCells - Set of "q,r" keys visible to the player
 * @param {Array} commandQueue - Array to push commands into
 * @returns {Object} The unit API object
 */
function makeUnitContext(unit, worldState, visibleCells, commandQueue) {
  const playerId = unit.playerId;

  function pushCommand(type, params) {
    commandQueue.push({
      type,
      actorId: unit.id,
      playerId,
      ...params,
    });
  }

  return {
    // Read-only data
    get id() { return unit.id; },
    get type() { return unit.type; },
    get hp() { return unit.hp; },
    get maxHp() { return unit.maxHp; },
    get attack() { return unit.attack; },
    get defense() { return unit.defense; },
    get range() { return unit.range; },
    get speed() { return unit.speed; },
    get pos() { return { q: unit.pos.q, r: unit.pos.r }; },
    get status() { return unit.status; },
    get level() { return unit.level; },
    get experience() { return unit.experience; },
    get morale() { return unit.morale; },
    get abilities() { return [...(unit.abilities || [])]; },
    get inventory() { return { ...(unit.inventory || {}) }; },

    // Actions (push commands, never mutate state)
    moveTo(q, r) {
      pushCommand('move', { target: { q, r } });
    },

    attack(targetId) {
      pushCommand('attack', { targetId });
    },

    harvest(q, r) {
      pushCommand('harvest', { target: { q, r } });
    },

    build(type, q, r) {
      pushCommand('build', { buildingType: type, target: { q, r } });
    },

    ability(name, targetQ, targetR) {
      pushCommand('ability', { abilityName: name, target: { q: targetQ, r: targetR } });
    },

    flee() {
      pushCommand('flee', {});
    },

    patrol(positions) {
      pushCommand('patrol', { positions: positions.map(p => ({ q: p.q, r: p.r })) });
    },

    follow(targetId) {
      pushCommand('follow', { targetId });
    },

    deliverTo(buildingId) {
      pushCommand('deliver', { buildingId });
    },

    setScript(scriptName) {
      pushCommand('set_script', { scriptName });
    },

    // Variables
    setVar(key, value) {
      if (!unit.vars) unit.vars = {};
      unit.vars[key] = value;
    },

    getVar(key) {
      return unit.vars ? unit.vars[key] : undefined;
    },

    // Communication
    sendMessage(targetUnitId, data) {
      pushCommand('send_message', { targetUnitId, data });
    },

    broadcastMessage(data) {
      pushCommand('broadcast_message', { data });
    },

    // Reconnaissance (read-only, filtered by visibility)
    nearestVisibleEnemy() {
      let nearest = null;
      let nearestDist = Infinity;
      for (const u of worldState.units.values()) {
        if (u.playerId === playerId) continue;
        if (u.hp <= 0) continue;
        const key = HexGrid.toKey(u.pos.q, u.pos.r);
        if (!visibleCells.has(key)) continue;
        const d = HexGrid.distance(unit.pos, u.pos);
        if (d < nearestDist) {
          nearestDist = d;
          nearest = { id: u.id, type: u.type, hp: u.hp, maxHp: u.maxHp, pos: { q: u.pos.q, r: u.pos.r } };
        }
      }
      return nearest;
    },

    nearestVisibleAlly() {
      let nearest = null;
      let nearestDist = Infinity;
      for (const u of worldState.units.values()) {
        if (u.playerId !== playerId || u.id === unit.id) continue;
        if (u.hp <= 0) continue;
        const key = HexGrid.toKey(u.pos.q, u.pos.r);
        if (!visibleCells.has(key)) continue;
        const d = HexGrid.distance(unit.pos, u.pos);
        if (d < nearestDist) {
          nearestDist = d;
          nearest = { id: u.id, type: u.type, hp: u.hp, maxHp: u.maxHp, pos: { q: u.pos.q, r: u.pos.r } };
        }
      }
      return nearest;
    },

    nearestVisibleResource(type) {
      let nearest = null;
      let nearestDist = Infinity;
      for (const key of visibleCells) {
        const cell = worldState.map.get(key);
        if (!cell || !cell.resource) continue;
        if (type && cell.resource.type !== type) continue;
        const pos = { q: cell.q, r: cell.r };
        const d = HexGrid.distance(unit.pos, pos);
        if (d < nearestDist) {
          nearestDist = d;
          nearest = { pos, type: cell.resource.type, amount: cell.resource.amount };
        }
      }
      return nearest;
    },

    nearestVisibleBuilding(type, targetPlayerId) {
      let nearest = null;
      let nearestDist = Infinity;
      for (const b of worldState.buildings.values()) {
        const key = HexGrid.toKey(b.pos.q, b.pos.r);
        if (!visibleCells.has(key)) continue;
        if (type && b.type !== type) continue;
        if (targetPlayerId !== undefined && b.playerId !== targetPlayerId) continue;
        const d = HexGrid.distance(unit.pos, b.pos);
        if (d < nearestDist) {
          nearestDist = d;
          nearest = {
            id: b.id, type: b.type, hp: b.hp, maxHp: b.maxHp,
            pos: { q: b.pos.q, r: b.pos.r }, playerId: b.playerId,
          };
        }
      }
      return nearest;
    },

    cellsInRange(radius) {
      const cells = HexGrid.cellsInRadius(unit.pos, radius);
      const result = [];
      for (const c of cells) {
        const key = HexGrid.toKey(c.q, c.r);
        if (!visibleCells.has(key)) continue;
        const cell = worldState.map.get(key);
        if (cell) {
          result.push({
            q: cell.q, r: cell.r, biome: cell.biome,
            resource: cell.resource ? { ...cell.resource } : null,
            unitId: cell.unitId, buildingId: cell.buildingId,
          });
        }
      }
      return result;
    },
  };
}

/**
 * Create the API context exposed to a building script
 */
function makeBuildingContext(building, worldState, visibleCells, commandQueue) {
  const playerId = building.playerId;

  function pushCommand(type, params) {
    commandQueue.push({
      type,
      actorId: building.id,
      playerId,
      ...params,
    });
  }

  return {
    // Read-only data
    get id() { return building.id; },
    get type() { return building.type; },
    get hp() { return building.hp; },
    get maxHp() { return building.maxHp; },
    get pos() { return { q: building.pos.q, r: building.pos.r }; },
    get size() { return building.size; },
    get level() { return building.level; },
    get productionQueue() { return [...(building.productionQueue || [])]; },
    get productionProgress() { return building.productionProgress; },
    get storage() { return { ...(building.storage || {}) }; },
    get storageCapacity() { return { ...(building.storageCapacity || {}) }; },

    // Actions
    produce(unitType, scriptName) {
      pushCommand('produce', { unitType, scriptName: scriptName || null });
    },

    upgrade() {
      pushCommand('upgrade', {});
    },

    repair() {
      pushCommand('repair', {});
    },

    setProductionLoop(unitType) {
      pushCommand('production_loop', { unitType });
    },

    // Variables
    setVar(key, value) {
      if (!building.vars) building.vars = {};
      building.vars[key] = value;
    },

    getVar(key) {
      return building.vars ? building.vars[key] : undefined;
    },
  };
}

/**
 * Create the global game.* context for a player's scripts
 */
function makeGameContext(player, worldState, visibleCells) {
  const playerId = player.id;
  const commandQueue = []; // game-level commands share the same queue

  return {
    // Player's civilization
    myUnits(filter) {
      const result = [];
      for (const u of worldState.units.values()) {
        if (u.playerId !== playerId) continue;
        if (u.hp <= 0) continue;
        if (filter) {
          if (filter.type && u.type !== filter.type) continue;
          if (filter.status && u.status !== filter.status) continue;
          if (filter.scriptName && u.scriptName !== filter.scriptName) continue;
        }
        result.push({
          id: u.id, type: u.type, hp: u.hp, maxHp: u.maxHp,
          pos: { q: u.pos.q, r: u.pos.r }, status: u.status,
          level: u.level, scriptName: u.scriptName,
        });
      }
      return result;
    },

    myBuildings(filter) {
      const result = [];
      for (const b of worldState.buildings.values()) {
        if (b.playerId !== playerId) continue;
        if (filter) {
          if (filter.type && b.type !== filter.type) continue;
        }
        result.push({
          id: b.id, type: b.type, hp: b.hp, maxHp: b.maxHp,
          pos: { q: b.pos.q, r: b.pos.r }, level: b.level,
          productionQueue: [...(b.productionQueue || [])],
        });
      }
      return result;
    },

    myResources() {
      return { ...(player.resources || {}) };
    },

    myScore() {
      return player.score || 0;
    },

    myTeam() {
      return player.team || null;
    },

    // Visible world
    visibleCells() {
      const result = [];
      for (const key of visibleCells) {
        const cell = worldState.map.get(key);
        if (cell) {
          result.push({
            q: cell.q, r: cell.r, biome: cell.biome,
            resource: cell.resource ? { ...cell.resource } : null,
            unitId: cell.unitId, buildingId: cell.buildingId,
            overlay: cell.overlay,
          });
        }
      }
      return result;
    },

    visibleEnemies() {
      const result = [];
      for (const u of worldState.units.values()) {
        if (u.playerId === playerId) continue;
        if (u.hp <= 0) continue;
        const key = HexGrid.toKey(u.pos.q, u.pos.r);
        if (!visibleCells.has(key)) continue;
        result.push({
          id: u.id, type: u.type, hp: u.hp, maxHp: u.maxHp,
          pos: { q: u.pos.q, r: u.pos.r }, playerId: u.playerId,
        });
      }
      return result;
    },

    visibleAllies() {
      const result = [];
      if (!player.team) return result;
      for (const u of worldState.units.values()) {
        if (u.playerId === playerId) continue;
        const otherPlayer = worldState.players.get(u.playerId);
        if (!otherPlayer || otherPlayer.team !== player.team) continue;
        if (u.hp <= 0) continue;
        const key = HexGrid.toKey(u.pos.q, u.pos.r);
        if (!visibleCells.has(key)) continue;
        result.push({
          id: u.id, type: u.type, hp: u.hp, maxHp: u.maxHp,
          pos: { q: u.pos.q, r: u.pos.r }, playerId: u.playerId,
        });
      }
      return result;
    },

    visibleNeutrals() {
      const result = [];
      for (const n of worldState.neutrals.values()) {
        const key = HexGrid.toKey(n.pos.q, n.pos.r);
        if (!visibleCells.has(key)) continue;
        result.push({
          id: n.id, type: n.type, hp: n.hp, maxHp: n.maxHp,
          pos: { q: n.pos.q, r: n.pos.r },
        });
      }
      return result;
    },

    cell(q, r) {
      const key = HexGrid.toKey(q, r);
      if (!visibleCells.has(key)) return null;
      const cell = worldState.map.get(key);
      if (!cell) return null;
      return {
        q: cell.q, r: cell.r, biome: cell.biome,
        resource: cell.resource ? { ...cell.resource } : null,
        unitId: cell.unitId, buildingId: cell.buildingId,
        overlay: cell.overlay,
      };
    },

    // Game context
    get turn() { return worldState.step; },

    players() {
      const result = [];
      for (const p of worldState.players.values()) {
        result.push({
          id: p.id, name: p.name, alive: p.alive, score: p.score, team: p.team,
        });
      }
      return result;
    },

    log(text) {
      if (!player.logs) player.logs = [];
      player.logs.push({ level: 'info', msg: String(text), step: worldState.step });
    },

    // Trade
    trade: {
      offer(targetPlayerId, opts) {
        commandQueue.push({
          type: 'trade_offer',
          playerId,
          targetPlayerId,
          give: opts.give || {},
          want: opts.want || {},
          expiresIn: opts.expiresIn || 10,
        });
      },
      accept(tradeId) {
        commandQueue.push({ type: 'trade_accept', playerId, tradeId });
      },
      reject(tradeId) {
        commandQueue.push({ type: 'trade_reject', playerId, tradeId });
      },
      pending() {
        const result = [];
        for (const t of worldState.trades.values()) {
          if (t.toPlayerId === playerId && t.status === 'pending') {
            result.push({
              id: t.id, from: t.fromPlayerId,
              give: { ...t.give }, want: { ...t.want },
              expiresAt: t.expiresAt,
            });
          }
        }
        return result;
      },
    },

    // Diplomacy
    diplomacy: {
      status(targetPlayerId) {
        const key1 = `${playerId}-${targetPlayerId}`;
        const key2 = `${targetPlayerId}-${playerId}`;
        const state = worldState.diplomacy.get(key1) || worldState.diplomacy.get(key2);
        return state ? state.status : 'neutral';
      },
      proposeTruce(targetPlayerId, opts) {
        commandQueue.push({
          type: 'diplomacy_propose', playerId,
          targetPlayerId, proposal: 'truce',
          duration: (opts && opts.duration) || 50,
        });
      },
      proposeAlliance(targetPlayerId, opts) {
        commandQueue.push({
          type: 'diplomacy_propose', playerId,
          targetPlayerId, proposal: 'alliance',
          duration: (opts && opts.duration) || 100,
        });
      },
      declareWar(targetPlayerId) {
        commandQueue.push({
          type: 'diplomacy_war', playerId, targetPlayerId,
        });
      },
      accept(proposalId) {
        commandQueue.push({ type: 'diplomacy_accept', playerId, proposalId });
      },
      reject(proposalId) {
        commandQueue.push({ type: 'diplomacy_reject', playerId, proposalId });
      },
    },

    // Chat
    chat(message) {
      commandQueue.push({ type: 'chat', playerId, message: String(message) });
    },

    // Internal: get accumulated game-level commands
    _getCommands() { return commandQueue; },
  };
}

module.exports = {
  makeUnitContext,
  makeBuildingContext,
  makeGameContext,
};
