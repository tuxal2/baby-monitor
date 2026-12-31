/**
 * Battery level of the baby's phone, kept per session so that a parent's page
 * opened later gets it too.
 *
 * Android, Windows and Linux report it from the page (Battery Status API).
 * Safari has no such API; there a shortcut posts it to /api/battery/:session.
 */

const MAX_AGE_MS = 12 * 60 * 60 * 1000;
const MAX_ENTRIES = 500;

// sessionName -> { level, charging, source, at }
const batteries = new Map();

function parseLevel(value) {
    const level = Math.round(Number.parseFloat(value));
    return level >= 0 && level <= 100 ? level : null;
}

/**
 * @returns {boolean|null} null if unknown
 */
function parseCharging(value) {
    if (value === undefined || value === null || value === '') return null;
    return ['true', '1', 'yes'].includes(String(value).toLowerCase());
}

/**
 * Store a report. Without a level, the page says that it cannot know: that
 * drops what another page reported before, but not the value of a shortcut.
 * @param {string} sessionName
 * @param {object} report - { level, charging }
 * @param {'page'|'shortcut'} source
 */
function setBattery(sessionName, report, source) {
    const level = parseLevel(report.level);
    if (level === null) {
        if (batteries.get(sessionName)?.source === source) batteries.delete(sessionName);
        return;
    }
    // Re-inserting keeps the map ordered by age
    batteries.delete(sessionName);
    batteries.set(sessionName, { level, charging: parseCharging(report.charging), source, at: Date.now() });
    if (batteries.size > MAX_ENTRIES) {
        batteries.delete(batteries.keys().next().value);
    }
}

/**
 * @param {string} sessionName
 * @returns {{level: number, charging: boolean|null, ageMs: number}|null}
 */
function getBattery(sessionName) {
    const battery = batteries.get(sessionName);
    if (!battery) return null;
    const ageMs = Date.now() - battery.at;
    if (ageMs > MAX_AGE_MS) {
        batteries.delete(sessionName);
        return null;
    }
    return { level: battery.level, charging: battery.charging, ageMs };
}

module.exports = { getBattery, parseLevel, setBattery };
