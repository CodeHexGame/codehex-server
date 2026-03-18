/**
 * api/ModAPI.js
 *
 * Mod API providing hooks for mods to react to game events.
 * Hooks: onStep, onUnitCreated, onUnitDied, onBuildingCreated,
 *        onBuildingDestroyed, onCommand, onPlayerJoin, onPlayerLeave,
 *        onResourceChanged, onEventTriggered, onVictory.
 *
 * Dependencies: none
 */

'use strict';

class ModAPI {
  constructor(worldState) {
    this.worldState = worldState;
    this._hooks = {};
  }

  /**
   * Register a hook callback
   * @param {string} event - Hook name
   * @param {Function} callback - Handler function
   */
  on(event, callback) {
    if (!this._hooks[event]) this._hooks[event] = [];
    this._hooks[event].push(callback);
  }

  /**
   * Remove a hook callback
   */
  off(event, callback) {
    if (!this._hooks[event]) return;
    this._hooks[event] = this._hooks[event].filter(cb => cb !== callback);
  }

  /**
   * Emit an event to all registered hooks
   * @param {string} event - Hook name
   * @param  {...any} args - Arguments to pass to handlers
   */
  _emit(event, ...args) {
    if (!this._hooks[event]) return;
    for (const cb of this._hooks[event]) {
      try {
        cb(...args);
      } catch (err) {
        console.error(`Mod hook error [${event}]:`, err.message);
      }
    }
  }

  /**
   * Get read-only access to world state for mods
   */
  getWorldState() {
    return this.worldState;
  }

  /**
   * Log a message from a mod
   */
  log(modName, message) {
    console.log(`[Mod: ${modName}] ${message}`);
  }
}

module.exports = ModAPI;
