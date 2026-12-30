/**
 * Live view for Home Assistant
 *
 * The Home Assistant frontend sends the offer and this page answers, so media
 * flows directly between the phones. The server only forwards the signaling.
 */

import { createPeerConnection, getMediaConstraints } from './webrtc.js';

const MAX_VIEWERS = 4;
const CONNECT_TIMEOUT_MS = 30000;
const DISCONNECT_GRACE_MS = 10000;

/**
 * @param {object} deps
 * @param {function} deps.sendSignal
 * @param {function} deps.getLocalStream
 * @param {function} deps.getAudioTrack
 * @param {boolean} deps.cameraOnDemand - Open the camera only while someone watches
 * @param {string} deps.quality - 'sd' or 'hd'
 * @param {function} deps.onCameraChange - Called with the on-demand stream, null when it is released
 */
export function createHomeAssistantViewer(deps) {
    const viewers = new Map();
    let cameraPromise = null;

    function openCamera() {
        if (!cameraPromise) {
            const { video } = getMediaConstraints({ video: true, audio: false, quality: deps.quality });
            cameraPromise = navigator.mediaDevices.getUserMedia({ video, audio: false });
            const opened = cameraPromise;
            opened.then(stream => {
                if (cameraPromise === opened) deps.onCameraChange(stream);
            }).catch(() => { cameraPromise = null; });
        }
        return cameraPromise;
    }

    function releaseCamera() {
        if (viewers.size > 0 || !cameraPromise) return;
        const pending = cameraPromise;
        cameraPromise = null;
        deps.onCameraChange(null);
        pending.then(stream => stream.getTracks().forEach(track => track.stop())).catch(() => {});
    }

    async function getVideoTrack() {
        const stream = deps.getLocalStream();
        const live = stream && stream.getVideoTracks().find(track => track.readyState === 'live');
        if (live) return live;
        if (!deps.cameraOnDemand) return null;
        return (await openCamera()).getVideoTracks()[0];
    }

    function close(id) {
        const viewer = viewers.get(id);
        if (!viewer) return;
        viewers.delete(id);
        clearTimeout(viewer.timer);
        viewer.pc.onicecandidate = null;
        viewer.pc.onconnectionstatechange = null;
        viewer.pc.close();
        console.log('Home Assistant viewer closed, remaining:', viewers.size);
        releaseCamera();
    }

    function sendError(id, message) {
        return deps.sendSignal({ type: 'ha-viewer', event: 'error', viewer: id, message });
    }

    async function answer(id, viewer, sdp) {
        const { pc } = viewer;
        await pc.setRemoteDescription({ type: 'offer', sdp });

        const stream = new MediaStream();
        const audioTrack = deps.getAudioTrack();
        if (audioTrack) pc.addTrack(audioTrack, stream);
        try {
            const videoTrack = await getVideoTrack();
            if (videoTrack && viewers.has(id)) pc.addTrack(videoTrack, stream);
        } catch (err) {
            console.warn('Camera not available for Home Assistant:', err.message);
        }
        if (!viewers.has(id)) {
            releaseCamera();
            return;
        }

        await pc.setLocalDescription(await pc.createAnswer());
        await deps.sendSignal({
            type: 'ha-viewer', event: 'answer', viewer: id, sdp: pc.localDescription.sdp
        });
        // Candidates found meanwhile must not overtake the answer
        viewer.answered = true;
        for (const candidate of viewer.outgoing.splice(0)) sendCandidate(id, candidate);
    }

    function sendCandidate(id, candidate) {
        deps.sendSignal({ type: 'ha-viewer', event: 'candidate', viewer: id, candidate });
    }

    function open(id, sdp) {
        close(id);
        if (viewers.size >= MAX_VIEWERS) {
            sendError(id, 'Too many viewers');
            return;
        }
        if (!deps.getLocalStream()) {
            sendError(id, 'The baby\'s phone is not streaming');
            return;
        }

        const pc = createPeerConnection();
        const viewer = { pc, outgoing: [], answered: false, timer: null };
        viewers.set(id, viewer);

        const closeAfter = (ms) => {
            clearTimeout(viewer.timer);
            viewer.timer = setTimeout(() => close(id), ms);
        };
        closeAfter(CONNECT_TIMEOUT_MS);

        pc.onicecandidate = ({ candidate }) => {
            if (!candidate) return;
            const plain = candidate.toJSON();
            if (viewer.answered) sendCandidate(id, plain);
            else viewer.outgoing.push(plain);
        };
        pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'connected') clearTimeout(viewer.timer);
            else if (pc.connectionState === 'disconnected') closeAfter(DISCONNECT_GRACE_MS);
            else if (pc.connectionState === 'failed') close(id);
        };

        // Remote candidates wait for this promise
        viewer.ready = answer(id, viewer, sdp).catch(err => {
            console.error('Home Assistant viewer failed:', err);
            sendError(id, err.message);
            close(id);
        });
    }

    return {
        /**
         * Ask for camera permission while the parent is still at the phone.
         * The camera is switched off again right away.
         */
        async prepare() {
            if (!deps.cameraOnDemand) return;
            try {
                const stream = await navigator.mediaDevices.getUserMedia(
                    getMediaConstraints({ video: true, audio: true, quality: deps.quality })
                );
                stream.getTracks().forEach(track => track.stop());
            } catch (err) {
                console.warn('Camera permission missing:', err.message);
            }
        },
        async handle(message) {
            const id = message.viewer;
            if (message.event === 'offer') {
                open(id, message.sdp);
            } else if (message.event === 'close') {
                close(id);
            } else if (message.event === 'candidate' && message.candidate) {
                const viewer = viewers.get(id);
                if (!viewer) return;
                await viewer.ready;
                if (viewers.get(id) !== viewer) return;
                await viewer.pc.addIceCandidate(message.candidate).catch(err => {
                    console.log('ICE candidate error:', err.message);
                });
            }
        },
        closeAll() {
            [...viewers.keys()].forEach(close);
        }
    };
}
