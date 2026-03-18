/**
 * core/Network.js
 *
 * WebSocket server handling player connections, message routing,
 * and the full client-server protocol (join, rejoin, scripts, chat, etc.).
 * Uses the 'ws' library on port from config (default 8080).
 *
 * Dependencies: ws, core/HexGrid.js, core/MapGen.js
 */

'use strict';

const WebSocket = require('ws');
const crypto = require('crypto');
const HexGrid = require('./HexGrid');
const MapGen = require('./MapGen');

class Network {
  /**
   * @param {Object} server - HTTP server or port number for WebSocket
   * @param {TurnManager} turnManager
   * @param {Object} worldState
   */
  constructor(server, turnManager, worldState) {
    this.turnManager = turnManager;
    this.worldState = worldState;
    this.clients = new Map(); // playerId -> WebSocket
    this.observerClients = new Map(); // playerId -> WebSocket

    // Create WebSocket server
    if (typeof server === 'number') {
      this.wss = new WebSocket.Server({ port: server });
    } else {
      this.wss = new WebSocket.Server({ server });
    }

    // Link back to TurnManager
    turnManager.network = this;

    this.wss.on('connection', (ws) => this._onConnection(ws));

    this._pingInterval = setInterval(() => {
      this.wss.clients.forEach(ws => {
        if (ws.isAlive === false) return ws.terminate();
        ws.isAlive = false;
        ws.ping();
      });
    }, 30000);
  }

  /**
   * Handle new WebSocket connection
   */
  _onConnection(ws) {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch (e) {
        this._sendWs(ws, { type: 'error', data: { message: 'Invalid JSON' } });
        return;
      }

      this._handleMessage(ws, msg);
    });

    ws.on('close', () => {
      this._onDisconnect(ws);
    });

    ws.on('error', () => {
      this._onDisconnect(ws);
    });
  }

  /**
   * Route incoming messages by type
   */
  _handleMessage(ws, msg) {
    const { type, data } = msg;
    if (!type || !data) {
      this._sendWs(ws, { type: 'error', data: { message: 'Missing type or data' } });
      return;
    }

    switch (type) {
      case 'join_game': return this._handleJoin(ws, data);
      case 'rejoin': return this._handleRejoin(ws, data);
      case 'join_observer': return this._handleJoinObserver(ws, data);
      case 'save_script': return this._handleSaveScript(ws, data);
      case 'delete_script': return this._handleDeleteScript(ws, data);
      case 'get_scripts': return this._handleGetScripts(ws, data);
      case 'set_script': return this._handleSetScript(ws, data);
      case 'chat': return this._handleChat(ws, data);
      case 'ping': return this._handlePing(ws);
      default:
        this._sendWs(ws, { type: 'error', data: { message: `Unknown message type: ${type}` } });
    }
  }

  /**
   * Handle join_game
   */
  _handleJoin(ws, data) {
    const wState = this.worldState;
    const config = wState.config || {};
    const scenario = wState.scenario || {};

    // Check max players
    const playerCount = [...wState.players.values()].filter(p => !p.isObserver).length;
    if (playerCount >= (config.maxPlayers || 8)) {
      this._sendWs(ws, { type: 'error', data: { message: 'Game is full' } });
      return;
    }

    const playerId = `p${wState.idCounter++}`;
    const token = crypto.randomUUID();
    const name = (data.name || 'Player').substring(0, 32);

    const player = {
      id: playerId,
      name,
      token,
      connected: true,
      scripts: {},
      resources: {},
      resourceCaps: {},
      logs: [],
      seenCells: new Set(),
      score: 0,
      team: null,
      isObserver: false,
      alive: true,
      respawnAt: null,
    };

    wState.players.set(playerId, player);
    ws._playerId = playerId;
    this.clients.set(playerId, ws);

    // Initialize player with start conditions
    const positions = MapGen.findStartPositions(wState.map, playerCount + 1, config.mapSize || 50);
    const startPos = positions[positions.length - 1] || { q: 0, r: 0 };
    this.turnManager.initPlayer(player, startPos);

    // Build welcome message
    const playersInGame = [];
    for (const p of wState.players.values()) {
      if (!p.isObserver && p.id !== playerId) {
        playersInGame.push(p.name);
      }
    }

    this._sendWs(ws, {
      type: 'welcome',
      data: {
        playerId,
        token,
        scenarioPublic: scenario.scenarioPublic || {},
        config: {
          mapSize: config.mapSize || 50,
          fogRadius: config.fogRadius || 4,
          stepInterval: config.stepInterval || 5,
          maxPlayers: config.maxPlayers || 8,
          fogOfWar: config.fogOfWar !== false,
          victoryCondition: config.victoryCondition || 'ffa',
        },
        playersInGame,
      },
    });

    this.turnManager.log(`${name} joined the game`);

    // Notify others
    this.broadcastAll({
      type: 'game_event',
      data: { message: `${name} joined the game`, eventType: 'player_join', pos: null },
    });

    if (this.turnManager.modAPI) {
      this.turnManager.modAPI._emit('onPlayerJoin', player);
    }
  }

  /**
   * Handle rejoin (reconnect with token)
   */
  _handleRejoin(ws, data) {
    const { playerId, token } = data;
    const player = this.worldState.players.get(playerId);

    if (!player || player.token !== token) {
      this._sendWs(ws, { type: 'error', data: { message: 'Invalid credentials' } });
      return;
    }

    player.connected = true;
    ws._playerId = playerId;

    if (player.isObserver) {
      this.observerClients.set(playerId, ws);
    } else {
      this.clients.set(playerId, ws);
    }

    const scenario = this.worldState.scenario || {};
    const config = this.worldState.config || {};

    const playersInGame = [];
    for (const p of this.worldState.players.values()) {
      if (!p.isObserver && p.id !== playerId) {
        playersInGame.push(p.name);
      }
    }

    this._sendWs(ws, {
      type: 'welcome',
      data: {
        playerId,
        token,
        scenarioPublic: scenario.scenarioPublic || {},
        config: {
          mapSize: config.mapSize || 50,
          fogRadius: config.fogRadius || 4,
          stepInterval: config.stepInterval || 5,
          maxPlayers: config.maxPlayers || 8,
          fogOfWar: config.fogOfWar !== false,
          victoryCondition: config.victoryCondition || 'ffa',
        },
        playersInGame,
      },
    });

    this.turnManager.log(`${player.name} reconnected`);
  }

  /**
   * Handle observer join
   */
  _handleJoinObserver(ws, data) {
    const scenario = this.worldState.scenario || {};
    if (scenario.observers && !scenario.observers.allowed) {
      this._sendWs(ws, { type: 'error', data: { message: 'Observers not allowed' } });
      return;
    }

    const maxObs = (scenario.observers && scenario.observers.maxCount) || 10;
    if (this.observerClients.size >= maxObs) {
      this._sendWs(ws, { type: 'error', data: { message: 'Observer slots full' } });
      return;
    }

    const wState = this.worldState;
    const config = wState.config || {};
    const playerId = `obs${wState.idCounter++}`;
    const token = crypto.randomUUID();
    const name = (data.name || 'Observer').substring(0, 32);

    const player = {
      id: playerId, name, token,
      connected: true, scripts: {},
      resources: {}, resourceCaps: {},
      logs: [], seenCells: new Set(),
      score: 0, team: null,
      isObserver: true, alive: false,
      respawnAt: null,
    };

    wState.players.set(playerId, player);
    ws._playerId = playerId;
    this.observerClients.set(playerId, ws);

    this._sendWs(ws, {
      type: 'welcome',
      data: {
        playerId, token,
        scenarioPublic: scenario.scenarioPublic || {},
        config: {
          mapSize: config.mapSize || 50,
          fogRadius: config.fogRadius || 4,
          stepInterval: config.stepInterval || 5,
          maxPlayers: config.maxPlayers || 8,
        },
        playersInGame: [...wState.players.values()]
          .filter(p => !p.isObserver)
          .map(p => p.name),
      },
    });

    this.turnManager.log(`Observer ${name} connected`);
  }

  /**
   * Handle save_script
   */
  _handleSaveScript(ws, data) {
    const player = this._getPlayer(ws);
    if (!player) return;

    const name = (data.name || '').substring(0, 64);
    const code = (data.code || '').substring(0, 50000); // 50KB limit

    if (!name) {
      this._sendWs(ws, { type: 'error', data: { message: 'Script name required' } });
      return;
    }

    player.scripts[name] = code;
    this._sendWs(ws, { type: 'script_saved', data: { name } });
  }

  /**
   * Handle delete_script
   */
  _handleDeleteScript(ws, data) {
    const player = this._getPlayer(ws);
    if (!player) return;

    const name = data.name;
    if (name && player.scripts[name]) {
      delete player.scripts[name];

      // Clear references from entities
      for (const unit of this.worldState.units.values()) {
        if (unit.playerId === player.id && unit.scriptName === name) {
          unit.scriptName = null;
        }
      }
      for (const building of this.worldState.buildings.values()) {
        if (building.playerId === player.id && building.scriptName === name) {
          building.scriptName = null;
        }
      }
    }

    this._sendWs(ws, { type: 'script_saved', data: { name } });
  }

  /**
   * Handle get_scripts
   */
  _handleGetScripts(ws) {
    const player = this._getPlayer(ws);
    if (!player) return;

    this._sendWs(ws, {
      type: 'scripts_list',
      data: { scripts: { ...player.scripts } },
    });
  }

  /**
   * Handle set_script (assign script to entity)
   */
  _handleSetScript(ws, data) {
    const player = this._getPlayer(ws);
    if (!player) return;

    const { entityId, scriptName } = data;
    const entity = this.worldState.units.get(entityId) ||
                   this.worldState.buildings.get(entityId);

    if (entity && entity.playerId === player.id) {
      entity.scriptName = scriptName || null;
    }
  }

  /**
   * Handle chat message
   */
  _handleChat(ws, data) {
    const player = this._getPlayer(ws);
    if (!player) return;

    const message = (data.message || '').substring(0, 500);
    this.broadcastAll({
      type: 'chat',
      data: { from: player.id, name: player.name, message },
    });
  }

  /**
   * Handle ping
   */
  _handlePing(ws) {
    this._sendWs(ws, {
      type: 'pong',
      data: { step: this.worldState.step },
    });
  }

  /**
   * Handle disconnection
   */
  _onDisconnect(ws) {
    const playerId = ws._playerId;
    if (!playerId) return;

    const player = this.worldState.players.get(playerId);
    if (player) {
      player.connected = false;
      this.turnManager.log(`${player.name} disconnected`);
      if (this.turnManager.modAPI) {
        this.turnManager.modAPI._emit('onPlayerLeave', player);
      }
    }

    this.clients.delete(playerId);
    this.observerClients.delete(playerId);
  }

  /**
   * Get player from WebSocket
   */
  _getPlayer(ws) {
    const id = ws._playerId;
    if (!id) {
      this._sendWs(ws, { type: 'error', data: { message: 'Not authenticated' } });
      return null;
    }
    return this.worldState.players.get(id) || null;
  }

  /**
   * Send message to a specific player
   */
  send(playerId, message) {
    const ws = this.clients.get(playerId) || this.observerClients.get(playerId);
    if (ws && ws.readyState === WebSocket.OPEN) {
      this._sendWs(ws, message);
    }
  }

  /**
   * Broadcast message to all connected clients
   */
  broadcastAll(message) {
    const json = JSON.stringify(message);
    for (const ws of this.clients.values()) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(json);
      }
    }
    for (const ws of this.observerClients.values()) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(json);
      }
    }
  }

  /**
   * Broadcast to players in a specific team
   */
  broadcastTeam(teamId, message) {
    const json = JSON.stringify(message);
    for (const [playerId, ws] of this.clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const player = this.worldState.players.get(playerId);
      if (player && player.team === teamId) {
        ws.send(json);
      }
    }
  }

  /**
   * Kick a player
   */
  kick(playerId) {
    const ws = this.clients.get(playerId) || this.observerClients.get(playerId);
    const player = this.worldState.players.get(playerId);

    if (ws) {
      this._sendWs(ws, { type: 'error', data: { message: 'Kicked by admin' } });
      ws.close();
    }

    if (player) {
      player.connected = false;
      player.alive = false;
      this.turnManager.log(`${player.name} kicked by admin`);
    }

    this.clients.delete(playerId);
    this.observerClients.delete(playerId);
  }

  /**
   * Send JSON message through WebSocket
   */
  _sendWs(ws, message) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message));
    }
  }

  /**
   * Close the WebSocket server
   */
  close() {
    clearInterval(this._pingInterval);
    this.wss.close();
  }
}

module.exports = Network;
