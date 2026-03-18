/**
 * core/AdminUI.js
 *
 * Serves the admin panel HTML, setup wizard, and HTTP API routes
 * for server management. Also serves scenario static assets
 * (sprites, audio) and handles config read/write.
 *
 * Runs on a separate HTTP port (default 8081).
 *
 * Dependencies: core/ScenarioLoader.js (for listing scenarios)
 */

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { listScenarios } = require('./ScenarioLoader');

const MIME_TYPES = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

/**
 * Serve the admin UI and API routes
 *
 * @param {http.Server} httpServer - The HTTP server instance
 * @param {Object} worldState
 * @param {TurnManager} turnManager
 * @param {Object} config
 */
function serveAdminUI(httpServer, worldState, turnManager, config) {
  const adminPassword = config.adminPassword || '';

  httpServer.on('request', (req, res) => {
    // CORS headers for admin API
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url, `http://${req.headers.host}`);
    const pathname = url.pathname;

    // Basic auth check for admin routes
    if ((pathname.startsWith('/admin') || pathname.startsWith('/api/')) && adminPassword) {
      if (!checkAuth(req, adminPassword)) {
        res.writeHead(401, {
          'WWW-Authenticate': 'Basic realm="CodeHex Admin"',
          'Content-Type': 'text/plain',
        });
        res.end('Unauthorized');
        return;
      }
    }

    // Route
    if (pathname === '/admin' || pathname === '/admin/') {
      serveAdminPanel(res);
    } else if (pathname === '/setup' || pathname === '/setup/') {
      serveSetupWizard(res);
    } else if (pathname.startsWith('/api/')) {
      handleAPI(req, res, pathname, worldState, turnManager, config);
    } else if (pathname.startsWith('/scenarios/')) {
      serveStaticFile(res, pathname);
    } else if (pathname === '/') {
      // Redirect to admin or setup
      const configPath = path.join(process.cwd(), 'config.json');
      if (fs.existsSync(configPath)) {
        res.writeHead(302, { Location: '/admin' });
      } else {
        res.writeHead(302, { Location: '/setup' });
      }
      res.end();
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found');
    }
  });
}

/**
 * Check Basic Auth credentials
 */
function checkAuth(req, password) {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Basic ')) return false;
  const decoded = Buffer.from(auth.slice(6), 'base64').toString();
  const [, pwd] = decoded.split(':');
  return pwd === password;
}

/**
 * Serve the admin panel HTML file
 */
function serveAdminPanel(res) {
  const panelPath = path.join(process.cwd(), 'admin', 'panel.html');
  if (fs.existsSync(panelPath)) {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(fs.readFileSync(panelPath, 'utf8'));
  } else {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<html><body><h1>Admin panel not found</h1><p>Place panel.html in admin/ directory</p></body></html>');
  }
}

/**
 * Serve the setup wizard HTML
 */
function serveSetupWizard(res) {
  const scenarios = listScenarios();
  const html = buildSetupHTML(scenarios);
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(html);
}

/**
 * Serve static files (scenario assets)
 */
function serveStaticFile(res, pathname) {
  // Prevent path traversal
  const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(process.cwd(), safePath);

  if (!filePath.startsWith(path.join(process.cwd(), 'scenarios'))) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';

  res.writeHead(200, { 'Content-Type': mime });
  fs.createReadStream(filePath).pipe(res);
}

/**
 * Handle API routes
 */
function handleAPI(req, res, pathname, worldState, turnManager, config) {
  const sendJSON = (data, status) => {
    res.writeHead(status || 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };

  const readBody = () => new Promise((resolve) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try { resolve(JSON.parse(body)); }
      catch { resolve({}); }
    });
  });

  // GET routes
  if (req.method === 'GET') {
    switch (pathname) {
      case '/api/status': {
        const playerCount = [...worldState.players.values()].filter(p => !p.isObserver).length;
        sendJSON({
          step: worldState.step,
          players: playerCount,
          maxPlayers: config.maxPlayers || 8,
          uptime: turnManager.getUptime(),
          scenario: config.scenario || 'unknown',
          running: turnManager.running,
          paused: turnManager.paused,
          mapSize: config.mapSize || 50,
          stepInterval: turnManager.stepInterval,
        });
        return;
      }

      case '/api/players': {
        const players = [];
        for (const p of worldState.players.values()) {
          if (p.isObserver) continue;
          let unitCount = 0;
          let buildingCount = 0;
          for (const u of worldState.units.values()) {
            if (u.playerId === p.id && u.hp > 0) unitCount++;
          }
          for (const b of worldState.buildings.values()) {
            if (b.playerId === p.id && b.hp > 0) buildingCount++;
          }
          players.push({
            id: p.id,
            name: p.name,
            connected: p.connected,
            alive: p.alive,
            score: p.score || 0,
            units: unitCount,
            buildings: buildingCount,
            resources: p.resources || {},
          });
        }
        sendJSON(players);
        return;
      }

      case '/api/config': {
        sendJSON(config);
        return;
      }

      case '/api/logs': {
        sendJSON(turnManager.serverLogs.slice(-100));
        return;
      }

      case '/api/scenarios': {
        sendJSON(listScenarios());
        return;
      }

      default:
        sendJSON({ error: 'Unknown endpoint' }, 404);
        return;
    }
  }

  // POST routes
  if (req.method === 'POST') {
    readBody().then(body => {
      switch (pathname) {
        case '/api/pause':
          turnManager.pause();
          sendJSON({ ok: true });
          break;

        case '/api/resume':
          turnManager.resume();
          sendJSON({ ok: true });
          break;

        case '/api/step':
          turnManager.step();
          sendJSON({ ok: true, step: worldState.step });
          break;

        case '/api/speed':
          if (body.interval) {
            turnManager.setSpeed(Number(body.interval));
          }
          sendJSON({ ok: true, interval: turnManager.stepInterval });
          break;

        case '/api/broadcast':
          if (body.message && turnManager.network) {
            turnManager.network.broadcastAll({
              type: 'chat',
              data: { from: 'server', name: 'Server', message: body.message },
            });
            turnManager.log(`Broadcast: ${body.message}`);
          }
          sendJSON({ ok: true });
          break;

        case '/api/kick':
          if (body.playerId && turnManager.network) {
            turnManager.network.kick(body.playerId);
          }
          sendJSON({ ok: true });
          break;

        case '/api/restart':
          turnManager.restart();
          sendJSON({ ok: true });
          break;

        case '/api/config': {
          // Save config to file
          const configPath = path.join(process.cwd(), 'config.json');
          const newConfig = { ...config, ...body };
          fs.writeFileSync(configPath, JSON.stringify(newConfig, null, 2));
          // Update in-memory config
          Object.assign(config, newConfig);
          turnManager.log('Config updated (applies on next restart)');
          sendJSON({ ok: true });
          break;
        }

        case '/api/setup': {
          // Setup wizard — save config and signal to start game
          const configPath = path.join(process.cwd(), 'config.json');
          const newConfig = {
            port: Number(body.port) || 8080,
            adminPort: Number(body.adminPort) || 8081,
            mapSize: Number(body.mapSize) || 50,
            mapSeed: body.mapSeed || null,
            maxPlayers: Number(body.maxPlayers) || 8,
            stepInterval: Number(body.stepInterval) || 5,
            fogOfWar: body.fogOfWar !== false,
            fogRadius: Number(body.fogRadius) || 4,
            victoryCondition: body.victoryCondition || 'ffa',
            scenario: body.scenario || 'castle',
            modsDir: './mods',
            adminPassword: body.adminPassword || '',
          };
          fs.writeFileSync(configPath, JSON.stringify(newConfig, null, 2));
          Object.assign(config, newConfig);
          turnManager.log('Config created via setup wizard');

          // Signal that setup is complete — server.js will start the game
          if (typeof config._onSetupComplete === 'function') {
            config._onSetupComplete(newConfig);
          }

          sendJSON({ ok: true, redirect: '/admin' });
          break;
        }

        default:
          sendJSON({ error: 'Unknown endpoint' }, 404);
      }
    });
    return;
  }

  sendJSON({ error: 'Method not allowed' }, 405);
}

/**
 * Build the setup wizard HTML page
 */
function buildSetupHTML(scenarios) {
  const scenarioOptions = scenarios.map(s =>
    `<option value="${s}">${s}</option>`
  ).join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>CodeHex Server Setup</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
    background: #1a1a2e; color: #e0e0e0;
    display: flex; justify-content: center; align-items: center;
    min-height: 100vh; padding: 20px;
  }
  .setup-card {
    background: #16213e; border-radius: 12px; padding: 40px;
    max-width: 520px; width: 100%; box-shadow: 0 8px 32px rgba(0,0,0,0.4);
  }
  h1 { color: #e94560; margin-bottom: 8px; font-size: 24px; }
  .subtitle { color: #888; margin-bottom: 30px; }
  .field { margin-bottom: 20px; }
  label { display: block; margin-bottom: 6px; font-weight: 600; color: #ccc; font-size: 14px; }
  input, select {
    width: 100%; padding: 10px 14px; border-radius: 6px; border: 1px solid #333;
    background: #0f3460; color: #e0e0e0; font-size: 14px; outline: none;
  }
  input:focus, select:focus { border-color: #e94560; }
  .row { display: flex; gap: 16px; }
  .row .field { flex: 1; }
  .checkbox-field { display: flex; align-items: center; gap: 10px; }
  .checkbox-field input { width: auto; }
  .hint { font-size: 12px; color: #666; margin-top: 4px; }
  button {
    width: 100%; padding: 14px; border: none; border-radius: 8px;
    background: #e94560; color: white; font-size: 16px; font-weight: 700;
    cursor: pointer; margin-top: 20px; transition: background 0.2s;
  }
  button:hover { background: #c73e54; }
  .connect-info {
    margin-top: 20px; padding: 12px; background: #0f3460;
    border-radius: 6px; font-size: 13px; color: #888; text-align: center;
  }
</style>
</head>
<body>
<div class="setup-card">
  <h1>CodeHex Server Setup</h1>
  <p class="subtitle">Configure your game server</p>

  <div class="field">
    <label>Scenario</label>
    <select id="scenario">${scenarioOptions || '<option value="castle">castle</option>'}</select>
  </div>

  <div class="row">
    <div class="field">
      <label>Map Size (radius)</label>
      <input type="number" id="mapSize" value="50" min="5" max="200">
      <div class="hint">~7500 cells at radius 50</div>
    </div>
    <div class="field">
      <label>Max Players</label>
      <input type="number" id="maxPlayers" value="8" min="2" max="32">
    </div>
  </div>

  <div class="row">
    <div class="field">
      <label>Step Speed (seconds)</label>
      <input type="number" id="stepInterval" value="5" min="1" max="60">
    </div>
    <div class="field">
      <label>Victory</label>
      <select id="victoryCondition">
        <option value="ffa">FFA</option>
        <option value="score">Score</option>
        <option value="domination">Domination</option>
        <option value="endless">Endless</option>
      </select>
    </div>
  </div>

  <div class="row">
    <div class="field">
      <div class="checkbox-field">
        <input type="checkbox" id="fogOfWar" checked>
        <label for="fogOfWar" style="margin:0">Fog of War</label>
      </div>
    </div>
    <div class="field">
      <label>Fog Radius</label>
      <input type="number" id="fogRadius" value="4" min="1" max="20">
    </div>
  </div>

  <div class="row">
    <div class="field">
      <label>Game Port</label>
      <input type="number" id="port" value="8080">
    </div>
    <div class="field">
      <label>Admin Port</label>
      <input type="number" id="adminPort" value="8081">
    </div>
  </div>

  <div class="field">
    <label>Seed (optional)</label>
    <input type="text" id="mapSeed" placeholder="Leave empty for random">
  </div>

  <button onclick="startServer()">Start Server</button>

  <div class="connect-info">
    Players connect to: <strong>ws://YOUR_IP:8080</strong>
  </div>
</div>

<script>
function startServer() {
  const config = {
    scenario: document.getElementById('scenario').value,
    mapSize: parseInt(document.getElementById('mapSize').value),
    maxPlayers: parseInt(document.getElementById('maxPlayers').value),
    stepInterval: parseInt(document.getElementById('stepInterval').value),
    victoryCondition: document.getElementById('victoryCondition').value,
    fogOfWar: document.getElementById('fogOfWar').checked,
    fogRadius: parseInt(document.getElementById('fogRadius').value),
    port: parseInt(document.getElementById('port').value),
    adminPort: parseInt(document.getElementById('adminPort').value),
    mapSeed: document.getElementById('mapSeed').value || null,
  };

  fetch('/api/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  })
  .then(r => r.json())
  .then(data => {
    if (data.ok) {
      window.location.href = '/admin';
    }
  })
  .catch(err => alert('Error: ' + err.message));
}
</script>
</body>
</html>`;
}

module.exports = { serveAdminUI };
