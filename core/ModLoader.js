/**
 * core/ModLoader.js
 *
 * Loads mods from the mods directory. Each mod is a .js file
 * that exports a function receiving the ModAPI instance.
 *
 * Dependencies: api/ModAPI.js
 */

'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Load all mods from a directory
 *
 * @param {string} modsDir - Path to mods directory
 * @param {ModAPI} modAPI - The ModAPI instance
 * @returns {Array} Loaded mod descriptors
 */
function loadMods(modsDir, modAPI) {
  const loaded = [];

  if (!fs.existsSync(modsDir)) {
    return loaded;
  }

  const files = fs.readdirSync(modsDir).filter(f => f.endsWith('.js'));

  for (const file of files) {
    const filePath = path.join(modsDir, file);
    try {
      const modFn = require(filePath);
      if (typeof modFn === 'function') {
        modFn(modAPI);
        loaded.push({ name: file, status: 'loaded' });
        console.log(`Mod loaded: ${file}`);
      } else if (modFn && typeof modFn.init === 'function') {
        modFn.init(modAPI);
        loaded.push({ name: file, status: 'loaded' });
        console.log(`Mod loaded: ${file}`);
      } else {
        loaded.push({ name: file, status: 'skipped', reason: 'No function export' });
        console.warn(`Mod skipped: ${file} — does not export a function`);
      }
    } catch (err) {
      loaded.push({ name: file, status: 'error', reason: err.message });
      console.error(`Mod error: ${file} — ${err.message}`);
    }
  }

  return loaded;
}

module.exports = { loadMods };
