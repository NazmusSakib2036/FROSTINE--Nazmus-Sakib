import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

export const MEDIAPIPE_VERSION = '1.5.0';
export const WASM_BASE_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
export const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export const DETECT_WIDTH = 640;
export const DETECT_HEIGHT = 360;
export const DETECT_INTERVAL_MS = 1000 / 30; // 30 Hz max detection

/** Standard 21-point MediaPipe hand skeleton connections */
export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17]
];

/* ============================================================================
   One Euro Filter — smooth 60fps hand interpolation with minimal lag
   ============================================================================ */
function smoothingFactor(te, cutoff) {
  const r = 2 * Math.PI * cutoff * te;
  return r / (r + 1);
}

class LowPassFilter {
  constructor(alpha) {
    this.alpha = alpha;
    this.s = null;
  }

  filter(value, alpha) {
    if (alpha !== undefined) this.alpha = alpha;
    if (this.s === null) {
      this.s = value;
      return value;
    }
    this.s = this.alpha * value + (1 - this.alpha) * this.s;
    return this.s;
  }

  reset() {
    this.s = null;
  }
}

export class OneEuroFilter {
  constructor({ minCutoff = 1.6, beta = 0.08, dCutoff = 1.0 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xFilter = new LowPassFilter(1);
    this.dxFilter = new LowPassFilter(1);
    this.lastTime = null;
    this.lastRaw = null;
  }

  filter(value, timestampSec) {
    if (this.lastTime === null || timestampSec <= this.lastTime) {
      this.lastTime = timestampSec;
      this.lastRaw = value;
      this.dxFilter.reset();
      return this.xFilter.filter(value, 1);
    }

    const te = Math.max(timestampSec - this.lastTime, 1e-4);
    const ad = smoothingFactor(te, this.dCutoff);
    const dx = (value - this.lastRaw) / te;
    const edx = this.dxFilter.filter(dx, ad);

    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const a = smoothingFactor(te, cutoff);
    const result = this.xFilter.filter(value, a);

    this.lastTime = timestampSec;
    this.lastRaw = value;
    return result;
  }

  reset() {
    this.xFilter.reset();
    this.dxFilter.reset();
    this.lastTime = null;
    this.lastRaw = null;
  }
}

/**
 * Smooths 21 normalized hand landmarks for a hand slot using One Euro Filters.
 */
export class HandLandmarkSmoother {
  constructor() {
    this.filters = Array.from({ length: 21 }, () => ({
      x: new OneEuroFilter({ minCutoff: 1.9, beta: 0.14 }),
      y: new OneEuroFilter({ minCutoff: 1.9, beta: 0.14 }),
      z: new OneEuroFilter({ minCutoff: 1.5, beta: 0.08 })
    }));
    this.output = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
    this.hasValue = false;
  }

  smooth(rawLandmarks, timestampMs) {
    const tSec = timestampMs * 0.001;
    for (let i = 0; i < 21; i++) {
      const lm = rawLandmarks[i];
      const f = this.filters[i];
      this.output[i].x = f.x.filter(lm.x, tSec);
      this.output[i].y = f.y.filter(lm.y, tSec);
      this.output[i].z = f.z.filter(lm.z || 0, tSec);
    }
    this.hasValue = true;
    return this.output;
  }

  reset() {
    for (let i = 0; i < 21; i++) {
      this.filters[i].x.reset();
      this.filters[i].y.reset();
      this.filters[i].z.reset();
    }
    this.hasValue = false;
  }
}

/* ============================================================================
   Coordinate Mapping (`object-fit: cover` mirrored math)
   ============================================================================ */
export function getCoverTransform(videoWidth, videoHeight, viewWidth, viewHeight) {
  if (!videoWidth || !videoHeight || !viewWidth || !viewHeight) {
    return { scale: 1, renderedWidth: viewWidth || 1, renderedHeight: viewHeight || 1, offsetX: 0, offsetY: 0 };
  }
  const scale = Math.max(viewWidth / videoWidth, viewHeight / videoHeight);
  const renderedWidth = videoWidth * scale;
  const renderedHeight = videoHeight * scale;
  const offsetX = (renderedWidth - viewWidth) * 0.5;
  const offsetY = (renderedHeight - viewHeight) * 0.5;
  return { scale, renderedWidth, renderedHeight, offsetX, offsetY };
}

export function mapLandmarkToScreen(landmark, videoWidth, videoHeight, viewWidth, viewHeight, cover) {
  const c = cover || getCoverTransform(videoWidth, videoHeight, viewWidth, viewHeight);
  return {
    x: (1 - landmark.x) * c.renderedWidth - c.offsetX,
    y: landmark.y * c.renderedHeight - c.offsetY,
    z: (landmark.z || 0) * c.renderedWidth
  };
}

export function screenToThree(x, y, viewWidth, viewHeight) {
  return {
    x: x - viewWidth * 0.5,
    y: viewHeight * 0.5 - y
  };
}

export function formatActivationError(err) {
  const name = err?.name || '';
  const msg = err?.message || '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Camera access was denied. Please allow camera permission in your browser settings and try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No webcam was found on this device. Connect a camera and retry activation.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your camera is currently in use by another app or tab. Close it and retry.';
  }
  if (name === 'OverconstrainedError') {
    return 'Your webcam does not support the requested video settings. Please retry with default camera access.';
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return 'Webcam access requires HTTPS (or localhost) in a modern browser.';
  }
  if (msg.toLowerCase().includes('fetch') || msg.toLowerCase().includes('network') || msg.toLowerCase().includes('wasm')) {
    return 'Could not load the hand-tracking model from the CDN. Check your internet connection and retry.';
  }
  return msg || 'Failed to start camera and hand tracking. Please try again.';
}

/* ============================================================================
   HandTracker — 1280x720 camera, downscaled 640x360 detection at max 30Hz,
   strict non-queueing frame guard.
   ============================================================================ */
export class HandTracker {
  constructor() {
    this.landmarker = null;
    this.stream = null;
    this.video = null;
    this.delegate = null;
    this.lastVideoTime = -1;
    this.lastDetectMs = 0;
    this.isDetecting = false;

    // Reusable 640x360 downscale canvas for fast MediaPipe inference
    this.detectCanvas = document.createElement('canvas');
    this.detectCanvas.width = DETECT_WIDTH;
    this.detectCanvas.height = DETECT_HEIGHT;
    this.detectCtx = this.detectCanvas.getContext('2d', { willReadFrequently: false });
  }

  async initModel() {
    if (this.landmarker) return this.landmarker;

    const vision = await FilesetResolver.forVisionTasks(WASM_BASE_URL);
    const commonOptions = {
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.52,
      minHandPresenceConfidence: 0.48,
      minTrackingConfidence: 0.48
    };

    try {
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: HAND_MODEL_URL,
          delegate: 'GPU'
        },
        ...commonOptions
      });
      this.delegate = 'GPU';
    } catch (gpuError) {
      console.warn('[FROSTINE] GPU delegate unavailable, falling back to CPU:', gpuError);
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: HAND_MODEL_URL,
          delegate: 'CPU'
        },
        ...commonOptions
      });
      this.delegate = 'CPU';
    }

    return this.landmarker;
  }

  /**
   * Request 1280x720 ideal webcam feed (facingMode user, no audio).
   */
  async startCamera(videoElement) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Webcam access requires HTTPS (or localhost) in a modern browser.');
    }

    this.stopCamera();

    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        facingMode: 'user'
      },
      audio: false
    });

    this.stream = stream;
    this.video = videoElement;
    videoElement.srcObject = stream;
    videoElement.playsInline = true;
    videoElement.muted = true;

    await new Promise((resolve, reject) => {
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error('Failed to read video stream from the webcam.'));
      };
      const cleanup = () => {
        videoElement.removeEventListener('loadedmetadata', onLoaded);
        videoElement.removeEventListener('error', onError);
      };
      if (videoElement.readyState >= 1) {
        resolve();
      } else {
        videoElement.addEventListener('loadedmetadata', onLoaded);
        videoElement.addEventListener('error', onError);
      }
    });

    await videoElement.play();
    this.lastVideoTime = -1;
    this.lastDetectMs = 0;
    return stream;
  }

  /**
   * Run non-queueing 30Hz detection on a downscaled 640x360 frame.
   * Returns null if skipped (throttled, in-flight, or unchanged video frame).
   */
  detect(timestampMs) {
    if (!this.landmarker || !this.video || this.video.readyState < 2) {
      return [];
    }
    if (this.isDetecting) {
      return null;
    }
    if (timestampMs - this.lastDetectMs < DETECT_INTERVAL_MS) {
      return null;
    }
    if (this.video.currentTime === this.lastVideoTime) {
      return null;
    }

    this.isDetecting = true;
    this.lastVideoTime = this.video.currentTime;
    this.lastDetectMs = timestampMs;

    try {
      this.detectCtx.drawImage(this.video, 0, 0, DETECT_WIDTH, DETECT_HEIGHT);
      const results = this.landmarker.detectForVideo(this.detectCanvas, timestampMs);
      return results?.landmarks || [];
    } finally {
      this.isDetecting = false;
    }
  }

  stopCamera() {
    if (this.stream) {
      this.stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore teardown errors
        }
      });
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
    }
    this.lastVideoTime = -1;
    this.isDetecting = false;
  }

  dispose() {
    this.stopCamera();
    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch {
        // Ignore teardown errors
      }
      this.landmarker = null;
    }
  }
}

/* ============================================================================
   Fast Skeleton Renderer — Zero shadowBlur (layered translucent glow passes)
   ============================================================================ */
export function drawHandSkeleton(ctx, landmarks, videoWidth, videoHeight, viewWidth, viewHeight, palette, coverOverride) {
  const cover = coverOverride || getCoverTransform(videoWidth, videoHeight, viewWidth, viewHeight);
  const pts = new Array(landmarks.length);
  for (let i = 0; i < landmarks.length; i++) {
    pts[i] = mapLandmarkToScreen(landmarks[i], videoWidth, videoHeight, viewWidth, viewHeight, cover);
  }

  const lineColor = palette?.skeletonLine || '#38bdf8';
  const jointColor = palette?.skeletonJoint || '#7ee8ff';
  const tipColor = palette?.skeletonTip || '#a5b4fc';

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Build skeleton path once and stroke in 3 ultra-fast passes (no shadowBlur!)
  ctx.beginPath();
  for (let i = 0; i < HAND_CONNECTIONS.length; i++) {
    const [a, b] = HAND_CONNECTIONS[i];
    if (!pts[a] || !pts[b]) continue;
    ctx.moveTo(pts[a].x, pts[a].y);
    ctx.lineTo(pts[b].x, pts[b].y);
  }

  // Pass 1: Wide soft outer halo
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = 7;
  ctx.globalAlpha = 0.2;
  ctx.stroke();

  // Pass 2: Crisp glowing line
  ctx.lineWidth = 2.4;
  ctx.globalAlpha = 0.9;
  ctx.stroke();

  // Pass 3: Fine white energy core
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 0.9;
  ctx.globalAlpha = 0.58;
  ctx.stroke();

  // Joint dots (halo + solid core)
  ctx.fillStyle = lineColor;
  ctx.globalAlpha = 0.26;
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    if (i === 8) continue;
    const isTip = i === 4 || i === 12 || i === 16 || i === 20;
    const r = isTip ? 8.2 : 6.0;
    ctx.moveTo(pts[i].x + r, pts[i].y);
    ctx.arc(pts[i].x, pts[i].y, r, 0, Math.PI * 2);
  }
  ctx.fill();

  ctx.fillStyle = jointColor;
  ctx.globalAlpha = 0.95;
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    if (i === 8) continue;
    const isTip = i === 4 || i === 12 || i === 16 || i === 20;
    const r = isTip ? 4.2 : 3.0;
    ctx.moveTo(pts[i].x + r, pts[i].y);
    ctx.arc(pts[i].x, pts[i].y, r, 0, Math.PI * 2);
  }
  ctx.fill();

  // Highlighted index fingertip (layered glow without shadowBlur)
  const indexTip = pts[8];
  if (indexTip) {
    ctx.fillStyle = tipColor;
    ctx.globalAlpha = 0.28;
    ctx.beginPath();
    ctx.arc(indexTip.x, indexTip.y, 13.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = 0.95;
    ctx.beginPath();
    ctx.arc(indexTip.x, indexTip.y, 7.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(indexTip.x, indexTip.y, 2.7, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
  return pts;
}
