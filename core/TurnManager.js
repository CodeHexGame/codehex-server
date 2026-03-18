/**
 * core/TurnManager.js
 *
 * Manages the game loop: step execution, pause/resume, speed control.
 * Each step: run scripts -> validate -> apply commands -> events ->
 * production -> random events -> respawn -> victory check -> broadcast.
 *
 * Command application order: move -> attack -> produce -> build -> collect -> harvest
 *
 * Dependencies: core/ScriptRunner.js, core/Validator.js, core/FogOfWar.js,
 *               core/StateFilter.js, core/HexGrid.js, core/MapGen.js
 */

'use strict';

const ScriptRunner = require('./ScriptRunner');
const Validator = require('./Validator');
const FogOfWar = require('./FogOfWar');
const StateFilter = require('./StateFilter');
const HexGrid = require('./HexGrid');
const MapGen = require('./MapGen');

class TurnManager {
  /**
   * @param {Object} worldState - The mutable world state object
   */
  constructor(worldState) {
    this.worldState = worldState;
    this.running = false;
    this.paused = false;
    this.interval = null;
    this.stepInterval = (worldState.config && worldState.config.stepInterval || 5) * 1000;
    this.network = null;   // Set by Network after construction
    this.modAPI = null;    // Set by server after construction
    this.serverLogs = [];  // Admin panel logs
    this._eventCounts = {}; // Track random event occurrences
    this._startTime = Date.now();
  }

  /**
   * Start the game loop
   */
  start() {
    if (this.running) return;
    this.running = true;
    this.paused = false;
    this._startTime = Date.now();
    this.log('Game started');
    this._scheduleStep();
  }

  /**
   * Stop the game loop entirely
   */
  stop() {
    this.running = false;
    this.paused = false;
    if (this.interval) {
      clearTimeout(this.interval);
      this.interval = null;
    }
    this.log('Game stopped');
  }

  /**
   * Pause the game loop
   */
  pause() {
    if (!this.running || this.paused) return;
    this.paused = true;
    if (this.interval) {
      clearTimeout(this.interval);
      this.interval = null;
    }
    this.log('Game paused');
  }

  /**
   * Resume the game loop
   */
  resume() {
    if (!this.running || !this.paused) return;
    this.paused = false;
    this.log('Game resumed');
    this._scheduleStep();
  }

  /**
   * Set step interval in milliseconds
   */
  setSpeed(ms) {
    this.stepInterval = ms;
    if (this.running && !this.paused) {
      if (this.interval) clearTimeout(this.interval);
      this._scheduleStep();
    }
    this.log(`Speed set to ${ms}ms`);
  }

  /**
   * Schedule next step
   */
  _scheduleStep() {
    if (this.interval) clearTimeout(this.interval);
    this.interval = setTimeout(() => {
      this.step();
      if (this.running && !this.paused) {
        this._scheduleStep();
      }
    }, this.stepInterval);
  }

  /**
   * Execute one game step
   */
  step() {
    const ws = this.worldState;
    ws._stepEvents = [];

    // 1. Run scripts for each player and collect commands
    let allCommands = [];
    for (const player of ws.players.values()) {
      if (!player.alive || player.isObserver) continue;
      try {
        const cmds = ScriptRunner.runScripts(ws, player);
        allCommands.push(...cmds);
      } catch (err) {
        this.log(`Script error for ${player.name}: ${err.message}`);
      }
    }

    // 2. Validate commands
    const validCommands = Validator.validate(allCommands, ws);

    // 3. Apply commands in order: move -> attack -> produce -> build -> collect -> harvest
    const commandOrder = ['move', 'flee', 'follow', 'patrol', 'attack', 'ability',
                          'produce', 'production_loop', 'upgrade', 'repair',
                          'build', 'deliver', 'collect', 'harvest',
                          'set_script', 'send_message', 'broadcast_message',
                          'trade_offer', 'trade_accept', 'trade_reject',
                          'diplomacy_propose', 'diplomacy_war', 'diplomacy_accept', 'diplomacy_reject',
                          'chat'];

    const grouped = {};
    for (const cmd of validCommands) {
      if (!grouped[cmd.type]) grouped[cmd.type] = [];
      grouped[cmd.type].push(cmd);
    }

    for (const type of commandOrder) {
      if (!grouped[type]) continue;
      for (const cmd of grouped[type]) {
        this._applyCommand(cmd);
        if (this.modAPI) this.modAPI._emit('onCommand', cmd);
      }
    }

    // 4. Process trade offers (expire old ones)
    this._processTrades();

    // 5. Fire entity events (clear damage flags, etc.)
    this._clearEntityFlags();

    // 6. Update building production
    this._updateProduction();

    // 7. Apply biome damage, overlay effects, upkeep, resource decay, resource regen
    this._applyWorldEffects();

    // 8. Apply random scenario events
    this._applyRandomEvents();

    // 9. Handle respawns
    this._handleRespawns();

    // 10. Auto-attack from towers
    this._autoAttackBuildings();

    // 11. Apply auras
    this._applyAuras();

    // 12. Remove dead entities
    this._cleanupDead();

    // 13. Check victory condition
    this._checkVictory();

    // 14. Fog of war + state filter + broadcast to each player
    for (const player of ws.players.values()) {
      if (!player.connected) continue;

      const visibleCells = FogOfWar.getVisibleCells(player.id, ws);
      const filtered = StateFilter.filterForPlayer(ws, player.id, visibleCells);

      if (this.network && filtered) {
        this.network.send(player.id, { type: 'state_update', data: filtered });
      }

      // Send logs
      if (player.logs && player.logs.length > 0 && this.network) {
        this.network.send(player.id, {
          type: 'logs',
          data: { entries: player.logs.splice(0) },
        });
      }
    }

    // 15. Increment step
    ws.step++;

    // 16. Mod hooks
    if (this.modAPI) this.modAPI._emit('onStep', ws.step);
  }

  /**
   * Apply a single validated command to the world state
   */
  _applyCommand(cmd) {
    const ws = this.worldState;
    const scenario = ws.scenario || {};

    switch (cmd.type) {
      case 'move': {
        const unit = ws.units.get(cmd.actorId);
        if (!unit || unit.hp <= 0) break;
        // Clear old cell
        const oldKey = HexGrid.toKey(unit.pos.q, unit.pos.r);
        const oldCell = ws.map.get(oldKey);
        if (oldCell && oldCell.unitId === unit.id) oldCell.unitId = null;
        // Move
        unit.pos = { q: cmd.target.q, r: cmd.target.r };
        unit.status = 'moving';
        // Set new cell
        const newKey = HexGrid.toKey(unit.pos.q, unit.pos.r);
        const newCell = ws.map.get(newKey);
        if (newCell) newCell.unitId = unit.id;
        break;
      }

      case 'flee': {
        const unit = ws.units.get(cmd.actorId);
        if (!unit || unit.hp <= 0) break;
        // Find nearest enemy and move away
        let nearestEnemy = null;
        let nearestDist = Infinity;
        for (const u of ws.units.values()) {
          if (u.playerId === unit.playerId || u.hp <= 0) continue;
          const d = HexGrid.distance(unit.pos, u.pos);
          if (d < nearestDist) { nearestDist = d; nearestEnemy = u; }
        }
        if (nearestEnemy) {
          const nbrs = HexGrid.neighbors(unit.pos.q, unit.pos.r);
          let bestPos = null;
          let bestDist = -1;
          for (const n of nbrs) {
            const key = HexGrid.toKey(n.q, n.r);
            const cell = ws.map.get(key);
            if (!cell || cell.unitId) continue;
            const biomeDef = scenario.biomes && scenario.biomes[cell.biome];
            if (biomeDef && biomeDef.impassable) continue;
            const d = HexGrid.distance(n, nearestEnemy.pos);
            if (d > bestDist) { bestDist = d; bestPos = n; }
          }
          if (bestPos) {
            const oldKey = HexGrid.toKey(unit.pos.q, unit.pos.r);
            const oldCell = ws.map.get(oldKey);
            if (oldCell && oldCell.unitId === unit.id) oldCell.unitId = null;
            unit.pos = bestPos;
            const newKey = HexGrid.toKey(unit.pos.q, unit.pos.r);
            const newCell = ws.map.get(newKey);
            if (newCell) newCell.unitId = unit.id;
          }
        }
        break;
      }

      case 'follow': {
        const unit = ws.units.get(cmd.actorId);
        const target = ws.units.get(cmd.targetId);
        if (!unit || !target || unit.hp <= 0 || target.hp <= 0) break;
        // Move one step toward target
        const path = HexGrid.pathfind(unit.pos, target.pos, ws.map,
          (cell) => !cell.unitId || cell.unitId === unit.id);
        if (path && path.length > 1) {
          const next = path[1];
          const nextKey = HexGrid.toKey(next.q, next.r);
          const nextCell = ws.map.get(nextKey);
          if (nextCell && !nextCell.unitId) {
            const oldKey = HexGrid.toKey(unit.pos.q, unit.pos.r);
            const oldCell = ws.map.get(oldKey);
            if (oldCell && oldCell.unitId === unit.id) oldCell.unitId = null;
            unit.pos = next;
            nextCell.unitId = unit.id;
          }
        }
        break;
      }

      case 'patrol': {
        const unit = ws.units.get(cmd.actorId);
        if (!unit || unit.hp <= 0) break;
        // Store patrol waypoints in vars
        if (!unit.vars) unit.vars = {};
        unit.vars._patrol = cmd.positions;
        unit.vars._patrolIdx = unit.vars._patrolIdx || 0;
        // Move toward current patrol target
        const idx = unit.vars._patrolIdx % cmd.positions.length;
        const target = cmd.positions[idx];
        if (HexGrid.distance(unit.pos, target) <= 1) {
          unit.vars._patrolIdx = (idx + 1) % cmd.positions.length;
        } else {
          const path = HexGrid.pathfind(unit.pos, target, ws.map,
            (cell) => !cell.unitId || cell.unitId === unit.id);
          if (path && path.length > 1) {
            const next = path[1];
            const nextKey = HexGrid.toKey(next.q, next.r);
            const nextCell = ws.map.get(nextKey);
            if (nextCell && !nextCell.unitId) {
              const oldKey = HexGrid.toKey(unit.pos.q, unit.pos.r);
              const oldCell = ws.map.get(oldKey);
              if (oldCell && oldCell.unitId === unit.id) oldCell.unitId = null;
              unit.pos = next;
              nextCell.unitId = unit.id;
            }
          }
        }
        unit.status = 'moving';
        break;
      }

      case 'attack': {
        const unit = ws.units.get(cmd.actorId);
        if (!unit || unit.hp <= 0) break;

        const target = ws.units.get(cmd.targetId) ||
                        ws.buildings.get(cmd.targetId) ||
                        ws.neutrals.get(cmd.targetId);
        if (!target || target.hp <= 0) break;

        // Calculate damage
        let damage = unit.attack || 0;

        // Morale modifier
        if (scenario.rules && scenario.rules.moraleSystem) {
          damage = Math.round(damage * ((unit.morale || 100) / 100));
        }

        // Biome attack bonus
        const cellKey = HexGrid.toKey(unit.pos.q, unit.pos.r);
        const cell = ws.map.get(cellKey);
        if (cell && scenario.biomes && scenario.biomes[cell.biome]) {
          const attackBonus = scenario.biomes[cell.biome].attackBonus || 0;
          damage = Math.round(damage * (1 + attackBonus / 100));
        }

        // Target defense and biome defense bonus
        let defense = target.defense || 0;
        const tCellKey = HexGrid.toKey(target.pos.q, target.pos.r);
        const tCell = ws.map.get(tCellKey);
        if (tCell && scenario.biomes && scenario.biomes[tCell.biome]) {
          const defBonus = scenario.biomes[tCell.biome].defenseBonus || 0;
          defense = Math.round(defense * (1 + defBonus / 100));
        }

        const actualDamage = Math.max(1, damage - defense);
        target.hp -= actualDamage;
        target._damagedThisStep = { amount: actualDamage, source: unit.id };

        unit.status = 'attacking';

        // Experience gain
        if (scenario.rules && scenario.rules.experienceSystem && target.hp <= 0) {
          const unitDef = scenario.units && scenario.units[unit.type];
          if (unitDef && unitDef.expPerKill) {
            unit.experience = (unit.experience || 0) + unitDef.expPerKill;
            this._checkLevelUp(unit, scenario);
          }

          // Score
          const player = ws.players.get(unit.playerId);
          if (player) player.score = (player.score || 0) + 10;

          if (this.modAPI) this.modAPI._emit('onUnitDied', target);
        }
        break;
      }

      case 'ability': {
        const unit = ws.units.get(cmd.actorId);
        if (!unit || unit.hp <= 0) break;

        const aDef = scenario.abilities && scenario.abilities[cmd.abilityName];
        if (!aDef) break;

        // Deduct cost
        const player = ws.players.get(cmd.playerId);
        if (player && aDef.cost) {
          for (const [res, amount] of Object.entries(aDef.cost)) {
            player.resources[res] = (player.resources[res] || 0) - amount;
          }
        }

        // Set cooldown
        if (!unit.vars) unit.vars = {};
        if (!unit.vars._cooldowns) unit.vars._cooldowns = {};
        unit.vars._cooldowns[cmd.abilityName] = ws.step + (aDef.cooldown || 1);

        // Apply effect
        if (aDef.damage || aDef.damageMulti) {
          const dmg = aDef.damage || Math.round((unit.attack || 0) * (aDef.damageMulti || 1));
          const aoe = aDef.aoeRadius || 0;
          const targets = this._getTargetsInArea(cmd.target, aoe, unit.playerId, aDef.targetType, ws);

          for (const t of targets) {
            // Check immunities
            if (aDef.damageType && t.immunities && t.immunities.includes(aDef.damageType)) continue;
            t.hp -= dmg;
            t._damagedThisStep = { amount: dmg, source: unit.id };
          }

          // Apply status effect
          if (aDef.effect) {
            for (const t of targets) {
              if (!t.statusEffects) t.statusEffects = [];
              t.statusEffects.push({
                name: aDef.effect,
                remaining: aDef.effectDuration || 1,
              });
            }
          }
        }

        if (aDef.healAmount && aDef.targetType === 'ally') {
          const targets = this._getAlliesInArea(cmd.target, aDef.range || 0, unit.playerId, ws);
          for (const t of targets) {
            t.hp = Math.min(t.maxHp, t.hp + aDef.healAmount);
          }
        }

        ws._stepEvents.push({
          type: cmd.abilityName,
          message: `${unit.type} uses ${cmd.abilityName}`,
          pos: cmd.target,
        });
        break;
      }

      case 'produce': {
        const building = ws.buildings.get(cmd.actorId);
        if (!building || building.hp <= 0) break;

        const unitDef = scenario.units && scenario.units[cmd.unitType];
        if (!unitDef) break;

        // Deduct cost
        const player = ws.players.get(cmd.playerId);
        if (player && unitDef.cost) {
          for (const [res, amount] of Object.entries(unitDef.cost)) {
            player.resources[res] = (player.resources[res] || 0) - amount;
          }
        }

        // Add to production queue
        if (!building.productionQueue) building.productionQueue = [];
        building.productionQueue.push(cmd.unitType);
        if (!building._prodScripts) building._prodScripts = {};
        building._prodScripts[building.productionQueue.length - 1] = cmd.scriptName || null;
        break;
      }

      case 'production_loop': {
        const building = ws.buildings.get(cmd.actorId);
        if (!building) break;
        if (!building.vars) building.vars = {};
        building.vars._productionLoop = cmd.unitType;
        break;
      }

      case 'upgrade': {
        const building = ws.buildings.get(cmd.actorId);
        if (!building || building.hp <= 0) break;

        const bDef = scenario.buildings && scenario.buildings[building.type];
        if (!bDef || !bDef.levels) break;

        const nextLevel = building.level + 1;
        const lvlDef = bDef.levels.find(l => l.level === nextLevel);
        if (!lvlDef) break;

        // Deduct cost
        const player = ws.players.get(cmd.playerId);
        if (player && lvlDef.upgradeCost) {
          for (const [res, amount] of Object.entries(lvlDef.upgradeCost)) {
            player.resources[res] = (player.resources[res] || 0) - amount;
          }
        }

        building.level = nextLevel;

        // Apply bonuses
        if (lvlDef.bonuses) {
          if (lvlDef.bonuses.hp) building.maxHp += lvlDef.bonuses.hp;
          if (lvlDef.bonuses.defense) building.defense = (building.defense || 0) + lvlDef.bonuses.defense;
          if (lvlDef.bonuses.attack) building.attack = (building.attack || 0) + lvlDef.bonuses.attack;
          if (lvlDef.bonuses.range) building.range = (building.range || 0) + lvlDef.bonuses.range;
        }

        building._upgraded = true;
        this.log(`${player ? player.name : 'Unknown'} upgraded ${building.type} to level ${nextLevel}`);
        break;
      }

      case 'repair': {
        const building = ws.buildings.get(cmd.actorId);
        if (!building) break;
        // Repair 10% of maxHp per step
        const repairAmount = Math.ceil(building.maxHp * 0.1);
        building.hp = Math.min(building.maxHp, building.hp + repairAmount);
        break;
      }

      case 'build': {
        const unit = ws.units.get(cmd.actorId);
        if (!unit || unit.hp <= 0) break;

        const bDef = scenario.buildings && scenario.buildings[cmd.buildingType];
        if (!bDef) break;

        // Deduct cost
        const player = ws.players.get(cmd.playerId);
        if (player && bDef.cost) {
          for (const [res, amount] of Object.entries(bDef.cost)) {
            player.resources[res] = (player.resources[res] || 0) - amount;
          }
        }

        const buildingId = `b${ws.idCounter++}`;
        const building = {
          id: buildingId,
          playerId: cmd.playerId,
          type: cmd.buildingType,
          hp: bDef.hp || 100,
          maxHp: bDef.hp || 100,
          pos: { q: cmd.target.q, r: cmd.target.r },
          size: bDef.size || 1,
          scriptName: null,
          vars: {},
          level: 1,
          productionQueue: [],
          productionProgress: 0,
          storageCapacity: bDef.storage ? { ...bDef.storage } : {},
          storage: {},
          aura: bDef.aura || null,
          defense: bDef.defense || 0,
          attack: bDef.attack || 0,
          range: bDef.range || 0,
          visionRange: bDef.visionRange || 2,
        };

        ws.buildings.set(buildingId, building);
        const cellKey = HexGrid.toKey(cmd.target.q, cmd.target.r);
        const cell = ws.map.get(cellKey);
        if (cell) cell.buildingId = buildingId;

        unit.status = 'building';
        if (this.modAPI) this.modAPI._emit('onBuildingCreated', building);
        break;
      }

      case 'deliver': {
        const unit = ws.units.get(cmd.actorId);
        const building = ws.buildings.get(cmd.buildingId);
        if (!unit || !building || unit.hp <= 0) break;

        // Transfer inventory to building storage
        if (unit.inventory) {
          for (const [res, amount] of Object.entries(unit.inventory)) {
            if (amount <= 0) continue;
            const cap = (building.storageCapacity && building.storageCapacity[res]) || Infinity;
            const current = (building.storage && building.storage[res]) || 0;
            const canStore = Math.min(amount, cap - current);
            if (canStore > 0) {
              if (!building.storage) building.storage = {};
              building.storage[res] = current + canStore;
              unit.inventory[res] -= canStore;

              // Also add to player resources
              const player = ws.players.get(cmd.playerId);
              if (player) {
                player.resources[res] = (player.resources[res] || 0) + canStore;
                this._capResource(player, res, ws.scenario);
              }
            }
          }
        }
        break;
      }

      case 'harvest': {
        const unit = ws.units.get(cmd.actorId);
        if (!unit || unit.hp <= 0) break;

        const cellKey = HexGrid.toKey(cmd.target.q, cmd.target.r);
        const cell = ws.map.get(cellKey);
        if (!cell || !cell.resource || cell.resource.amount <= 0) break;

        const resDef = scenario.resources && scenario.resources[cell.resource.type];
        const harvestAmount = (resDef && resDef.harvestAmount) || 10;
        const biomeBonus = (scenario.biomes && scenario.biomes[cell.biome] &&
                            scenario.biomes[cell.biome].harvestBonus) || 0;
        const actual = Math.min(
          cell.resource.amount,
          Math.round(harvestAmount * (1 + biomeBonus / 100))
        );

        cell.resource.amount -= actual;

        const player = ws.players.get(cmd.playerId);
        if (player) {
          // If logistics mode — add to unit inventory
          if (scenario.rules && scenario.rules.logisticsMode) {
            const unitDef = scenario.units && scenario.units[unit.type];
            const cap = (unitDef && unitDef.carryCap) || Infinity;
            if (!unit.inventory) unit.inventory = {};
            const current = unit.inventory[cell.resource.type] || 0;
            const canCarry = Math.min(actual, cap - current);
            unit.inventory[cell.resource.type] = current + canCarry;
          } else {
            player.resources[cell.resource.type] =
              (player.resources[cell.resource.type] || 0) + actual;
            this._capResource(player, cell.resource.type, scenario);
          }
        }

        unit.status = 'harvesting';
        break;
      }

      case 'set_script': {
        const entity = ws.units.get(cmd.actorId) || ws.buildings.get(cmd.actorId);
        if (entity) entity.scriptName = cmd.scriptName;
        break;
      }

      case 'send_message': {
        const target = ws.units.get(cmd.targetUnitId);
        if (target && target.playerId === cmd.playerId) {
          if (!target._pendingMessages) target._pendingMessages = [];
          target._pendingMessages.push({ from: cmd.actorId, data: cmd.data });
        }
        break;
      }

      case 'broadcast_message': {
        for (const u of ws.units.values()) {
          if (u.playerId === cmd.playerId && u.id !== cmd.actorId && u.hp > 0) {
            if (!u._pendingMessages) u._pendingMessages = [];
            u._pendingMessages.push({ from: cmd.actorId, data: cmd.data });
          }
        }
        break;
      }

      case 'trade_offer': {
        const tradeId = `t${ws.idCounter++}`;
        ws.trades.set(tradeId, {
          id: tradeId,
          fromPlayerId: cmd.playerId,
          toPlayerId: cmd.targetPlayerId,
          give: cmd.give,
          want: cmd.want,
          expiresAt: ws.step + (cmd.expiresIn || 10),
          status: 'pending',
        });
        break;
      }

      case 'trade_accept': {
        const trade = ws.trades.get(cmd.tradeId);
        if (!trade || trade.status !== 'pending') break;
        const from = ws.players.get(trade.fromPlayerId);
        const to = ws.players.get(trade.toPlayerId);
        if (!from || !to) break;

        // Transfer resources
        for (const [res, amount] of Object.entries(trade.give)) {
          from.resources[res] = (from.resources[res] || 0) - amount;
          to.resources[res] = (to.resources[res] || 0) + amount;
          this._capResource(to, res, scenario);
        }
        for (const [res, amount] of Object.entries(trade.want)) {
          to.resources[res] = (to.resources[res] || 0) - amount;
          from.resources[res] = (from.resources[res] || 0) + amount;
          this._capResource(from, res, scenario);
        }

        trade.status = 'accepted';
        break;
      }

      case 'trade_reject': {
        const trade = ws.trades.get(cmd.tradeId);
        if (trade) trade.status = 'rejected';
        break;
      }

      case 'diplomacy_propose': {
        // Simple implementation — auto-store proposal
        const key = `${cmd.playerId}-${cmd.targetPlayerId}`;
        if (!ws._diplomacyProposals) ws._diplomacyProposals = new Map();
        ws._diplomacyProposals.set(`prop_${ws.idCounter++}`, {
          from: cmd.playerId, to: cmd.targetPlayerId,
          proposal: cmd.proposal, duration: cmd.duration,
        });
        break;
      }

      case 'diplomacy_war': {
        const key1 = `${cmd.playerId}-${cmd.targetPlayerId}`;
        const key2 = `${cmd.targetPlayerId}-${cmd.playerId}`;
        const existing = ws.diplomacy.get(key1) || ws.diplomacy.get(key2);
        const dKey = ws.diplomacy.has(key1) ? key1 : key2;
        if (existing) {
          existing.status = 'war';
          existing.truceUntil = null;
          existing.allianceUntil = null;
        } else {
          ws.diplomacy.set(key1, { status: 'war', truceUntil: null, allianceUntil: null });
        }
        break;
      }

      case 'diplomacy_accept': {
        if (ws._diplomacyProposals) {
          const prop = ws._diplomacyProposals.get(cmd.proposalId);
          if (prop && prop.to === cmd.playerId) {
            const key1 = `${prop.from}-${prop.to}`;
            const state = ws.diplomacy.get(key1) || { status: 'neutral', truceUntil: null, allianceUntil: null };
            if (prop.proposal === 'truce') {
              state.status = 'truce';
              state.truceUntil = ws.step + prop.duration;
            } else if (prop.proposal === 'alliance') {
              state.status = 'alliance';
              state.allianceUntil = ws.step + prop.duration;
            }
            ws.diplomacy.set(key1, state);
            ws._diplomacyProposals.delete(cmd.proposalId);
          }
        }
        break;
      }

      case 'diplomacy_reject': {
        if (ws._diplomacyProposals) {
          ws._diplomacyProposals.delete(cmd.proposalId);
        }
        break;
      }

      case 'chat': {
        const player = ws.players.get(cmd.playerId);
        if (player && this.network) {
          this.network.broadcastAll({
            type: 'chat',
            data: { from: cmd.playerId, name: player.name, message: cmd.message },
          });
        }
        break;
      }
    }
  }

  /**
   * Get enemy targets in AoE area
   */
  _getTargetsInArea(center, radius, attackerPlayerId, targetType, ws) {
    const targets = [];
    const cells = HexGrid.cellsInRadius(center, radius);

    for (const c of cells) {
      const key = HexGrid.toKey(c.q, c.r);
      const cell = ws.map.get(key);
      if (!cell) continue;

      if (targetType === 'building') {
        if (cell.buildingId) {
          const b = ws.buildings.get(cell.buildingId);
          if (b && b.playerId !== attackerPlayerId && b.hp > 0) targets.push(b);
        }
      } else {
        if (cell.unitId) {
          const u = ws.units.get(cell.unitId);
          if (u && u.playerId !== attackerPlayerId && u.hp > 0) targets.push(u);
        }
        // Also check neutrals
        for (const n of ws.neutrals.values()) {
          if (n.pos.q === c.q && n.pos.r === c.r && n.hp > 0) targets.push(n);
        }
      }
    }

    return targets;
  }

  /**
   * Get allied targets in area (for healing abilities)
   */
  _getAlliesInArea(center, radius, playerId, ws) {
    const targets = [];
    const cells = HexGrid.cellsInRadius(center, radius);

    for (const c of cells) {
      const key = HexGrid.toKey(c.q, c.r);
      const cell = ws.map.get(key);
      if (!cell || !cell.unitId) continue;
      const u = ws.units.get(cell.unitId);
      if (u && u.playerId === playerId && u.hp > 0) targets.push(u);
    }

    return targets;
  }

  /**
   * Cap a resource to its maximum if resource caps are enabled
   */
  _capResource(player, resType, scenario) {
    if (!scenario || !scenario.rules || !scenario.rules.resourceCaps) return;
    if (!scenario.resourceCaps) return;
    const cap = scenario.resourceCaps[resType];
    if (cap != null && player.resources[resType] > cap) {
      player.resources[resType] = cap;
    }
  }

  /**
   * Check if unit should level up
   */
  _checkLevelUp(unit, scenario) {
    const unitDef = scenario.units && scenario.units[unit.type];
    if (!unitDef || !unitDef.levels) return;

    for (const lvl of unitDef.levels) {
      if (lvl.level > unit.level && unit.experience >= lvl.expRequired) {
        unit.level = lvl.level;
        if (lvl.bonuses) {
          if (lvl.bonuses.attack) unit.attack += lvl.bonuses.attack;
          if (lvl.bonuses.defense) unit.defense += lvl.bonuses.defense;
          if (lvl.bonuses.speed) unit.speed += lvl.bonuses.speed;
        }
        unit._leveledUp = true;
      }
    }
  }

  /**
   * Process expired trades
   */
  _processTrades() {
    const ws = this.worldState;
    for (const [id, trade] of ws.trades) {
      if (trade.status === 'pending' && trade.expiresAt <= ws.step) {
        trade.status = 'expired';
      }
      // Clean up old trades
      if (trade.status !== 'pending') {
        ws.trades.delete(id);
      }
    }
  }

  /**
   * Clear per-step entity flags
   */
  _clearEntityFlags() {
    const ws = this.worldState;
    for (const unit of ws.units.values()) {
      delete unit._damagedThisStep;
      delete unit._newEnemiesVisible;
      delete unit._arrivedAt;
      delete unit._pendingMessages;
      delete unit._leveledUp;
      // Reset status to idle if not in active state
      if (unit.status !== 'idle') {
        unit.status = 'idle';
      }
    }
    for (const building of ws.buildings.values()) {
      delete building._damagedThisStep;
      delete building._producedUnit;
      delete building._underAttack;
      delete building._upgraded;
    }
  }

  /**
   * Update building production queues
   */
  _updateProduction() {
    const ws = this.worldState;
    const scenario = ws.scenario || {};

    for (const building of ws.buildings.values()) {
      if (building.hp <= 0) continue;
      if (!building.productionQueue || building.productionQueue.length === 0) {
        // Check production loop
        if (building.vars && building.vars._productionLoop) {
          const loopType = building.vars._productionLoop;
          const unitDef = scenario.units && scenario.units[loopType];
          if (unitDef) {
            // Check if player can afford
            const player = ws.players.get(building.playerId);
            let canAfford = true;
            if (player && unitDef.cost) {
              for (const [res, amount] of Object.entries(unitDef.cost)) {
                if ((player.resources[res] || 0) < amount) { canAfford = false; break; }
              }
              if (canAfford) {
                for (const [res, amount] of Object.entries(unitDef.cost)) {
                  player.resources[res] -= amount;
                }
                building.productionQueue.push(loopType);
              }
            }
          }
        }
        continue;
      }

      const unitType = building.productionQueue[0];
      const unitDef = scenario.units && scenario.units[unitType];
      if (!unitDef) { building.productionQueue.shift(); continue; }

      let prodTime = unitDef.productionTime || 1;
      const bDef = scenario.buildings && scenario.buildings[building.type];
      if (bDef && bDef.productionSpeedBonus) {
        prodTime = Math.max(1, prodTime - bDef.productionSpeedBonus);
      }

      building.productionProgress = (building.productionProgress || 0) + 1;

      if (building.productionProgress >= prodTime) {
        // Spawn unit
        const spawnPos = this._findSpawnPos(building.pos, ws);
        if (spawnPos) {
          const unitId = `u${ws.idCounter++}`;
          const scriptName = (building._prodScripts && building._prodScripts[0]) || null;

          const newUnit = {
            id: unitId,
            playerId: building.playerId,
            type: unitType,
            hp: unitDef.hp,
            maxHp: unitDef.hp,
            attack: unitDef.attack || 0,
            defense: unitDef.defense || 0,
            range: unitDef.range || 1,
            speed: unitDef.speed || 1,
            pos: spawnPos,
            scriptName,
            vars: {},
            status: 'idle',
            abilities: unitDef.abilities ? [...unitDef.abilities] : [],
            inventory: {},
            morale: 100,
            experience: 0,
            level: 1,
            visionRange: unitDef.visionRange || 3,
            statusEffects: [],
            immunities: unitDef.immunities ? [...unitDef.immunities] : [],
          };

          ws.units.set(unitId, newUnit);
          const cellKey = HexGrid.toKey(spawnPos.q, spawnPos.r);
          const cell = ws.map.get(cellKey);
          if (cell) cell.unitId = unitId;

          building._producedUnit = { id: unitId, type: unitType };
          if (this.modAPI) this.modAPI._emit('onUnitCreated', newUnit);
        }

        building.productionQueue.shift();
        if (building._prodScripts) {
          // Shift script references
          const newScripts = {};
          for (const [idx, s] of Object.entries(building._prodScripts)) {
            const i = parseInt(idx);
            if (i > 0) newScripts[i - 1] = s;
          }
          building._prodScripts = newScripts;
        }
        building.productionProgress = 0;
      }
    }
  }

  /**
   * Find empty cell near a position for spawning
   */
  _findSpawnPos(pos, ws) {
    // Check the cell itself first
    const key = HexGrid.toKey(pos.q, pos.r);
    const cell = ws.map.get(key);
    if (cell && !cell.unitId) return { q: pos.q, r: pos.r };

    // Check neighbors
    for (let r = 1; r <= 3; r++) {
      const ring = HexGrid.ring(pos, r);
      for (const c of ring) {
        const k = HexGrid.toKey(c.q, c.r);
        const cl = ws.map.get(k);
        if (cl && !cl.unitId) return { q: c.q, r: c.r };
      }
    }
    return null;
  }

  /**
   * Apply world effects: biome damage, overlays, upkeep, resource decay/regen
   */
  _applyWorldEffects() {
    const ws = this.worldState;
    const scenario = ws.scenario || {};

    // Biome damage to units
    for (const unit of ws.units.values()) {
      if (unit.hp <= 0) continue;
      const cellKey = HexGrid.toKey(unit.pos.q, unit.pos.r);
      const cell = ws.map.get(cellKey);
      if (cell && scenario.biomes && scenario.biomes[cell.biome]) {
        const biome = scenario.biomes[cell.biome];
        if (biome.damagePerTurn) {
          unit.hp -= biome.damagePerTurn;
        }
      }

      // Overlay damage
      if (cell && cell.overlay) {
        const overlayDef = scenario.overlays && scenario.overlays[cell.overlay];
        if (overlayDef && overlayDef.damagePerTurn) {
          unit.hp -= overlayDef.damagePerTurn;
        }
        if (overlayDef && overlayDef.effect && overlayDef.effect.healPerTurn) {
          unit.hp = Math.min(unit.maxHp, unit.hp + overlayDef.effect.healPerTurn);
        }
      }

      // Status effects
      if (unit.statusEffects) {
        for (let i = unit.statusEffects.length - 1; i >= 0; i--) {
          const se = unit.statusEffects[i];
          const seDef = scenario.statusEffects && scenario.statusEffects[se.name];
          if (seDef && seDef.damagePerTurn) {
            // Check immunities
            if (!seDef.damageType || !unit.immunities || !unit.immunities.includes(seDef.damageType)) {
              unit.hp -= seDef.damagePerTurn;
            }
          }
          se.remaining--;
          if (se.remaining <= 0) unit.statusEffects.splice(i, 1);
        }
      }
    }

    // Overlay spreading and duration
    const overlayUpdates = [];
    for (const [key, cell] of ws.map) {
      if (!cell.overlay) continue;
      const overlayDef = scenario.overlays && scenario.overlays[cell.overlay];
      if (!overlayDef) continue;

      // Track duration
      if (!cell._overlayDuration && cell._overlayDuration !== 0) {
        cell._overlayDuration = overlayDef.duration || -1;
      }
      if (cell._overlayDuration > 0) {
        cell._overlayDuration--;
        if (cell._overlayDuration <= 0) {
          cell.overlay = null;
          delete cell._overlayDuration;
          continue;
        }
      }

      // Spreading
      if (overlayDef.spreadChance && Math.random() < overlayDef.spreadChance) {
        const pos = HexGrid.fromKey(key);
        const nbrs = HexGrid.neighbors(pos.q, pos.r);
        for (const n of nbrs) {
          const nk = HexGrid.toKey(n.q, n.r);
          const nCell = ws.map.get(nk);
          if (nCell && !nCell.overlay) {
            overlayUpdates.push({ key: nk, overlay: cell.overlay, duration: overlayDef.duration });
          }
        }
      }
    }
    for (const update of overlayUpdates) {
      const cell = ws.map.get(update.key);
      if (cell) {
        cell.overlay = update.overlay;
        cell._overlayDuration = update.duration || -1;
      }
    }

    // Upkeep — deduct per-unit costs
    for (const player of ws.players.values()) {
      if (!player.alive || player.isObserver) continue;

      for (const unit of ws.units.values()) {
        if (unit.playerId !== player.id || unit.hp <= 0) continue;
        const unitDef = scenario.units && scenario.units[unit.type];
        if (unitDef && unitDef.upkeep) {
          for (const [res, amount] of Object.entries(unitDef.upkeep)) {
            player.resources[res] = (player.resources[res] || 0) - amount;
          }
        }
      }

      // Resource decay
      if (scenario.resources) {
        for (const [resName, resDef] of Object.entries(scenario.resources)) {
          if (resDef.decayRate && player.resources[resName]) {
            player.resources[resName] = Math.max(0, player.resources[resName] - resDef.decayRate);
          }
        }
      }
    }

    // Passive harvest from buildings
    for (const building of ws.buildings.values()) {
      if (building.hp <= 0) continue;
      const bDef = scenario.buildings && scenario.buildings[building.type];
      if (bDef && bDef.passiveHarvest) {
        const player = ws.players.get(building.playerId);
        if (player) {
          for (const [res, amount] of Object.entries(bDef.passiveHarvest)) {
            player.resources[res] = (player.resources[res] || 0) + amount;
            this._capResource(player, res, scenario);
          }
        }
      }
    }

    // Resource regen on map
    if (scenario.resources) {
      for (const cell of ws.map.values()) {
        if (!cell.resource) continue;
        const resDef = scenario.resources[cell.resource.type];
        if (resDef && resDef.regenRate && cell.resource.amount < cell.resource.maxAmount) {
          cell.resource.amount = Math.min(
            cell.resource.maxAmount,
            cell.resource.amount + resDef.regenRate
          );
        }
      }
    }
  }

  /**
   * Apply random scenario events
   */
  _applyRandomEvents() {
    const ws = this.worldState;
    const scenario = ws.scenario || {};
    if (!scenario.events) return;

    for (const [eventName, eventDef] of Object.entries(scenario.events)) {
      if (eventDef.minStep && ws.step < eventDef.minStep) continue;
      if (eventDef.maxPerGame) {
        const count = this._eventCounts[eventName] || 0;
        if (count >= eventDef.maxPerGame) continue;
      }
      if (Math.random() >= (eventDef.chance || 0)) continue;

      // Fire event
      this._eventCounts[eventName] = (this._eventCounts[eventName] || 0) + 1;

      ws._stepEvents.push({
        type: eventName,
        message: eventDef.message || eventName,
        pos: null,
      });

      this.log(`Event: ${eventName} - ${eventDef.message || ''}`);

      // Execute event effect
      if (typeof eventDef.effect === 'function') {
        try {
          const eventAPI = this._createEventAPI(ws, scenario);
          eventDef.effect(eventAPI);
        } catch (err) {
          this.log(`Event ${eventName} error: ${err.message}`);
        }
      }

      if (this.modAPI) this.modAPI._emit('onEventTriggered', eventName);
    }
  }

  /**
   * Create the event effect API (the 'e' object in event effects)
   */
  _createEventAPI(ws, scenario) {
    const self = this;
    return {
      spawnNeutral(type, cell) {
        if (!cell) return;
        const unitDef = scenario.units && scenario.units[type];
        if (!unitDef) return;
        const id = `n${ws.idCounter++}`;
        const neutral = {
          id, type,
          hp: unitDef.hp, maxHp: unitDef.hp,
          attack: unitDef.attack || 0, defense: unitDef.defense || 0,
          range: unitDef.range || 1, speed: unitDef.speed || 1,
          pos: { q: cell.q, r: cell.r },
          visionRange: unitDef.visionRange || 3,
          abilities: unitDef.abilities ? [...unitDef.abilities] : [],
          immunities: unitDef.immunities ? [...unitDef.immunities] : [],
          statusEffects: [],
        };
        ws.neutrals.set(id, neutral);
      },

      spawnNeutralGroup(type, count, cell) {
        const center = cell || this.randomCell();
        if (!center) return;
        this.spawnNeutral(type, center);
        const nbrs = HexGrid.neighbors(center.q, center.r);
        for (let i = 1; i < count && i <= nbrs.length; i++) {
          const nk = HexGrid.toKey(nbrs[i - 1].q, nbrs[i - 1].r);
          if (ws.map.has(nk)) {
            this.spawnNeutral(type, nbrs[i - 1]);
          }
        }
      },

      randomCell(filter) {
        const candidates = [];
        for (const cell of ws.map.values()) {
          if (filter && filter.biome && cell.biome !== filter.biome) continue;
          candidates.push(cell);
        }
        if (candidates.length === 0) return null;
        return candidates[Math.floor(Math.random() * candidates.length)];
      },

      randomCells(count, filter) {
        const candidates = [];
        for (const cell of ws.map.values()) {
          if (filter && filter.biome && cell.biome !== filter.biome) continue;
          candidates.push(cell);
        }
        const result = [];
        for (let i = 0; i < count && candidates.length > 0; i++) {
          const idx = Math.floor(Math.random() * candidates.length);
          result.push(candidates.splice(idx, 1)[0]);
        }
        return result;
      },

      addResource(cell, type, amount) {
        if (!cell) return;
        const key = HexGrid.toKey(cell.q, cell.r);
        const mapCell = ws.map.get(key);
        if (!mapCell) return;
        const resDef = scenario.resources && scenario.resources[type];
        if (mapCell.resource && mapCell.resource.type === type) {
          mapCell.resource.amount = Math.min(
            mapCell.resource.maxAmount,
            mapCell.resource.amount + amount
          );
        } else {
          mapCell.resource = {
            type,
            amount,
            maxAmount: (resDef && resDef.maxDeposit) || amount,
          };
        }
      },

      addOverlay(cell, overlayName, opts) {
        if (!cell) return;
        const key = HexGrid.toKey(cell.q, cell.r);
        const mapCell = ws.map.get(key);
        if (!mapCell) return;
        mapCell.overlay = overlayName;
        mapCell._overlayDuration = (opts && opts.duration) || -1;
      },

      allUnits() {
        const result = [];
        for (const u of ws.units.values()) {
          if (u.hp > 0) result.push(u);
        }
        return result;
      },

      allCells(filter) {
        const result = [];
        for (const cell of ws.map.values()) {
          if (filter && filter.biome && cell.biome !== filter.biome) continue;
          result.push(cell);
        }
        return result;
      },

      applyStatus(unit, effectName) {
        if (!unit.statusEffects) unit.statusEffects = [];
        const seDef = scenario.statusEffects && scenario.statusEffects[effectName];
        unit.statusEffects.push({
          name: effectName,
          remaining: (seDef && seDef.duration) || 3,
        });
      },

      startGlobalEvent(name, opts) {
        ws._globalEvents = ws._globalEvents || {};
        ws._globalEvents[name] = { ...opts, startStep: ws.step };
      },

      broadcast(message) {
        ws._stepEvents.push({ type: 'broadcast', message, pos: null });
      },

      giveAllPlayers(resource, amount) {
        for (const player of ws.players.values()) {
          if (!player.alive || player.isObserver) continue;
          player.resources[resource] = (player.resources[resource] || 0) + amount;
          self._capResource(player, resource, scenario);
        }
      },
    };
  }

  /**
   * Handle dead player respawns
   */
  _handleRespawns() {
    const ws = this.worldState;
    const scenario = ws.scenario || {};
    if (!scenario.respawn || !scenario.respawn.allowed) return;

    for (const player of ws.players.values()) {
      if (player.isObserver) continue;
      if (player.alive) continue;
      if (player.respawnAt && player.respawnAt <= ws.step) {
        // Respawn
        player.alive = true;
        player.respawnAt = null;

        if (scenario.respawn.startFresh) {
          // Reset resources
          player.resources = {};
          if (!scenario.respawn.keepScore) player.score = 0;

          // Apply start condition
          if (scenario.startCondition) {
            const startPos = MapGen.findStartPositions(ws.map, 1, ws.config.mapSize || 50)[0];
            this._applyStartCondition(player, startPos, scenario);
          }
        }

        this.log(`${player.name} respawned`);
        if (this.network) {
          this.network.broadcastAll({
            type: 'game_event',
            data: { message: `${player.name} has respawned`, eventType: 'respawn', pos: null },
          });
        }
      }
    }
  }

  /**
   * Auto-attack from buildings with autoAttack: true
   */
  _autoAttackBuildings() {
    const ws = this.worldState;
    const scenario = ws.scenario || {};

    for (const building of ws.buildings.values()) {
      if (building.hp <= 0) continue;
      const bDef = scenario.buildings && scenario.buildings[building.type];
      if (!bDef || !bDef.autoAttack) continue;

      const range = building.range || (bDef.range || 0);
      const attack = building.attack || (bDef.attack || 0);
      if (!range || !attack) continue;

      // Find nearest enemy in range
      let target = null;
      let targetDist = Infinity;

      for (const unit of ws.units.values()) {
        if (unit.playerId === building.playerId || unit.hp <= 0) continue;
        const d = HexGrid.distance(building.pos, unit.pos);
        if (d <= range && d < targetDist) {
          targetDist = d;
          target = unit;
        }
      }

      if (target) {
        const dmg = Math.max(1, attack - (target.defense || 0));
        target.hp -= dmg;
        target._damagedThisStep = { amount: dmg, source: building.id };
        target._underAttack = building.id;
      }
    }
  }

  /**
   * Apply building auras to nearby units
   */
  _applyAuras() {
    const ws = this.worldState;
    const scenario = ws.scenario || {};

    for (const building of ws.buildings.values()) {
      if (building.hp <= 0 || !building.aura) continue;
      const bDef = scenario.buildings && scenario.buildings[building.type];
      if (!bDef) continue;

      const auraDef = scenario.auras && scenario.auras[building.aura];
      if (!auraDef) continue;

      const radius = bDef.auraRadius || 0;
      const cells = HexGrid.cellsInRadius(building.pos, radius);

      for (const c of cells) {
        const key = HexGrid.toKey(c.q, c.r);
        const cell = ws.map.get(key);
        if (!cell || !cell.unitId) continue;

        const unit = ws.units.get(cell.unitId);
        if (!unit || unit.playerId !== building.playerId || unit.hp <= 0) continue;

        // Apply aura effect
        if (auraDef.effect) {
          if (auraDef.effect.morale && scenario.rules && scenario.rules.moraleSystem) {
            unit.morale = Math.min(100, (unit.morale || 100) + auraDef.effect.morale);
          }
          if (auraDef.effect.expMultiplier) {
            unit._expMultiplier = auraDef.effect.expMultiplier;
          }
        }
      }
    }
  }

  /**
   * Remove dead entities and check player alive status
   */
  _cleanupDead() {
    const ws = this.worldState;
    const scenario = ws.scenario || {};

    // Remove dead units
    for (const [id, unit] of ws.units) {
      if (unit.hp <= 0) {
        const cellKey = HexGrid.toKey(unit.pos.q, unit.pos.r);
        const cell = ws.map.get(cellKey);
        if (cell && cell.unitId === id) cell.unitId = null;
        ws.units.delete(id);
      }
    }

    // Remove dead neutrals
    for (const [id, neutral] of ws.neutrals) {
      if (neutral.hp <= 0) {
        ws.neutrals.delete(id);
      }
    }

    // Remove dead buildings
    for (const [id, building] of ws.buildings) {
      if (building.hp <= 0) {
        const cellKey = HexGrid.toKey(building.pos.q, building.pos.r);
        const cell = ws.map.get(cellKey);
        if (cell && cell.buildingId === id) cell.buildingId = null;
        ws.buildings.delete(id);
        if (this.modAPI) this.modAPI._emit('onBuildingDestroyed', building);
      }
    }

    // Check player alive status
    for (const player of ws.players.values()) {
      if (!player.alive || player.isObserver) continue;

      let hasUnits = false;
      let hasBuildings = false;

      for (const u of ws.units.values()) {
        if (u.playerId === player.id && u.hp > 0) { hasUnits = true; break; }
      }
      for (const b of ws.buildings.values()) {
        if (b.playerId === player.id && b.hp > 0) { hasBuildings = true; break; }
      }

      if (!hasUnits && !hasBuildings) {
        player.alive = false;
        this.log(`${player.name} eliminated`);

        // Set respawn
        if (scenario.respawn && scenario.respawn.allowed) {
          player.respawnAt = ws.step + (scenario.respawn.delay || 10);
        }

        if (this.network) {
          this.network.broadcastAll({
            type: 'player_died',
            data: {
              playerId: player.id, name: player.name,
              respawnAt: player.respawnAt || null,
            },
          });
        }
      }
    }
  }

  /**
   * Check victory condition
   */
  _checkVictory() {
    const ws = this.worldState;
    const config = ws.config || {};
    const scenario = ws.scenario || {};

    const victoryType = (scenario.victoryCondition && scenario.victoryCondition.type) ||
                        config.victoryCondition || 'ffa';

    if (victoryType === 'endless') return;

    const alivePlayers = [];
    for (const player of ws.players.values()) {
      if (player.alive && !player.isObserver) alivePlayers.push(player);
    }

    let winner = null;
    let reason = victoryType;

    switch (victoryType) {
      case 'ffa': {
        // Last player standing (need at least 2 players to have joined)
        const totalPlayers = [...ws.players.values()].filter(p => !p.isObserver).length;
        if (totalPlayers >= 2 && alivePlayers.length <= 1) {
          winner = alivePlayers[0] || null;
        }
        break;
      }

      case 'score': {
        const target = (scenario.victoryCondition && scenario.victoryCondition.target) || 1000;
        for (const p of alivePlayers) {
          if ((p.score || 0) >= target) {
            winner = p;
            break;
          }
        }
        break;
      }

      case 'domination': {
        const percent = (scenario.victoryCondition && scenario.victoryCondition.percent) || 60;
        const totalCells = ws.map.size;

        for (const p of alivePlayers) {
          let ownedCells = 0;
          for (const b of ws.buildings.values()) {
            if (b.playerId === p.id && b.hp > 0) ownedCells++;
          }
          if ((ownedCells / totalCells) * 100 >= percent) {
            winner = p;
            break;
          }
        }
        break;
      }
    }

    if (winner !== undefined && (winner !== null || (victoryType === 'ffa' && alivePlayers.length === 0))) {
      // Only trigger if there are actually players in the game
      const totalPlayers = [...ws.players.values()].filter(p => !p.isObserver).length;
      if (totalPlayers < 2) return;

      this.stop();

      const data = {
        winner: winner ? winner.id : null,
        winnerName: winner ? winner.name : null,
        reason: victoryType,
      };

      this.log(`Game over! Winner: ${data.winnerName || 'none'} (${reason})`);

      if (this.network) {
        this.network.broadcastAll({ type: 'game_over', data });
      }

      if (this.modAPI) this.modAPI._emit('onVictory', data);
    }
  }

  /**
   * Apply start condition from scenario for a player
   */
  _applyStartCondition(player, startPos, scenario) {
    if (!scenario.startCondition) return;

    const ws = this.worldState;
    const self = this;

    const api = {
      startPos,
      give(resource, amount) {
        player.resources[resource] = (player.resources[resource] || 0) + amount;
      },
      spawnUnit(type, pos, opts) {
        const unitDef = scenario.units && scenario.units[type];
        if (!unitDef) return;
        const spawnPos = self._findSpawnPos(pos, ws) || pos;
        const unitId = `u${ws.idCounter++}`;
        const newUnit = {
          id: unitId,
          playerId: player.id,
          type,
          hp: unitDef.hp,
          maxHp: unitDef.hp,
          attack: unitDef.attack || 0,
          defense: unitDef.defense || 0,
          range: unitDef.range || 1,
          speed: unitDef.speed || 1,
          pos: { q: spawnPos.q, r: spawnPos.r },
          scriptName: (opts && opts.scriptName) || null,
          vars: {},
          status: 'idle',
          abilities: unitDef.abilities ? [...unitDef.abilities] : [],
          inventory: {},
          morale: 100,
          experience: 0,
          level: 1,
          visionRange: unitDef.visionRange || 3,
          statusEffects: [],
          immunities: unitDef.immunities ? [...unitDef.immunities] : [],
        };
        ws.units.set(unitId, newUnit);
        const cellKey = HexGrid.toKey(spawnPos.q, spawnPos.r);
        const cell = ws.map.get(cellKey);
        if (cell) cell.unitId = unitId;
      },
      buildBuilding(type, pos) {
        const bDef = scenario.buildings && scenario.buildings[type];
        if (!bDef) return;
        const buildingId = `b${ws.idCounter++}`;
        const building = {
          id: buildingId,
          playerId: player.id,
          type,
          hp: bDef.hp || 100,
          maxHp: bDef.hp || 100,
          pos: { q: pos.q, r: pos.r },
          size: bDef.size || 1,
          scriptName: null,
          vars: {},
          level: 1,
          productionQueue: [],
          productionProgress: 0,
          storageCapacity: bDef.storage ? { ...bDef.storage } : {},
          storage: {},
          aura: bDef.aura || null,
          defense: bDef.defense || 0,
          attack: bDef.attack || 0,
          range: bDef.range || 0,
          visionRange: bDef.visionRange || 2,
        };
        ws.buildings.set(buildingId, building);
        const cellKey = HexGrid.toKey(pos.q, pos.r);
        const cell = ws.map.get(cellKey);
        if (cell) cell.buildingId = buildingId;
      },
      nearPos(distance) {
        const ring = HexGrid.ring(startPos, distance);
        for (const c of ring) {
          const key = HexGrid.toKey(c.q, c.r);
          const cell = ws.map.get(key);
          if (cell && !cell.buildingId && !cell.unitId) return { q: c.q, r: c.r };
        }
        return startPos;
      },
    };

    try {
      scenario.startCondition(api);
    } catch (err) {
      this.log(`Start condition error for ${player.name}: ${err.message}`);
    }
  }

  /**
   * Initialize a new player with start conditions
   */
  initPlayer(player, startPos) {
    const scenario = this.worldState.scenario || {};

    // Set resource caps
    if (scenario.resourceCaps) {
      player.resourceCaps = { ...scenario.resourceCaps };
    }

    // Apply start condition
    this._applyStartCondition(player, startPos, scenario);

    // Clear resources around start
    const clearRadius = this.worldState.map._clearAroundStart || 0;
    if (clearRadius > 0) {
      MapGen.clearAroundStart(this.worldState.map, startPos, clearRadius);
    }
  }

  /**
   * Restart the game (reset world state, regenerate map)
   */
  restart() {
    this.stop();
    const ws = this.worldState;

    // Clear state
    ws.step = 0;
    ws.units.clear();
    ws.buildings.clear();
    ws.neutrals.clear();
    ws.trades.clear();
    ws.diplomacy.clear();
    ws.idCounter = 1;
    ws._stepEvents = [];
    this._eventCounts = {};

    // Regenerate map
    if (ws.scenario) {
      ws.map = MapGen.generateMap(ws.scenario, ws.config.mapSize || 50, ws.config.mapSeed);
    }

    // Reset players
    const positions = MapGen.findStartPositions(
      ws.map,
      ws.players.size,
      ws.config.mapSize || 50
    );
    let i = 0;
    for (const player of ws.players.values()) {
      if (player.isObserver) continue;
      player.alive = true;
      player.resources = {};
      player.score = 0;
      player.seenCells = new Set();
      player.logs = [];
      player.respawnAt = null;

      if (positions[i]) {
        this.initPlayer(player, positions[i]);
      }
      i++;
    }

    this.log('Game restarted');
    this._startTime = Date.now();
    this.start();
  }

  /**
   * Add a log entry to the server logs
   */
  log(msg) {
    const entry = {
      level: 'info',
      msg,
      step: this.worldState.step,
      time: new Date().toISOString(),
    };
    this.serverLogs.push(entry);
    // Keep last 500 entries
    if (this.serverLogs.length > 500) {
      this.serverLogs.splice(0, this.serverLogs.length - 500);
    }
    console.log(`[Step ${entry.step}] ${msg}`);
  }

  /**
   * Get server uptime as formatted string
   */
  getUptime() {
    const ms = Date.now() - this._startTime;
    const s = Math.floor(ms / 1000) % 60;
    const m = Math.floor(ms / 60000) % 60;
    const h = Math.floor(ms / 3600000);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
}

module.exports = TurnManager;
