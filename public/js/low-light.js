/**
 * Low-light support, purely visual: never replaces tracks or touches audio.
 * - Sender: lets the camera gather more light (lower frame rate, more exposure)
 * - Receiver: brightens the displayed video
 * Brightness is measured locally on a tiny canvas once per second.
 */

const SAMPLE_INTERVAL_MS = 1000;

// Average brightness on a 0-255 scale
const SENDER_DARK_BELOW = 35;
const RECEIVER_DARK_BELOW = 65;
// Well above both, so the camera's own brightening does not switch it off again
const BRIGHT_ABOVE = 100;
const DARK_SAMPLES_TO_ENTER = 3;
const BRIGHT_SAMPLES_TO_EXIT = 6;

const DISPLAY_TARGET_BRIGHTNESS = 85;
const LOW_LIGHT_FPS = 15;
// Safari offers no exposure setting, so only a longer time per frame helps there
const LOW_LIGHT_FPS_WITHOUT_EXPOSURE = 10;
const EXPOSURE_BOOST_EV = 1;

const MODE_STORAGE_KEY = 'receiver-low-light-mode';
const LIMIT_STORAGE_KEY = 'receiver-low-light-limit';
const CAPTURE_STORAGE_KEY = 'sender-low-light';

function getLiveVideoTrack(video) {
    const track = video.srcObject?.getVideoTracks()[0];
    const hasPicture = track && track.readyState === 'live' && track.enabled && !track.muted
        && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0;
    return hasPicture ? track : null;
}

function createLightMeter() {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 24;
    const context = canvas.getContext('2d', { willReadFrequently: true });

    return (video) => {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        let total = 0;
        for (let i = 0; i < data.length; i += 4) {
            total += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        }
        return total / (data.length / 4);
    };
}

/** Switches only after several consistent samples, so passing shadows or lights are ignored */
function createDarknessDetector(darkBelow) {
    let isDark = false;
    let streak = 0;

    return (brightness) => {
        const contradicts = isDark ? brightness > BRIGHT_ABOVE : brightness < darkBelow;
        streak = contradicts ? streak + 1 : 0;
        if (streak >= (isDark ? BRIGHT_SAMPLES_TO_EXIT : DARK_SAMPLES_TO_ENTER)) {
            isDark = !isDark;
            streak = 0;
        }
        return isDark;
    };
}

/**
 * Work out the camera settings for low light and how to undo them
 * @returns {{candidates: object[], normal: object}} candidates are tried in order
 */
function getCaptureConstraints(track) {
    const capabilities = track.getCapabilities?.() || {};
    const settings = track.getSettings();
    const original = track.getConstraints();
    const candidates = [];
    let normal = original;

    const { frameRate, exposureCompensation } = capabilities;
    const fps = exposureCompensation ? LOW_LIGHT_FPS : LOW_LIGHT_FPS_WITHOUT_EXPOSURE;
    const canSlowDown = frameRate?.min <= fps && settings.frameRate > fps;
    const slowed = canSlowDown
        ? { ...original, frameRate: { ideal: fps, max: fps } }
        : original;

    if (exposureCompensation && settings.exposureMode === 'continuous') {
        const baseline = settings.exposureCompensation ?? 0;
        const boosted = Math.min(exposureCompensation.max, baseline + EXPOSURE_BOOST_EV);
        candidates.push({ ...slowed, advanced: [{ exposureCompensation: boosted }] });
        // Exposure sticks to the camera until it is set back explicitly
        normal = { ...original, advanced: [{ exposureCompensation: baseline }] };
    }
    if (canSlowDown) {
        candidates.push(slowed);
        if (!exposureCompensation && !original.frameRate) {
            // Safari keeps the reduced rate unless another one is requested
            normal = { ...original, frameRate: { ideal: settings.frameRate } };
        }
    }
    return { candidates, normal };
}

/**
 * Let the baby's camera adapt to a dark room
 * @param {HTMLVideoElement} video - Local preview, used for measuring only
 * @param {HTMLInputElement} toggle - Checkbox that enables the adjustment
 */
export function initLowLightCapture(video, toggle) {
    const measure = createLightMeter();
    let track = null;
    let constraints = null;
    let detectDarkness = null;
    let isAdjusted = false;
    let isBusy = false;

    toggle.checked = localStorage.getItem(CAPTURE_STORAGE_KEY) !== 'false';
    toggle.addEventListener('change', () => {
        localStorage.setItem(CAPTURE_STORAGE_KEY, String(toggle.checked));
    });

    async function adjust(shouldAdjust) {
        for (const candidate of shouldAdjust ? constraints.candidates : [constraints.normal]) {
            try {
                await track.applyConstraints(candidate);
                isAdjusted = shouldAdjust;
                console.log('Low-light capture:', shouldAdjust ? 'on' : 'off');
                return;
            } catch (err) {
                console.warn('Low-light camera setting rejected:', err.name);
            }
        }
        if (shouldAdjust) {
            constraints.candidates = []; // This camera cannot do it, stop trying
        }
    }

    setInterval(async () => {
        const currentTrack = getLiveVideoTrack(video);
        if (!currentTrack || isBusy) return;

        if (currentTrack !== track) {
            track = currentTrack;
            constraints = getCaptureConstraints(track);
            detectDarkness = createDarknessDetector(SENDER_DARK_BELOW);
            isAdjusted = false;
        }

        const shouldAdjust = detectDarkness(measure(video)) && toggle.checked;
        if (shouldAdjust === isAdjusted || (shouldAdjust && constraints.candidates.length === 0)) return;

        isBusy = true;
        await adjust(shouldAdjust);
        isBusy = false;
    }, SAMPLE_INTERVAL_MS);
}

/**
 * Brighten dark video on the parent's screen
 * @param {HTMLVideoElement} video
 */
export function initLowLightDisplay(video) {
    const modeSelect = document.getElementById('lowLightMode');
    const limitSlider = document.getElementById('lowLightLimit');
    const limitValue = document.getElementById('lowLightLimitValue');
    const status = document.getElementById('lowLightStatus');

    const measure = createLightMeter();
    let track = null;
    let detectDarkness = null;

    const savedMode = localStorage.getItem(MODE_STORAGE_KEY);
    if (['auto', 'on', 'off'].includes(savedMode)) {
        modeSelect.value = savedMode;
    }
    const savedLimit = localStorage.getItem(LIMIT_STORAGE_KEY);
    if (savedLimit !== null) {
        limitSlider.value = savedLimit;
    }

    function getGain() {
        const currentTrack = getLiveVideoTrack(video);
        if (!currentTrack) return 1;

        if (currentTrack !== track) {
            track = currentTrack;
            detectDarkness = createDarknessDetector(RECEIVER_DARK_BELOW);
        }

        const brightness = measure(video);
        const isDark = detectDarkness(brightness);
        const isActive = modeSelect.value === 'on' || (modeSelect.value === 'auto' && isDark);
        if (!isActive) return 1;

        const wanted = DISPLAY_TARGET_BRIGHTNESS / Math.max(1, brightness);
        return Math.max(1, Math.min(Number(limitSlider.value), wanted));
    }

    function render() {
        const gain = getGain();
        video.style.filter = gain > 1 ? `brightness(${gain.toFixed(2)})` : '';
        limitValue.textContent = `${Number(limitSlider.value)}×`;
        status.textContent = gain > 1
            ? `Brightening the picture ${gain.toFixed(1)}×`
            : 'Picture is not brightened';
    }

    modeSelect.addEventListener('change', () => {
        localStorage.setItem(MODE_STORAGE_KEY, modeSelect.value);
        render();
    });
    limitSlider.addEventListener('input', () => {
        localStorage.setItem(LIMIT_STORAGE_KEY, limitSlider.value);
        render();
    });

    setInterval(render, SAMPLE_INTERVAL_MS);
    render();
}
