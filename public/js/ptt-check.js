/**
 * Push-to-talk self check
 *
 * Measures on both phones whether speech really gets through. A silent failure
 * would otherwise be invisible: the signaling works even if no sound is heard.
 */

// Below this the microphone or the connection delivers only silence
const MIN_ENERGY = 1e-7;

function sumStats(report, type) {
    const sum = { packets: 0, energy: 0 };
    report.forEach(entry => {
        if (entry.type !== type || (entry.kind && entry.kind !== 'audio')) return;
        sum.packets += entry.packetsReceived || entry.packetsSent || 0;
        sum.energy += entry.totalAudioEnergy || 0;
    });
    return sum;
}

function difference(before, after) {
    return {
        packets: after.packets - before.packets,
        energy: Number((after.energy - before.energy).toPrecision(3))
    };
}

/**
 * Parent's phone: is the microphone recording and is audio being sent?
 * @param {RTCRtpSender} sender
 */
export async function startOutgoingCheck(sender) {
    const read = async () => {
        const report = await sender.getStats();
        return { rtp: sumStats(report, 'outbound-rtp'), mic: sumStats(report, 'media-source') };
    };
    const before = await read();
    const track = sender.track;
    return async () => {
        const after = await read();
        return {
            sent: difference(before.rtp, after.rtp).packets,
            // The source is recreated for every press, so its total is what counts
            micEnergy: Number(after.mic.energy.toPrecision(3)),
            micMuted: track ? track.muted : null
        };
    };
}

/**
 * Baby's phone: does audio arrive and is it played?
 * Plays through Web Audio if the browser refuses to start the audio element.
 * @param {object} options
 * @param {RTCRtpReceiver} options.receiver
 * @param {HTMLAudioElement} options.element
 * @param {AudioContext|null} options.context
 */
export async function startIncomingCheck({ receiver, element, context }) {
    const read = async () => sumStats(await receiver.getStats(), 'inbound-rtp');
    const before = await read();
    let playError = null;
    let fallback = null;

    element.play().catch(err => { playError = err.name; });

    const timer = setTimeout(() => {
        if (!element.paused || !context || context.state !== 'running') return;
        console.log('PTT: audio element did not start, playing through Web Audio');
        fallback = context.createMediaStreamSource(new MediaStream([receiver.track]));
        fallback.connect(context.destination);
    }, 400);

    return async () => {
        clearTimeout(timer);
        if (fallback) fallback.disconnect();
        const { packets, energy } = difference(before, await read());
        const result = {
            received: packets,
            energy,
            paused: element.paused,
            fallback: Boolean(fallback),
            playError,
            context: context ? context.state : null
        };
        if (packets === 0) result.problem = 'nothing-received';
        else if (energy < MIN_ENERGY) result.problem = 'silence';
        else if (element.paused && !fallback) result.problem = 'playback-blocked';
        else result.problem = null;
        return result;
    };
}
