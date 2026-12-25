import './style.css';
import {
  HandTracker,
  drawHandSkeleton,
  formatActivationError,
  getCoverTransform,
  mapLandmarkToScreen,
  screenToThree
} from './vision/handTracking.js';
import { EFFECT_INFO, GESTURES, MultiHandGestureTracker } from './vision/gestures.js';
import { FrostineHologram } from './effects/hologram.js';
import { ChristmasWriting } from './effects/christmasWriting.js';

const MAX_RECORD_SECONDS = 15;
const GUIDE_STORAGE_KEY = 'frostine_guide_seen';

const THEMES = {
  midnight: {
    id: 'midnight',
    label: 'Midnight Frost',
    metaColor: '#050916',
    snow: '#d8f3ff',
    crystalOuter: '#38bdf8',
    crystalMid: '#7ee8ff',
    crystalCore: '#ffffff',
    shatter: '#7ee8ff',
    skeletonLine: '#38bdf8',
    skeletonJoint: '#7ee8ff',
    skeletonTip: '#a5b4fc',
    writingColor: '#7ee8ff',
    writingGlow: '#2563eb',
    writingHighlight: '#ffffff',
    sparkleGold: '#fde68a',
    sparkleWhite: '#ffffff',
    drawTrail: '#bae6fd',
    drawGlow: '#38bdf8',
    meteorTail: '#7ee8ff',
    neonA: '#38bdf8',
    neonB: '#818cf8',
    hearts: ['#ff6b9d', '#fda4af', '#7ee8ff', '#c4b5fd'],
    fireworks: ['#38bdf8', '#fde68a', '#818cf8', '#7ee8ff', '#ffffff']
  },
  aurora: {
    id: 'aurora',
    label: 'Aurora Night',
    metaColor: '#06131a',
    snow: '#d1fae5',
    crystalOuter: '#2dd4bf',
    crystalMid: '#818cf8',
    crystalCore: '#f0fdfa',
    shatter: '#6ef7cf',
    skeletonLine: '#2dd4bf',
    skeletonJoint: '#67e8f9',
    skeletonTip: '#c084fc',
    writingColor: '#6ef7cf',
    writingGlow: '#7c3aed',
    writingHighlight: '#ecfeff',
    sparkleGold: '#a5f3fc',
    sparkleWhite: '#ffffff',
    drawTrail: '#99f6e4',
    drawGlow: '#7c3aed',
    meteorTail: '#6ef7cf',
    neonA: '#2dd4bf',
    neonB: '#a855f7',
    hearts: ['#f472b6', '#6ef7cf', '#c4b5fd', '#fda4af'],
    fireworks: ['#2dd4bf', '#818cf8', '#6ef7cf', '#f472b6', '#ffffff']
  },
  golden: {
    id: 'golden',
    label: 'Golden Eve',
    metaColor: '#171005',
    snow: '#fef3c7',
    crystalOuter: '#f59e0b',
    crystalMid: '#fde68a',
    crystalCore: '#fffbeb',
    shatter: '#fcd34d',
    skeletonLine: '#fbbf24',
    skeletonJoint: '#fef08a',
    skeletonTip: '#fb7185',
    writingColor: '#fbbf24',
    writingGlow: '#ea580c',
    writingHighlight: '#fffbeb',
    sparkleGold: '#fde68a',
    sparkleWhite: '#ffffff',
    drawTrail: '#fef08a',
    drawGlow: '#f59e0b',
    meteorTail: '#fde68a',
    neonA: '#f59e0b',
    neonB: '#fb7185',
    hearts: ['#fb7185', '#fda4af', '#fbbf24', '#fde68a'],
    fireworks: ['#fbbf24', '#fb7185', '#fde68a', '#f97316', '#ffffff']
  }
};

/* ============================================================================
   Original Web Audio Synthesizer (off by default)
   ============================================================================ */
class FrostineAudio {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.snowGain = null;
    this.snowNoise = null;
    this.noiseBuffer = null;
    this.lastFireworkMs = 0;
  }

  _ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      const len = this.ctx.sampleRate * 2;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buf;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (this.enabled) {
      this._ensureContext();
    } else {
      this.setSnowBedActive(false);
    }
  }

  _playTone(freq, duration, { type = 'sine', gain = 0.08, delay = 0, slideTo = null } = {}) {
    if (!this.enabled) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;

    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration);

    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(gain, now + Math.min(0.025, duration * 0.25));
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(env);
    env.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.03);
  }

  setSnowBedActive(active) {
    if (!this.enabled || !active) {
      if (this.snowGain && this.ctx) {
        this.snowGain.gain.cancelScheduledValues(this.ctx.currentTime);
        this.snowGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.2);
      }
      return;
    }
    const ctx = this._ensureContext();
    if (!ctx || !this.noiseBuffer) return;

    if (!this.snowNoise) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1800;
      filter.Q.value = 0.9;

      const gain = ctx.createGain();
      gain.gain.value = 0.0001;

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start();
      this.snowNoise = src;
      this.snowGain = gain;
    }

    this.snowGain.gain.cancelScheduledValues(ctx.currentTime);
    this.snowGain.gain.setTargetAtTime(0.03, ctx.currentTime, 0.22);
  }

  playCrystal() {
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((n, i) => {
      this._playTone(n, 0.62, { type: 'triangle', gain: 0.042, delay: i * 0.05 });
    });
  }

  playShatter() {
    if (!this.enabled) return;
    const ctx = this._ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(2600, now);
    filter.frequency.exponentialRampToValueAtTime(7500, now + 0.34);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.42);

    for (let i = 0; i < 6; i++) {
      this._playTone(1700 + Math.random() * 2400, 0.22, { type: 'sine', gain: 0.028, delay: i * 0.028 });
    }
  }

  playOrbExplosion() {
    this._playTone(220, 0.55, { type: 'sawtooth', gain: 0.08, slideTo: 36 });
    this._playTone(110, 0.6, { type: 'sine', gain: 0.14, slideTo: 28 });
    this.playShatter();
  }

  playBeatPulse(beatIndex) {
    this._playTone(beatIndex % 2 === 0 ? 115 : 88, 0.18, { type: 'sine', gain: 0.09, slideTo: 42 });
    if (beatIndex % 4 === 2) {
      this._playTone(587.33, 0.14, { type: 'triangle', gain: 0.032 });
    }
  }

  playFreeze(frozen) {
    if (frozen) {
      this._playTone(1396.9, 0.42, { type: 'sine', gain: 0.045, slideTo: 698.5 });
      this._playTone(932.3, 0.48, { type: 'triangle', gain: 0.032, delay: 0.06, slideTo: 523.25 });
    } else {
      this._playTone(523.25, 0.28, { type: 'triangle', gain: 0.035, slideTo: 1046.5 });
    }
  }

  playWriting() {
    [783.99, 987.77, 1174.66, 1567.98].forEach((f, i) => {
      this._playTone(f, 0.48, { type: 'sine', gain: 0.036, delay: i * 0.085 });
    });
  }

  playFireworkBurst() {
    if (!this.enabled) return;
    const nowMs = performance.now();
    if (nowMs - this.lastFireworkMs < 180) return;
    this.lastFireworkMs = nowMs;

    const ctx = this._ensureContext();
    if (!ctx || !this.noiseBuffer) return;

    this._playTone(135, 0.26, { type: 'sine', gain: 0.085, slideTo: 42 });
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.Q.value = 0.7;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.085, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.32);
  }

  playWind(intensity = 1) {
    if (!this.enabled) return;
    const ctx = this._ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(1400 + intensity * 400, now + 0.16);
    filter.frequency.exponentialRampToValueAtTime(300, now + 0.46);
    filter.Q.value = 1.4;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(Math.min(0.11, 0.055 * intensity), now + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.5);
  }

  playCountdownTick(isFinal = false) {
    this._playTone(isFinal ? 1046.5 : 660, isFinal ? 0.22 : 0.12, { type: 'sine', gain: isFinal ? 0.09 : 0.06 });
  }

  playShutter() {
    if (!this.enabled) return;
    const ctx = this._ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 2400;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.1);
    this._playTone(880, 0.09, { type: 'triangle', gain: 0.05, delay: 0.03 });
  }

  dispose() {
    this.setSnowBedActive(false);
    if (this.snowNoise) {
      try {
        this.snowNoise.stop();
      } catch {
        // Already stopped
      }
      this.snowNoise = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

/* ============================================================================
   DOM References & Memoized DOM Helpers (avoid redundant layout/text writes)
   ============================================================================ */
const dom = {
  app: document.getElementById('app'),
  video: document.getElementById('webcam'),
  threeCanvas: document.getElementById('three-canvas'),
  writingCanvas: document.getElementById('writing-canvas'),
  overlayCanvas: document.getElementById('overlay-canvas'),
  freezeVignette: document.getElementById('freeze-vignette'),
  activateBtn: document.getElementById('activate-btn'),
  activateBtnLabel: document.getElementById('activate-btn-label'),
  activateError: document.getElementById('activate-error'),
  cameraHud: document.getElementById('camera-hud'),
  cameraStatus: document.getElementById('camera-status'),
  cameraStatusText: document.getElementById('camera-status-text'),
  trackingDot: document.getElementById('tracking-dot'),
  trackingState: document.getElementById('tracking-state'),
  currentGesture: document.getElementById('current-gesture'),
  handCount: document.getElementById('hand-count'),
  drawBadge: document.getElementById('draw-badge'),
  freezeBadge: document.getElementById('freeze-badge'),
  effectTitle: document.getElementById('effect-title'),
  effectDesc: document.getElementById('effect-desc'),
  fpsValue: document.getElementById('fps-value'),
  qualityBadge: document.getElementById('quality-badge'),
  drawToggle: document.getElementById('draw-toggle'),
  greetingToggle: document.getElementById('greeting-toggle'),
  greetingPopover: document.getElementById('greeting-popover'),
  greetingForm: document.getElementById('greeting-form'),
  greetingInput: document.getElementById('greeting-input'),
  greetingClose: document.getElementById('greeting-close'),
  greetingReset: document.getElementById('greeting-reset'),
  greetingClearScreen: document.getElementById('greeting-clear-screen'),
  soundToggle: document.getElementById('sound-toggle'),
  soundIconOff: document.getElementById('sound-icon-off'),
  soundIconOn: document.getElementById('sound-icon-on'),
  recordToggle: document.getElementById('record-toggle'),
  recordLabel: document.getElementById('record-label'),
  guideToggle: document.getElementById('guide-toggle'),
  guideModal: document.getElementById('guide-modal'),
  guideClose: document.getElementById('guide-close'),
  guideDone: document.getElementById('guide-done'),
  flashOverlay: document.getElementById('flash-overlay'),
  countdownOverlay: document.getElementById('countdown-overlay'),
  countdownValue: document.getElementById('countdown-value'),
  toast: document.getElementById('toast'),
  themeButtons: Array.from(document.querySelectorAll('[data-theme-option]')),
  metaThemeColor: document.querySelector('meta[name="theme-color"]')
};

const domCache = new WeakMap();
function setText(el, value) {
  if (!el) return;
  if (domCache.get(el) !== value) {
    el.textContent = value;
    domCache.set(el, value);
  }
}

function setHidden(el, hidden) {
  if (el && el.hidden !== hidden) el.hidden = hidden;
}

const overlayCtx = dom.overlayCanvas.getContext('2d');

/* ============================================================================
   Application State
   ============================================================================ */
let currentTheme = THEMES.midnight;
let isRunning = false;
let isActivating = false;
let drawMode = false;
let rafId = 0;
let lastFrameTime = 0;

let viewWidth = window.innerWidth;
let viewHeight = window.innerHeight;
let baseDpr = Math.min(window.devicePixelRatio || 1, 2);
let activeDpr = baseDpr;

// Adaptive quality tiers
const QUALITY_TIERS = [
  { label: 'HIGH QUALITY', scale: 1.0, maxDpr: 2.0 },
  { label: 'BALANCED', scale: 0.72, maxDpr: 1.25 },
  { label: 'PERFORMANCE', scale: 0.5, maxDpr: 1.0 }
];
let qualityTierIndex = 0;
let lowFpsStreak = 0;
let highFpsStreak = 0;

// Subsystems
const tracker = new HandTracker();
const gestureTracker = new MultiHandGestureTracker({ stabilityFrames: 2, stabilityMs: 80 });
const audio = new FrostineAudio();
let hologram = null;
let writing = null;

// Gesture edge state
let prevSnowActive = false;
let prevCrystalActive = false;
let prevIndexActive = false;
let prevFistActive = false;
let prevFrozen = false;
let peaceCooldownUntil = 0;
let countdownTimerId = null;
let countdownActive = false;

// Two-hand crystal resize
let twoHandBaseDist = null;
let currentScaleMultiplier = 1;

// Air drawing trails
const drawStrokes = [];
const activeStrokeBySlot = [null, null];
const drawSparkles = [];

// FPS tracking
let fpsFrames = 0;
let fpsAccum = 0;

// Toast timer
let toastTimer = null;

// Offscreen compositor for PNG photo & MediaRecorder video
const compositeCanvas = document.createElement('canvas');
const compositeCtx = compositeCanvas.getContext('2d');
let mediaRecorder = null;
let recordedChunks = [];
let recordIntervalId = null;
let recordRemainingSec = MAX_RECORD_SECONDS;
let isRecording = false;
let pendingCaptureFrame = false;

/* ============================================================================
   Helpers
   ============================================================================ */
function showToast(message, durationMs = 2600) {
  setText(dom.toast, message);
  setHidden(dom.toast, false);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => setHidden(dom.toast, true), durationMs);
}

function resizeAll() {
  viewWidth = window.innerWidth;
  viewHeight = window.innerHeight;
  baseDpr = Math.min(window.devicePixelRatio || 1, 2);
  activeDpr = Math.min(baseDpr, QUALITY_TIERS[qualityTierIndex].maxDpr);

  dom.overlayCanvas.width = Math.floor(viewWidth * activeDpr);
  dom.overlayCanvas.height = Math.floor(viewHeight * activeDpr);
  overlayCtx.setTransform(activeDpr, 0, 0, activeDpr, 0, 0);

  compositeCanvas.width = Math.floor(viewWidth * activeDpr);
  compositeCanvas.height = Math.floor(viewHeight * activeDpr);

  if (hologram) hologram.resize(viewWidth, viewHeight);
  if (writing) writing.resize(viewWidth, viewHeight, activeDpr);
}

function applyQualityTier(index) {
  const clamped = Math.max(0, Math.min(QUALITY_TIERS.length - 1, index));
  if (clamped === qualityTierIndex) return;
  qualityTierIndex = clamped;
  const tier = QUALITY_TIERS[qualityTierIndex];
  activeDpr = Math.min(baseDpr, tier.maxDpr);
  setText(dom.qualityBadge, tier.label);

  dom.overlayCanvas.width = Math.floor(viewWidth * activeDpr);
  dom.overlayCanvas.height = Math.floor(viewHeight * activeDpr);
  overlayCtx.setTransform(activeDpr, 0, 0, activeDpr, 0, 0);

  if (hologram) hologram.setQualityScale(tier.scale, activeDpr);
  if (writing) writing.resize(viewWidth, viewHeight, activeDpr);
}

function applyTheme(themeId) {
  const theme = THEMES[themeId] || THEMES.midnight;
  currentTheme = theme;
  document.documentElement.dataset.theme = theme.id;
  if (dom.metaThemeColor) dom.metaThemeColor.setAttribute('content', theme.metaColor);
  dom.themeButtons.forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.themeOption === theme.id);
  });
  if (hologram) hologram.setTheme(theme);
  if (writing) writing.setTheme(theme);
}

function openGuide() {
  setHidden(dom.guideModal, false);
}

function closeGuide() {
  setHidden(dom.guideModal, true);
  try {
    localStorage.setItem(GUIDE_STORAGE_KEY, '1');
  } catch {
    // Ignore storage errors
  }
}

function setDrawMode(enabled) {
  drawMode = Boolean(enabled);
  dom.drawToggle.setAttribute('aria-pressed', String(drawMode));
  setHidden(dom.drawBadge, !drawMode);
  if (!drawMode) {
    activeStrokeBySlot[0] = null;
    activeStrokeBySlot[1] = null;
  }
  showToast(drawMode ? 'Draw mode ON — pinch to draw, fist to clear.' : 'Draw mode OFF — pinch calls snow.');
}

function clearAirDrawing() {
  if (drawStrokes.length === 0 && drawSparkles.length === 0) return false;
  drawStrokes.length = 0;
  activeStrokeBySlot[0] = null;
  activeStrokeBySlot[1] = null;
  drawSparkles.length = 0;
  return true;
}

/* Fast Air Drawing Renderer — zero `shadowBlur` */
function renderAirDrawing(simDt) {
  const ctx = overlayCtx;

  if (drawStrokes.length > 0) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let s = 0; s < drawStrokes.length; s++) {
      const pts = drawStrokes[s].points;
      if (pts.length < 2) continue;

      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) * 0.5;
        const my = (pts[i].y + pts[i + 1].y) * 0.5;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);

      ctx.strokeStyle = currentTheme.drawGlow;
      ctx.lineWidth = 10;
      ctx.globalAlpha = 0.22;
      ctx.stroke();

      ctx.strokeStyle = currentTheme.drawTrail;
      ctx.lineWidth = 4.2;
      ctx.globalAlpha = 0.92;
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.globalAlpha = 0.9;
      ctx.stroke();
    }
    ctx.restore();
  }

  for (let i = drawSparkles.length - 1; i >= 0; i--) {
    const p = drawSparkles[i];
    if (simDt > 0) {
      p.age += simDt;
      if (p.age >= p.life) {
        drawSparkles.splice(i, 1);
        continue;
      }
      p.x += p.vx * simDt;
      p.y += p.vy * simDt;
    }
    const alpha = Math.max(0, 1 - p.age / p.life);
    const r = p.size * alpha;

    ctx.fillStyle = p.color;
    ctx.globalAlpha = alpha * 0.3;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r * 2.1, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = alpha * 0.92;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/* ============================================================================
   Composite Capture (Peace-Sign PNG Photo & MediaRecorder Video)
   ============================================================================ */
function renderCompositeFrame(includeWatermark = true) {
  const cw = compositeCanvas.width;
  const ch = compositeCanvas.height;
  compositeCtx.setTransform(1, 0, 0, 1, 0, 0);
  compositeCtx.clearRect(0, 0, cw, ch);
  compositeCtx.fillStyle = '#02040b';
  compositeCtx.fillRect(0, 0, cw, ch);

  const vw = dom.video.videoWidth;
  const vh = dom.video.videoHeight;
  if (vw && vh) {
    const cover = getCoverTransform(vw, vh, viewWidth, viewHeight);
    compositeCtx.save();
    compositeCtx.scale(activeDpr, activeDpr);
    compositeCtx.translate(viewWidth, 0);
    compositeCtx.scale(-1, 1);
    compositeCtx.drawImage(dom.video, -cover.offsetX, -cover.offsetY, cover.renderedWidth, cover.renderedHeight);
    compositeCtx.restore();
  }

  const topGrad = compositeCtx.createLinearGradient(0, 0, 0, 150 * activeDpr);
  topGrad.addColorStop(0, 'rgba(2, 4, 11, 0.52)');
  topGrad.addColorStop(1, 'rgba(2, 4, 11, 0)');
  compositeCtx.fillStyle = topGrad;
  compositeCtx.fillRect(0, 0, cw, 150 * activeDpr);

  const botGrad = compositeCtx.createLinearGradient(0, ch - 160 * activeDpr, 0, ch);
  botGrad.addColorStop(0, 'rgba(2, 4, 11, 0)');
  botGrad.addColorStop(1, 'rgba(2, 4, 11, 0.62)');
  compositeCtx.fillStyle = botGrad;
  compositeCtx.fillRect(0, ch - 160 * activeDpr, cw, 160 * activeDpr);

  compositeCtx.drawImage(dom.threeCanvas, 0, 0, cw, ch);
  compositeCtx.drawImage(dom.writingCanvas, 0, 0, cw, ch);
  compositeCtx.drawImage(dom.overlayCanvas, 0, 0, cw, ch);

  if (includeWatermark) {
    compositeCtx.save();
    compositeCtx.scale(activeDpr, activeDpr);
    const padX = Math.max(18, viewWidth * 0.025);
    const padY = Math.max(16, viewHeight * 0.025);
    const text = '✧ FROSTINE · Nazmus Sakib';
    compositeCtx.font = '600 14px Inter, system-ui, sans-serif';
    const textW = compositeCtx.measureText(text).width;
    const boxW = textW + 24;
    const boxH = 30;
    const bx = viewWidth - padX - boxW;
    const by = viewHeight - padY - boxH;

    compositeCtx.fillStyle = 'rgba(6, 10, 22, 0.62)';
    compositeCtx.strokeStyle = currentTheme.snow;
    compositeCtx.globalAlpha = 0.92;
    compositeCtx.lineWidth = 1;
    compositeCtx.beginPath();
    compositeCtx.roundRect(bx, by, boxW, boxH, 999);
    compositeCtx.fill();
    compositeCtx.globalAlpha = 0.4;
    compositeCtx.stroke();

    compositeCtx.globalAlpha = 0.96;
    compositeCtx.fillStyle = '#ffffff';
    compositeCtx.textAlign = 'left';
    compositeCtx.textBaseline = 'middle';
    compositeCtx.fillText(text, bx + 12, by + boxH * 0.5 + 0.5);
    compositeCtx.restore();
  }
}

function triggerPhotoCountdown() {
  if (countdownActive || performance.now() < peaceCooldownUntil) return;
  countdownActive = true;
  let remaining = 3;

  setText(dom.countdownValue, String(remaining));
  setHidden(dom.countdownOverlay, false);
  audio.playCountdownTick(false);

  countdownTimerId = setInterval(() => {
    remaining -= 1;
    if (remaining > 0) {
      setText(dom.countdownValue, String(remaining));
      audio.playCountdownTick(false);
    } else {
      clearInterval(countdownTimerId);
      countdownTimerId = null;
      setHidden(dom.countdownOverlay, true);
      countdownActive = false;
      peaceCooldownUntil = performance.now() + 4500;
      pendingCaptureFrame = true;
    }
  }, 900);
}

function saveCompositeSnapshot() {
  renderCompositeFrame(true);
  audio.playShutter();
  dom.flashOverlay.classList.add('is-flashing');
  requestAnimationFrame(() => {
    setTimeout(() => dom.flashOverlay.classList.remove('is-flashing'), 70);
  });

  const dataUrl = compositeCanvas.toDataURL('image/png');
  const link = document.createElement('a');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  link.download = `frostine-nazmus-sakib-${stamp}.png`;
  link.href = dataUrl;
  link.click();
  showToast('Photo saved with "Nazmus Sakib" watermark!');
}

function pickRecorderMimeType() {
  const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
  for (const type of candidates) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

function startRecording() {
  if (isRecording) return;
  if (!window.MediaRecorder || !compositeCanvas.captureStream) {
    showToast('Video recording is not supported in this browser.');
    return;
  }

  try {
    renderCompositeFrame(true);
    const stream = compositeCanvas.captureStream(30);
    const mimeType = pickRecorderMimeType();
    mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 4_500_000 } : undefined);
    recordedChunks = [];

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) recordedChunks.push(e.data);
    };

    mediaRecorder.onstop = () => {
      const type = mediaRecorder?.mimeType || 'video/webm';
      const ext = type.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(recordedChunks, { type });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      a.download = `frostine-recording-${stamp}.${ext}`;
      a.href = url;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      showToast('Video recording saved!');
      recordedChunks = [];
      mediaRecorder = null;
    };

    mediaRecorder.start(250);
    isRecording = true;
    recordRemainingSec = MAX_RECORD_SECONDS;
    dom.recordToggle.classList.add('is-recording');
    dom.recordToggle.setAttribute('aria-pressed', 'true');
    setText(dom.recordLabel, `${recordRemainingSec}s`);

    recordIntervalId = setInterval(() => {
      recordRemainingSec -= 1;
      if (recordRemainingSec <= 0) stopRecording();
      else setText(dom.recordLabel, `${recordRemainingSec}s`);
    }, 1000);
  } catch (err) {
    console.error('[FROSTINE] Recording error:', err);
    showToast('Could not start video recording.');
  }
}

function stopRecording() {
  if (!isRecording) return;
  isRecording = false;
  clearInterval(recordIntervalId);
  recordIntervalId = null;

  dom.recordToggle.classList.remove('is-recording');
  dom.recordToggle.setAttribute('aria-pressed', 'false');
  setText(dom.recordLabel, 'Rec');

  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try {
      mediaRecorder.stop();
    } catch {
      // Ignore teardown errors
    }
  }
}

/* ============================================================================
   Memoized HUD Telemetry Updates
   ============================================================================ */
let prevTrackingMode = '';

function updateTelemetry(hands, { heartActive, orbActive, timeFrozen }) {
  const count = hands.length;
  setText(dom.handCount, `${count} ${count === 1 ? 'hand' : 'hands'} detected`);

  if (count === 0) {
    if (prevTrackingMode !== 'SEARCHING') {
      dom.trackingDot.classList.remove('is-active');
      dom.trackingDot.classList.add('is-searching');
      prevTrackingMode = 'SEARCHING';
    }
    setText(dom.trackingState, 'SEARCHING');
    setText(dom.currentGesture, 'NONE');
    const info = EFFECT_INFO[GESTURES.NONE];
    setText(dom.effectTitle, info.title);
    setText(dom.effectDesc, info.description);
    return;
  }

  if (prevTrackingMode !== 'ACTIVE') {
    dom.trackingDot.classList.add('is-active');
    dom.trackingDot.classList.remove('is-searching');
    prevTrackingMode = 'ACTIVE';
  }
  setText(dom.trackingState, 'ACTIVE');

  let primary = GESTURES.HAND_DETECTED;
  let gestureLabel = '';

  if (heartActive) {
    primary = GESTURES.TWO_HAND_HEART;
    gestureLabel = 'TWO-HAND HEART';
  } else if (orbActive) {
    primary = GESTURES.ENERGY_ORB;
    gestureLabel = 'ENERGY ORB';
  } else if (timeFrozen) {
    primary = GESTURES.FREEZE;
    gestureLabel = 'TIME FROZEN';
  } else {
    const labels = hands.map((h) => h.gesture.replace('_', ' '));
    gestureLabel = labels.length === 2 ? `${labels[0]} + ${labels[1]}` : labels[0];

    const priority = [
      GESTURES.THUMBS_UP,
      GESTURES.ROCK,
      GESTURES.THREE_FINGERS,
      GESTURES.PEACE,
      GESTURES.FIST,
      GESTURES.OPEN_PALM,
      GESTURES.PINCH,
      GESTURES.INDEX,
      GESTURES.HAND_DETECTED
    ];
    for (const g of priority) {
      if (hands.some((h) => h.gesture === g)) {
        primary = g;
        break;
      }
    }
  }

  setText(dom.currentGesture, gestureLabel);
  const info = EFFECT_INFO[primary] || EFFECT_INFO[GESTURES.HAND_DETECTED];
  if (drawMode && (primary === GESTURES.PINCH || primary === GESTURES.FIST)) {
    setText(dom.effectTitle, info.drawTitle);
    setText(dom.effectDesc, info.drawDescription);
  } else {
    setText(dom.effectTitle, info.title);
    setText(dom.effectDesc, info.description);
  }
}

/* ============================================================================
   Single Shared 60fps Animation Loop
   ============================================================================ */
function loop(nowMs) {
  if (!isRunning) return;
  rafId = requestAnimationFrame(loop);

  const dt = lastFrameTime ? (nowMs - lastFrameTime) / 1000 : 0.016;
  lastFrameTime = nowMs;
  const clampedDt = Math.min(Math.max(dt, 0.001), 0.05);

  // FPS monitoring & adaptive quality scaling (drops below 45 FPS)
  fpsFrames += 1;
  fpsAccum += dt;
  if (fpsAccum >= 0.4) {
    const fps = Math.round(fpsFrames / fpsAccum);
    setText(dom.fpsValue, String(Math.min(144, Math.max(0, fps))));
    fpsFrames = 0;
    fpsAccum = 0;

    if (fps < 45 && fps > 5) {
      lowFpsStreak += 1;
      highFpsStreak = 0;
      if (lowFpsStreak >= 2 && qualityTierIndex < QUALITY_TIERS.length - 1) {
        applyQualityTier(qualityTierIndex + 1);
        lowFpsStreak = 0;
      }
    } else if (fps >= 56) {
      highFpsStreak += 1;
      lowFpsStreak = 0;
      if (highFpsStreak >= 8 && qualityTierIndex > 0) {
        applyQualityTier(qualityTierIndex - 1);
        highFpsStreak = 0;
      }
    } else {
      lowFpsStreak = 0;
      highFpsStreak = 0;
    }
  }

  // 1. Throttled non-queueing 30Hz detection on downscaled 640x360 canvas
  const detected = tracker.detect(nowMs);
  if (detected !== null) {
    const swipeImpulse = gestureTracker.updateDetections(detected, nowMs);
    if (Math.abs(swipeImpulse) > 0.01 && hologram) {
      hologram.applyWind(swipeImpulse);
      audio.playWind(Math.min(1.6, Math.abs(swipeImpulse)));
    }
  }

  // 2. Smooth 60fps One-Euro-filtered hand positions + two-hand combos
  const { hands, heartPoint, orbState, timeFrozen } = gestureTracker.sample(nowMs);

  // Apply Time Freeze across ALL particles (Three.js + Writing + Air draw sparks)
  if (timeFrozen !== prevFrozen) {
    hologram.setFrozen(timeFrozen);
    writing.setFrozen(timeFrozen);
    setHidden(dom.freezeBadge, !timeFrozen);
    setHidden(dom.freezeVignette, !timeFrozen);
    audio.playFreeze(timeFrozen);
    prevFrozen = timeFrozen;
  }

  // 3. Draw mirrored skeletons (zero shadowBlur!) & collect gesture flags
  overlayCtx.clearRect(0, 0, viewWidth, viewHeight);
  const vw = dom.video.videoWidth;
  const vh = dom.video.videoHeight;
  const cover = getCoverTransform(vw, vh, viewWidth, viewHeight);

  const openPalmScreens = [];
  let anyPinch = false;
  let anyFist = false;
  let anyIndex = false;
  let anyThumbsUp = false;
  let anyPeace = false;
  let anyThreeFingers = false;
  let anyRock = false;

  const activeSlotsSeen = [false, false];

  for (let i = 0; i < hands.length; i++) {
    const hand = hands[i];
    activeSlotsSeen[hand.slotId] = true;

    const screenPts = drawHandSkeleton(overlayCtx, hand.landmarks, vw, vh, viewWidth, viewHeight, currentTheme, cover);
    const g = hand.gesture;

    if (g === GESTURES.OPEN_PALM) {
      openPalmScreens.push(mapLandmarkToScreen(hand.palmNormalized, vw, vh, viewWidth, viewHeight, cover));
    } else if (g === GESTURES.PINCH) {
      anyPinch = true;
      if (drawMode && screenPts[4] && screenPts[8]) {
        const mx = (screenPts[4].x + screenPts[8].x) * 0.5;
        const my = (screenPts[4].y + screenPts[8].y) * 0.5;
        let stroke = activeStrokeBySlot[hand.slotId];
        if (!stroke) {
          stroke = { points: [] };
          drawStrokes.push(stroke);
          activeStrokeBySlot[hand.slotId] = stroke;
        }
        const lastPt = stroke.points[stroke.points.length - 1];
        if (!lastPt || Math.hypot(mx - lastPt.x, my - lastPt.y) > 2.4) {
          stroke.points.push({ x: mx, y: my });
          if (drawStrokes.length > 48) drawStrokes.shift();
          if (drawSparkles.length < 120) {
            drawSparkles.push({
              x: mx + (Math.random() - 0.5) * 10,
              y: my + (Math.random() - 0.5) * 10,
              vx: (Math.random() - 0.5) * 28,
              vy: 14 + Math.random() * 26,
              size: 2.5 + Math.random() * 3.5,
              age: 0,
              life: 0.45 + Math.random() * 0.35,
              color: Math.random() < 0.5 ? '#ffffff' : currentTheme.drawTrail
            });
          }
        }
      }
    } else if (g === GESTURES.FIST) {
      anyFist = true;
    } else if (g === GESTURES.INDEX) {
      anyIndex = true;
    } else if (g === GESTURES.THUMBS_UP) {
      anyThumbsUp = true;
    } else if (g === GESTURES.PEACE) {
      anyPeace = true;
    } else if (g === GESTURES.THREE_FINGERS) {
      anyThreeFingers = true;
    } else if (g === GESTURES.ROCK) {
      anyRock = true;
    }

    if (!drawMode || g !== GESTURES.PINCH) activeStrokeBySlot[hand.slotId] = null;
  }

  for (let s = 0; s < 2; s++) {
    if (!activeSlotsSeen[s]) activeStrokeBySlot[s] = null;
  }

  renderAirDrawing(timeFrozen ? 0 : clampedDt);

  // 4. Two-hand special effects (Heart & Energy Orb)
  if (heartPoint) {
    const sp = mapLandmarkToScreen(heartPoint, vw, vh, viewWidth, viewHeight, cover);
    const wp = screenToThree(sp.x, sp.y, viewWidth, viewHeight);
    hologram.setHeartsActive(true, wp.x, wp.y);
  } else {
    hologram.setHeartsActive(false);
  }

  if (orbState.explode) {
    const sp = mapLandmarkToScreen({ x: orbState.x, y: orbState.y }, vw, vh, viewWidth, viewHeight, cover);
    const wp = screenToThree(sp.x, sp.y, viewWidth, viewHeight);
    hologram.explodeEnergyOrb(wp.x, wp.y);
    audio.playOrbExplosion();
  } else if (orbState.active) {
    const sp = mapLandmarkToScreen({ x: orbState.x, y: orbState.y }, vw, vh, viewWidth, viewHeight, cover);
    const wp = screenToThree(sp.x, sp.y, viewWidth, viewHeight);
    hologram.updateEnergyOrb({ active: true, charge: orbState.charge, x: wp.x, y: wp.y });
  } else {
    hologram.updateEnergyOrb({ active: false, charge: 0, x: 0, y: 0 });
  }

  // 5. Core & new single-hand effects
  const snowActive = anyPinch && !drawMode;
  hologram.setSnowActive(snowActive);
  if (snowActive !== prevSnowActive) {
    audio.setSnowBedActive(snowActive);
    prevSnowActive = snowActive;
  }

  // Crystal Snowflake (hide while heart or orb is active so hands feel clean)
  const crystalActive = openPalmScreens.length > 0 && !heartPoint && !orbState.active;
  if (crystalActive) {
    let targetX;
    let targetY;
    if (openPalmScreens.length >= 2) {
      targetX = (openPalmScreens[0].x + openPalmScreens[1].x) * 0.5;
      targetY = (openPalmScreens[0].y + openPalmScreens[1].y) * 0.5;
      const handDist = Math.hypot(
        openPalmScreens[1].x - openPalmScreens[0].x,
        openPalmScreens[1].y - openPalmScreens[0].y
      );
      if (twoHandBaseDist === null) twoHandBaseDist = Math.max(handDist, 90);
      const targetMul = Math.max(0.45, Math.min(2.15, handDist / twoHandBaseDist));
      currentScaleMultiplier += (targetMul - currentScaleMultiplier) * (1 - Math.exp(-9 * clampedDt));
    } else {
      twoHandBaseDist = null;
      targetX = openPalmScreens[0].x;
      targetY = openPalmScreens[0].y;
    }

    const wp = screenToThree(targetX, targetY, viewWidth, viewHeight);
    hologram.setCrystalState({ visible: true, x: wp.x, y: wp.y, scaleMultiplier: currentScaleMultiplier });
    if (!prevCrystalActive) audio.playCrystal();
  } else {
    twoHandBaseDist = null;
    hologram.setCrystalState({ visible: false, x: 0, y: 0, scaleMultiplier: currentScaleMultiplier });
  }
  prevCrystalActive = crystalActive;

  // Shatter / Clear Draw (rising edge prevents spam in two-hand mode)
  if (anyFist && !prevFistActive) {
    if (drawMode) {
      if (clearAirDrawing()) audio.playShatter();
    } else if (hologram.triggerShatter()) {
      audio.playShatter();
    }
  }
  prevFistActive = anyFist;

  // Magic Writing
  if (anyIndex && !prevIndexActive) {
    if (writing.triggerReveal(false)) audio.playWriting();
  }
  prevIndexActive = anyIndex;

  // Fireworks, Meteors, Neon Beat Show
  hologram.setFireworksActive(anyThumbsUp);
  hologram.setMeteorsActive(anyThreeFingers);
  hologram.setNeonActive(anyRock);

  // Peace Sign Photo Capture
  if (anyPeace) triggerPhotoCountdown();

  // 6. Render shared Three.js scene + Magic Writing
  hologram.update(clampedDt, {
    onFireworkBurst: () => audio.playFireworkBurst(),
    onBeatPulse: (beat) => audio.playBeatPulse(beat)
  });
  writing.update(clampedDt);

  // 7. Memoized HUD update
  updateTelemetry(hands, {
    heartActive: Boolean(heartPoint),
    orbActive: orbState.active,
    timeFrozen
  });

  // 8. Composite frame only when saving a photo or recording video
  if (pendingCaptureFrame) {
    pendingCaptureFrame = false;
    saveCompositeSnapshot();
  } else if (isRecording) {
    renderCompositeFrame(true);
  }
}

/* ============================================================================
   Activation Flow
   ============================================================================ */
async function activateFrostine() {
  if (isActivating || isRunning) return;
  isActivating = true;

  dom.activateBtn.disabled = true;
  dom.activateBtn.classList.remove('is-ready');
  setText(dom.activateBtnLabel, 'INITIALIZING...');
  setHidden(dom.activateError, true);
  setText(dom.trackingState, 'WAITING');

  try {
    if (!hologram) hologram = new FrostineHologram(dom.threeCanvas, currentTheme);
    if (!writing) writing = new ChristmasWriting(dom.writingCanvas, currentTheme);
    resizeAll();

    await Promise.all([tracker.initModel(), tracker.startCamera(dom.video)]);

    setText(dom.activateBtnLabel, 'FROSTINE ACTIVE');
    dom.activateBtn.classList.add('is-ready');
    dom.cameraStatus.classList.add('is-online');
    setText(dom.cameraStatusText, 'CAMERA ONLINE');

    await new Promise((r) => setTimeout(r, 280));

    isRunning = true;
    lastFrameTime = performance.now();
    dom.app.dataset.state = 'active';
    setHidden(dom.cameraHud, false);
    rafId = requestAnimationFrame(loop);

    let seen = false;
    try {
      seen = localStorage.getItem(GUIDE_STORAGE_KEY) === '1';
    } catch {
      seen = false;
    }
    if (!seen) openGuide();
  } catch (err) {
    console.error('[FROSTINE] Activation failed:', err);
    tracker.stopCamera();
    dom.cameraStatus.classList.remove('is-online');
    setText(dom.cameraStatusText, 'CAMERA OFFLINE');
    dom.activateBtn.disabled = false;
    setText(dom.activateBtnLabel, 'RETRY ACTIVATION');
    setText(dom.activateError, formatActivationError(err));
    setHidden(dom.activateError, false);
  } finally {
    isActivating = false;
  }
}

/* ============================================================================
   Event Listeners & Teardown
   ============================================================================ */
dom.activateBtn.addEventListener('click', activateFrostine);
dom.themeButtons.forEach((btn) => {
  btn.addEventListener('click', () => applyTheme(btn.dataset.themeOption));
});
dom.drawToggle.addEventListener('click', () => setDrawMode(!drawMode));

dom.soundToggle.addEventListener('click', () => {
  const next = !audio.enabled;
  audio.setEnabled(next);
  dom.soundToggle.setAttribute('aria-pressed', String(next));
  setHidden(dom.soundIconOff, next);
  setHidden(dom.soundIconOn, !next);
  if (next) {
    audio.playCrystal();
    showToast('Sound effects ON');
  } else {
    showToast('Sound effects OFF');
  }
});

dom.recordToggle.addEventListener('click', () => {
  if (isRecording) stopRecording();
  else startRecording();
});

function toggleGreetingPopover(force) {
  const show = typeof force === 'boolean' ? force : dom.greetingPopover.hidden;
  setHidden(dom.greetingPopover, !show);
  dom.greetingToggle.setAttribute('aria-expanded', String(show));
  if (show) {
    dom.greetingInput.focus();
    dom.greetingInput.select();
  }
}

dom.greetingToggle.addEventListener('click', () => toggleGreetingPopover());
dom.greetingClose.addEventListener('click', () => toggleGreetingPopover(false));

dom.greetingForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const value = dom.greetingInput.value.trim() || 'Merry Christmas';
  dom.greetingInput.value = value;
  if (writing) {
    writing.setMessage(value);
    writing.triggerReveal(true);
    audio.playWriting();
  }
  toggleGreetingPopover(false);
  showToast(`Writing: "${value}"`);
});

dom.greetingReset.addEventListener('click', () => {
  dom.greetingInput.value = 'Merry Christmas';
  if (writing) {
    writing.setMessage('Merry Christmas');
    writing.triggerReveal(true);
    audio.playWriting();
  }
});

dom.greetingClearScreen.addEventListener('click', () => {
  if (writing) writing.clear();
  toggleGreetingPopover(false);
});

dom.guideToggle.addEventListener('click', openGuide);
dom.guideClose.addEventListener('click', closeGuide);
dom.guideDone.addEventListener('click', closeGuide);
dom.guideModal.addEventListener('click', (e) => {
  if (e.target === dom.guideModal) closeGuide();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!dom.guideModal.hidden) closeGuide();
    if (!dom.greetingPopover.hidden) toggleGreetingPopover(false);
  }
});

window.addEventListener('resize', resizeAll);

function shutdown() {
  isRunning = false;
  cancelAnimationFrame(rafId);
  clearInterval(countdownTimerId);
  stopRecording();
  tracker.dispose();
  audio.dispose();
  if (hologram) {
    hologram.dispose();
    hologram = null;
  }
}

window.addEventListener('beforeunload', shutdown);
window.addEventListener('pagehide', shutdown);

resizeAll();
applyTheme('midnight');
