/**
 * Sound detection on the baby's phone, used for Home Assistant alerts.
 * Runs only after the server sent a configuration (Home Assistant connected).
 *
 * Level formula and sensitivity scale match the receiver (audio-analysis.js).
 */

const SAMPLE_MS = 100;
const REPORT_MS = 10000;
const NOISE_REPORT_MS = 3000;
const LOUD_SHARE = 0.5;
const MUSIC_OFFSET = 20;
// A working microphone always picks up some noise. Only zeros mean it is dead.
const DEAD_MIC_MS = 15000;

/**
 * @param {object} deps
 * @param {function} deps.getAudioContext
 * @param {function} deps.getLocalStream
 * @param {function} deps.isMusicPlaying
 * @param {function} deps.isPttActive
 * @param {function} deps.report - Called with the noise-report payload
 */
export function createNoiseDetector(deps) {
    let config = null;
    let running = false;
    let timer = null;
    let stopReason = null;

    let context = null;
    let track = null;
    let source = null;
    let analyser = null;
    let data = null;
    let waveform = null;
    let lastSignal = 0;

    let samples = [];
    let peak = 0;
    let lastReport = 0;
    let lastNoiseReport = 0;
    let lastActive = null;

    function disconnect() {
        if (source) {
            try { source.disconnect(); } catch (e) {}
        }
        context = track = source = analyser = data = waveform = null;
        samples = [];
    }

    // The stream and the context are replaced when streaming restarts
    function attach() {
        const stream = deps.getLocalStream();
        const nextTrack = stream ? stream.getAudioTracks()[0] : null;
        const nextContext = deps.getAudioContext();

        if (!nextTrack || !nextContext || nextContext.state === 'closed') {
            disconnect();
            return false;
        }
        if (nextTrack !== track || nextContext !== context) {
            disconnect();
            context = nextContext;
            track = nextTrack;
            source = context.createMediaStreamSource(new MediaStream([track]));
            analyser = context.createAnalyser();
            analyser.fftSize = 256;
            analyser.smoothingTimeConstant = 0.3;
            source.connect(analyser);
            data = new Uint8Array(analyser.frequencyBinCount);
            waveform = new Float32Array(analyser.fftSize);
            lastSignal = Date.now();
        }
        if (context.state !== 'running') {
            context.resume().catch(() => {});
            return false;
        }
        analyser.getFloatTimeDomainData(waveform);
        if (waveform.some(value => value !== 0)) lastSignal = Date.now();
        return track.readyState === 'live' && !track.muted && track.enabled &&
            Date.now() - lastSignal < DEAD_MIC_MS;
    }

    function readLevel() {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (const value of data) sum += value * value;
        return Math.min(100, (Math.sqrt(sum / data.length) / 128) * 100);
    }

    function isNoise(level) {
        const base = 100 - config.sensitivity;
        const threshold = deps.isMusicPlaying()
            ? Math.max(base, Math.min(95, base + MUSIC_OFFSET))
            : base;
        const size = Math.max(1, Math.round((config.duration * 1000) / SAMPLE_MS));

        // The parent's own voice from the speaker is not an alert
        if (deps.isPttActive()) {
            samples = [];
            return false;
        }
        samples.push(level > threshold);
        if (samples.length > size) samples = samples.slice(-size);
        return samples.length === size && samples.filter(Boolean).length / size >= LOUD_SHARE;
    }

    function sample() {
        const now = Date.now();
        let active = false;
        let noise = false;
        try {
            active = attach();
            if (active) {
                const level = readLevel();
                peak = Math.max(peak, level);
                noise = isNoise(level) && now - lastNoiseReport >= NOISE_REPORT_MS;
            }
        } catch (err) {
            console.log('Noise detection failed:', err.message);
            disconnect();
            active = false;
        }

        if (noise || active !== lastActive || now - lastReport >= REPORT_MS) {
            if (noise) lastNoiseReport = now;
            lastActive = active;
            lastReport = now;
            deps.report({ active, noise, level: Math.round(peak) });
            peak = 0;
        }
    }

    function update() {
        if (config && running && !timer) {
            lastActive = null;
            lastReport = 0;
            timer = setInterval(sample, SAMPLE_MS);
        } else if ((!config || !running) && timer) {
            clearInterval(timer);
            timer = null;
            disconnect();
        }
    }

    return {
        configure({ sensitivity, duration }) {
            config = { sensitivity: Number(sensitivity), duration: Number(duration) };
            samples = [];
            // Report right away, the server may have been restarted
            lastReport = 0;
            update();
            if (!running && stopReason) {
                deps.report({ active: false, reason: stopReason });
            }
        },
        start() {
            running = true;
            stopReason = null;
            update();
        },
        /** @param {'stopped'|'auto_shutdown'} reason */
        stop(reason) {
            const wasRunning = running;
            running = false;
            stopReason = reason;
            update();
            if (wasRunning && config) deps.report({ active: false, reason });
        }
    };
}
