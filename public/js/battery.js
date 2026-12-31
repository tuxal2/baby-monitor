/**
 * Battery of the baby's phone: reported by the sender, shown to the parents.
 * The Battery Status API exists in Chrome, Edge and other Chromium browsers
 * (Android, Windows, Linux), not in Safari and Firefox. Brave disables it.
 */

const RESEND_MS = 5 * 60 * 1000;
const LOW_LEVEL = 20;
// Values from the page are resent all the time, those of a shortcut are not
const SHOW_AGE_MS = 15 * 60 * 1000;

/**
 * @param {function} report - Receives { level, charging }, level is null if unknown
 * @returns {function} Sends the current state
 */
export function initBatteryReport(report) {
    let battery = null;
    let batterySeen = false;

    function send() {
        if (!battery) {
            report({ level: null });
            return;
        }
        // Browsers describe a computer without a battery as full and charging
        const looksAbsent = battery.level === 1 && battery.charging && battery.chargingTime === 0;
        if (!looksAbsent || /Android/.test(navigator.userAgent)) batterySeen = true;
        report(batterySeen
            ? { level: Math.round(battery.level * 100), charging: battery.charging }
            : { level: null });
    }

    const ready = navigator.getBattery
        ? navigator.getBattery().then((manager) => {
            battery = manager;
            battery.addEventListener('levelchange', send);
            battery.addEventListener('chargingchange', send);
            setInterval(send, RESEND_MS);
        }).catch(err => console.log('Battery status unavailable:', err.message))
        : Promise.resolve();

    return () => ready.then(send);
}

function formatAge(ms) {
    const minutes = Math.floor(ms / 60000);
    return minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} h ago`;
}

/**
 * @param {object} elements - { item, icon, text }
 * @returns {function} Shows { level, charging, ageMs } or hides the display for null
 */
export function initBatteryDisplay({ item, icon, text }) {
    let current = null;

    function render() {
        item.style.display = current ? 'flex' : 'none';
        if (!current) return;
        const { level, charging, reportedAt } = current;
        const low = level <= LOW_LEVEL && !charging;
        const age = Date.now() - reportedAt;
        icon.textContent = charging ? '⚡' : (low ? '🪫' : '🔋');
        text.textContent = `${level}%` + (age >= SHOW_AGE_MS ? ` · ${formatAge(age)}` : '');
        item.classList.toggle('low', low);
        item.title = `Battery of the baby's phone${charging ? ', charging' : ''}`;
    }

    setInterval(render, 30000);

    return (battery) => {
        current = battery ? { ...battery, reportedAt: Date.now() - battery.ageMs } : null;
        render();
    };
}
