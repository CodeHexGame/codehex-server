/**
 * server.js
 *
 * CodeHex game server entry point.
 * - Loads config.json (or starts setup wizard if missing)
 * - Loads scenario
 * - Generates map
 * - Starts WebSocket server for players (port 8080)
 * - Starts HTTP server for admin panel (port 8081)
 * - Starts game loop
 *
 * Dependencies: all core modules, api/ModAPI.js
 */

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const { loadScenario } = require('./core/ScenarioLoader');
const { generateMap } = require('./core/MapGen');
const TurnManager = require('./core/TurnManager');
const Network = require('./core/Network');
const { serveAdminUI } = require('./core/AdminUI');
const { loadMods } = require('./core/ModLoader');
const ModAPI = require('./api/ModAPI');

const CONFIG_PATH = path.join(process.cwd(), 'config.json');

const DEFAULT_CONFIG = {
  port: 8080,
  adminPort: 8081,
  mapSize: 50,
  mapSeed: null,
  maxPlayers: 8,
  stepInterval: 5,
  fogOfWar: true,
  fogRadius: 4,
  victoryCondition: 'ffa',
  scenario: 'castle',
  modsDir: './mods',
  adminPassword: '',
};

/**
 * Load config from file or return null if not found
 */
function loadConfig() {
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
      return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
    } catch (err) {
      console.error('Error reading config.json:', err.message);
      return null;
    }
  }
  return null;
}

/**
 * Start the game with given config
 */
function startGame(config) {
  console.log('');
  console.log('=== CodeHex Server ===');
  console.log('');

  // Load scenario
  let scenario;
  try {
    scenario = loadScenario(config.scenario);
    console.log(`Scenario: ${config.scenario} loaded`);
  } catch (err) {
    console.error(`Failed to load scenario "${config.scenario}": ${err.message}`);
    process.exit(1);
  }

  // Generate map
  const map = generateMap(scenario, config.mapSize, config.mapSeed);
  console.log(`Map generated: ${map.size} cells (radius ${config.mapSize})`);

  // Initialize world state
  const worldState = {
    step: 0,
    config,
    scenario,
    map,
    players: new Map(),
    units: new Map(),
    buildings: new Map(),
    neutrals: new Map(),
    trades: new Map(),
    diplomacy: new Map(),
    idCounter: 1,
    _stepEvents: [],
  };

  // Create TurnManager
  const turnManager = new TurnManager(worldState);

  // Create ModAPI and load mods
  const modAPI = new ModAPI(worldState);
  turnManager.modAPI = modAPI;

  const modsDir = path.resolve(config.modsDir || './mods');
  const mods = loadMods(modsDir, modAPI);
  console.log(`Mods: ${mods.filter(m => m.status === 'loaded').length} loaded`);

  // Create HTTP server for WebSocket
  const gameHttpServer = http.createServer();
  const network = new Network(gameHttpServer, turnManager, worldState);

  gameHttpServer.listen(config.port, () => {
    console.log(`CodeHex listening on port ${config.port}`);
  });

  // Create HTTP server for admin panel
  const adminServer = http.createServer();
  serveAdminUI(adminServer, worldState, turnManager, config);

  adminServer.listen(config.adminPort, () => {
    console.log(`Admin panel: http://localhost:${config.adminPort}/admin`);
  });

  // Start game loop
  turnManager.start();

  console.log('');
  console.log('Server ready. Waiting for players...');

  // Handle graceful shutdown
  process.on('SIGINT', () => {
    console.log('\nShutting down...');
    turnManager.stop();
    network.close();
    adminServer.close();
    gameHttpServer.close();
    process.exit(0);
  });

  process.on('SIGTERM', () => {
    turnManager.stop();
    network.close();
    adminServer.close();
    gameHttpServer.close();
    process.exit(0);
  });
}

/**
 * Start setup wizard mode (no config.json)
 */
function startSetupWizard() {
  console.log('');
  console.log('=== CodeHex Server Setup ===');
  console.log('');
  console.log('No config.json found. Starting setup wizard...');

  const config = { ...DEFAULT_CONFIG };

  // Minimal world state for setup mode
  const worldState = {
    step: 0,
    config,
    scenario: null,
    map: new Map(),
    players: new Map(),
    units: new Map(),
    buildings: new Map(),
    neutrals: new Map(),
    trades: new Map(),
    diplomacy: new Map(),
    idCounter: 1,
    _stepEvents: [],
  };

  const turnManager = new TurnManager(worldState);

  const adminServer = http.createServer();
  serveAdminUI(adminServer, worldState, turnManager, config);

  // When setup completes, start the actual game
  config._onSetupComplete = (newConfig) => {
    console.log('Setup complete! Starting game...');

    // Close setup server
    adminServer.close(() => {
      // Reload config and start game
      const finalConfig = loadConfig() || { ...DEFAULT_CONFIG, ...newConfig };
      startGame(finalConfig);
    });
  };

  const setupPort = config.adminPort || 8081;
  adminServer.listen(setupPort, () => {
    console.log(`Setup wizard: http://localhost:${setupPort}/setup`);
    console.log('');
    console.log('Open the URL above in your browser to configure the server.');
  });
}

// Main entry
const config = loadConfig();
if (config) {
  startGame(config);
} else {
  startSetupWizard();
}
