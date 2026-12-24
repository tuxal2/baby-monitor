/**
 * Video framing for the receiver: rotation, fit/fill and zoom.
 * Purely visual (CSS on the video element); never touches the stream or audio.
 */

const ROTATION_STORAGE_KEY = 'receiver-video-rotation';
const SIZE_STORAGE_KEY = 'receiver-video-size';

const ROTATIONS = [0, 90, 180, 270];

// The size button cycles through these in order
const SIZES = [
    { id: 'fit', label: 'Fit', objectFit: 'contain', zoom: 1 },
    { id: 'fill', label: 'Fill', objectFit: 'cover', zoom: 1 },
    { id: '1.25', label: '1.25×', objectFit: 'cover', zoom: 1.25 },
    { id: '1.5', label: '1.5×', objectFit: 'cover', zoom: 1.5 },
    { id: '2', label: '2×', objectFit: 'cover', zoom: 2 }
];

let video = null;
let container = null;
let rotateBtn = null;
let rotateLabel = null;
let sizeBtn = null;
let sizeLabel = null;
let isLocked = () => false;

let rotation = 0;
let size = SIZES[0];

function applyFraming() {
    const isSideways = rotation === 90 || rotation === 270;

    // A sideways video needs the container's dimensions swapped to fill it
    video.style.width = isSideways ? `${container.clientHeight}px` : '100%';
    video.style.height = isSideways ? `${container.clientWidth}px` : '100%';
    video.style.objectFit = size.objectFit;
    video.style.transform = `translate(-50%, -50%) rotate(${rotation}deg) scale(${size.zoom})`;

    rotateLabel.textContent = `${rotation}°`;
    rotateBtn.setAttribute('aria-label', `Rotate video (currently ${rotation}°)`);
    sizeLabel.textContent = size.label;
    sizeBtn.setAttribute('aria-label', `Change video size (currently ${size.label})`);
}

function nextIn(list, current) {
    return list[(list.indexOf(current) + 1) % list.length];
}

function cycleRotation() {
    if (isLocked()) return;
    rotation = nextIn(ROTATIONS, rotation);
    localStorage.setItem(ROTATION_STORAGE_KEY, String(rotation));
    applyFraming();
}

function cycleSize() {
    if (isLocked()) return;
    size = nextIn(SIZES, size);
    localStorage.setItem(SIZE_STORAGE_KEY, size.id);
    applyFraming();
}

/**
 * Initialize video framing controls and restore the saved settings
 * @param {object} options
 * @param {HTMLVideoElement} options.video
 * @param {HTMLElement} options.container
 * @param {function(): boolean} options.isLocked - Whether the UI is currently locked
 */
export function initVideoFraming(options) {
    video = options.video;
    container = options.container;
    isLocked = options.isLocked;

    rotateBtn = document.getElementById('rotateBtn');
    rotateLabel = document.getElementById('rotateLabel');
    sizeBtn = document.getElementById('videoSizeBtn');
    sizeLabel = document.getElementById('videoSizeLabel');

    const savedRotation = Number(localStorage.getItem(ROTATION_STORAGE_KEY));
    rotation = ROTATIONS.includes(savedRotation) ? savedRotation : 0;
    const savedSize = localStorage.getItem(SIZE_STORAGE_KEY);
    size = SIZES.find(({ id }) => id === savedSize) || SIZES[0];

    rotateBtn.addEventListener('click', cycleRotation);
    sizeBtn.addEventListener('click', cycleSize);

    if (typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(applyFraming).observe(container);
    } else {
        window.addEventListener('resize', applyFraming, { passive: true });
    }

    applyFraming();
}
