/**
 * Home Assistant bridge
 *
 * Home Assistant opens an authenticated SSE connection per session and gets
 * the monitoring state pushed. The baby's phone does the sound detection and
 * reports via /api/signal, so no receiver page has to be open.
 *
 * Disabled unless HA_TOKEN is set.
 */

const crypto = require('crypto');
const { parseJsonBody, sendJson } = require('./utils');
const { getAllSessions, hasSender } = require('./session-manager');
const { getBattery } = require('./battery');
const { sendSSE, sendToSender, setupSSE } = require('./sse-manager');

const TICK_MS = 1000;
const KEEPALIVE_MS = 15000;
// The sender reports every 10s. A locked phone can keep its TCP connection
// open for a long time, so silence counts as "lost" as well.
const SENDER_TIMEOUT_MS = 30000;
const NOISE_HOLD_MS = 10000;
const MIN_TOKEN_LENGTH = 16;

// sessionName -> bridge. Only exists while Home Assistant is connected.
const bridges = new Map();

function digest(value) {
    return crypto.createHash('sha256').update(value).digest();
}

function isAuthorized(req, token) {
    const match = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    return Boolean(match) && crypto.timingSafeEqual(digest(match[1]), digest(token));
}

function clampNumber(value, min, max, fallback) {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function publicState(bridge) {
    const battery = getBattery(bridge.sessionName);
    return {
        type: 'state',
        status: bridge.status,
        noise: bridge.status === 'active' && Date.now() < bridge.noiseUntil,
        level: bridge.status === 'active' ? bridge.level : null,
        // Without the age, which would change with every tick
        battery: battery && { level: battery.level, charging: battery.charging }
    };
}

function publish(bridge, force = false) {
    const state = publicState(bridge);
    const serialized = JSON.stringify(state);
    if (!force && serialized === bridge.lastSent) return;
    bridge.lastSent = serialized;
    bridge.clients.forEach((res) => sendSSE(res, state));
}

function sendConfig(sessionName, bridge) {
    if (hasSender(sessionName)) {
        sendToSender(sessionName, { type: 'noise-config', ...bridge.config });
    }
}

function tick(sessionName, bridge) {
    const session = getAllSessions().get(sessionName);
    const senderId = session && session.senderRes ? session.sender : null;

    if (senderId !== bridge.senderId) {
        bridge.senderId = senderId;
        if (senderId) sendConfig(sessionName, bridge);
    }

    const alive = senderId && Date.now() - bridge.lastReport < SENDER_TIMEOUT_MS;
    if (bridge.status === 'active' && !alive) {
        bridge.status = 'lost';
    }
    publish(bridge);
}

/**
 * Answers the request itself if access is denied.
 * @returns {boolean} Whether the request may continue
 */
function checkAccess(req, res) {
    const token = process.env.HA_TOKEN || '';
    if (token.length < MIN_TOKEN_LENGTH) {
        sendJson(res, { error: 'Home Assistant bridge disabled' }, 503);
        return false;
    }
    if (!isAuthorized(req, token)) {
        sendJson(res, { error: 'Unauthorized' }, 401);
        return false;
    }
    return true;
}

/**
 * POST /api/ha/webrtc/:session - signaling from Home Assistant to the phone
 */
async function handleHomeAssistantWebRTC(req, res, sessionName) {
    if (!checkAccess(req, res)) return;

    let message;
    try {
        message = await parseJsonBody(req);
    } catch (err) {
        return sendJson(res, { error: 'Invalid JSON' }, 400);
    }
    const { event, viewer, sdp, candidate } = message || {};
    if (!viewer || !['offer', 'candidate', 'close'].includes(event)) {
        return sendJson(res, { error: 'Invalid message' }, 400);
    }
    if (!hasSender(sessionName)) {
        return sendJson(res, { error: 'Sender not connected' }, 409);
    }
    sendToSender(sessionName, { type: 'ha-viewer', event, viewer, sdp, candidate });
    sendJson(res, { success: true });
}

/**
 * GET /api/ha/events/:session
 */
function handleHomeAssistantEvents(req, res, sessionName, query) {
    if (!checkAccess(req, res)) return;

    let bridge = bridges.get(sessionName);
    if (!bridge) {
        bridge = {
            sessionName,
            clients: new Set(),
            senderId: null,
            status: 'waiting',
            lastReport: 0,
            noiseUntil: 0,
            level: null,
            lastSent: '',
            config: null,
            timer: null
        };
        bridge.timer = setInterval(() => tick(sessionName, bridge), TICK_MS);
        bridges.set(sessionName, bridge);
        console.log('Home Assistant bridge opened');
    }

    bridge.config = {
        sensitivity: clampNumber(query.sensitivity, 10, 100, 50),
        duration: clampNumber(query.duration, 0.3, 10, 1)
    };

    setupSSE(res);
    bridge.clients.add(res);
    // Forces tick() to (re)send the config, also when only the options changed
    bridge.senderId = null;
    tick(sessionName, bridge);
    sendSSE(res, publicState(bridge));

    const keepalive = setInterval(() => sendSSE(res, { type: 'heartbeat' }), KEEPALIVE_MS);

    res.on('close', () => {
        clearInterval(keepalive);
        bridge.clients.delete(res);
        if (bridge.clients.size === 0) {
            clearInterval(bridge.timer);
            bridges.delete(sessionName);
            console.log('Home Assistant bridge closed');
        }
    });
}

/**
 * Handle reports from the baby's phone.
 * @returns {boolean} Whether the message belongs to this module
 */
function handleHomeAssistantSignal(sessionName, message) {
    if (message.type !== 'noise-report' && message.type !== 'ha-viewer') return false;

    const bridge = bridges.get(sessionName);
    if (!bridge || message.role !== 'sender' || !hasSender(sessionName)) return true;

    if (message.type === 'ha-viewer') {
        const { type, event, viewer, sdp, candidate } = message;
        const forwarded = { type, event, viewer, sdp, candidate, message: message.message };
        bridge.clients.forEach((res) => sendSSE(res, forwarded));
        return true;
    }

    bridge.lastReport = Date.now();
    if (message.active) {
        bridge.status = 'active';
        bridge.level = Math.round(clampNumber(message.level, 0, 100, 0));
        if (message.noise) bridge.noiseUntil = Date.now() + NOISE_HOLD_MS;
    } else if (message.reason === 'stopped' || message.reason === 'auto_shutdown') {
        bridge.status = message.reason;
    } else if (bridge.status === 'active') {
        // Microphone muted or audio suspended by the phone
        bridge.status = 'lost';
    }
    publish(bridge);
    return true;
}

module.exports = {
    handleHomeAssistantEvents,
    handleHomeAssistantSignal,
    handleHomeAssistantWebRTC
};
