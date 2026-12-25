import { HandLandmarkSmoother } from './handTracking.js';

export const GESTURES = {
  NONE: 'NONE',
  HAND_DETECTED: 'HAND_DETECTED',
  THUMBS_UP: 'THUMBS_UP',
  ROCK: 'ROCK',
  THREE_FINGERS: 'THREE_FINGERS',
  PEACE: 'PEACE',
  FIST: 'FIST',
  PINCH: 'PINCH',
  INDEX: 'INDEX',
  OPEN_PALM: 'OPEN_PALM',
  TWO_HAND_HEART: 'TWO_HAND_HEART',
  ENERGY_ORB: 'ENERGY_ORB',
  FREEZE: 'FREEZE'
};

export const EFFECT_INFO = {
  [GESTURES.TWO_HAND_HEART]: {
    title: 'FLOATING HEARTS',
    description: 'Your two-hand heart is filling the night with warmth.'
  },
  [GESTURES.ENERGY_ORB]: {
    title: 'ENERGY ORB',
    description: 'Charge palms together, then pull apart to explode!'
  },
  [GESTURES.FREEZE]: {
    title: 'TIME FROZEN',
    description: 'All particles are suspended in mid-air. Move to resume.'
  },
  [GESTURES.ROCK]: {
    title: 'NEON BEAT SHOW',
    description: 'Rock sign unleashed a pulsing neon light show!'
  },
  [GESTURES.THREE_FINGERS]: {
    title: 'METEOR SHOWER',
    description: 'Shooting stars are streaking across the night sky.'
  },
  [GESTURES.PEACE]: {
    title: 'PHOTO CAPTURE',
    description: 'Hold your pose for the 3-2-1 snapshot.'
  },
  [GESTURES.THUMBS_UP]: {
    title: 'FIREWORKS',
    description: 'Festive bursts lighting up the night sky.'
  },
  [GESTURES.PINCH]: {
    title: 'SNOWFALL',
    description: 'Your pinch is calling the snow.',
    drawTitle: 'AIR DRAWING',
    drawDescription: 'Move your pinch to paint a glowing snow trail.'
  },
  [GESTURES.OPEN_PALM]: {
    title: 'CRYSTAL GENERATION',
    description: 'Growing a holographic snowflake.'
  },
  [GESTURES.FIST]: {
    title: 'PARTICLE DESTRUCTION',
    description: 'Energy released into the atmosphere.',
    drawTitle: 'CANVAS CLEARED',
    drawDescription: 'Your glowing snow trail vanished into starlight.'
  },
  [GESTURES.INDEX]: {
    title: 'MAGIC WRITING',
    description: 'Merry Christmas is appearing.'
  },
  [GESTURES.HAND_DETECTED]: {
    title: 'ENERGY DETECTED',
    description: 'Your hand is interacting with Frostine.'
  },
  [GESTURES.NONE]: {
    title: 'SEARCHING...',
    description: 'Show your hand to begin.'
  }
};

function dist(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z || 0) - (b.z || 0);
  return Math.hypot(dx, dy, dz);
}

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function isFingerExtended(wrist, pip, tip) {
  return dist(wrist, tip) > dist(wrist, pip) * 1.15;
}

/**
 * Classify a single hand's 21 normalized MediaPipe landmarks.
 * Specific shapes are checked BEFORE general ones:
 *   1. THUMBS_UP (before FIST, thumb clearly extended upward)
 *   2. ROCK (index & pinky extended only)
 *   3. THREE_FINGERS (index, middle & ring extended only)
 *   4. PEACE (index & middle extended only, clearly separated)
 *   5. FIST (none extended)
 *   6. PINCH (thumb tip to index tip < palmSize * 0.28, middle/ring/pinky extended)
 *   7. INDEX (only index extended)
 *   8. OPEN_PALM (all four extended)
 *   9. HAND_DETECTED
 */
export function classifyHand(landmarks) {
  if (!landmarks || landmarks.length < 21) {
    return GESTURES.NONE;
  }

  const wrist = landmarks[0];
  const thumbMcp = landmarks[2];
  const thumbIp = landmarks[3];
  const thumbTip = landmarks[4];
  const indexMcp = landmarks[5];
  const indexPip = landmarks[6];
  const indexTip = landmarks[8];
  const middleMcp = landmarks[9];
  const middlePip = landmarks[10];
  const middleTip = landmarks[12];
  const ringPip = landmarks[14];
  const ringTip = landmarks[16];
  const pinkyPip = landmarks[18];
  const pinkyTip = landmarks[20];

  const palmSize = Math.max(dist2D(wrist, middleMcp), 1e-4);

  const indexExt = isFingerExtended(wrist, indexPip, indexTip);
  const middleExt = isFingerExtended(wrist, middlePip, middleTip);
  const ringExt = isFingerExtended(wrist, ringPip, ringTip);
  const pinkyExt = isFingerExtended(wrist, pinkyPip, pinkyTip);
  const extendedCount = (indexExt ? 1 : 0) + (middleExt ? 1 : 0) + (ringExt ? 1 : 0) + (pinkyExt ? 1 : 0);

  // 1. THUMBS_UP (before FIST)
  if (extendedCount === 0) {
    const thumbExtended =
      dist2D(wrist, thumbTip) > dist2D(wrist, thumbMcp) * 1.18 &&
      dist2D(thumbTip, indexMcp) > palmSize * 0.42;
    const verticalRise = thumbMcp.y - thumbTip.y;
    const horizontalDrift = Math.abs(thumbTip.x - thumbMcp.x);
    const clearlyUpward =
      thumbTip.y < thumbIp.y - palmSize * 0.04 &&
      verticalRise > palmSize * 0.28 &&
      verticalRise > horizontalDrift * 1.05;

    if (thumbExtended && clearlyUpward) {
      return GESTURES.THUMBS_UP;
    }

    // 5. FIST (checked here since extendedCount === 0)
    return GESTURES.FIST;
  }

  // 2. ROCK (index and pinky extended, middle and ring curled)
  if (indexExt && pinkyExt && !middleExt && !ringExt) {
    return GESTURES.ROCK;
  }

  // 3. THREE_FINGERS (index, middle, and ring extended, pinky curled)
  if (indexExt && middleExt && ringExt && !pinkyExt) {
    return GESTURES.THREE_FINGERS;
  }

  // 4. PEACE (index and middle only, clearly separated)
  if (indexExt && middleExt && !ringExt && !pinkyExt) {
    if (dist2D(indexTip, middleTip) > palmSize * 0.24) {
      return GESTURES.PEACE;
    }
  }

  // 6. PINCH (thumb tip to index tip < palmSize * 0.28, middle/ring/pinky extended)
  if (dist2D(thumbTip, indexTip) < palmSize * 0.28 && middleExt && ringExt && pinkyExt) {
    return GESTURES.PINCH;
  }

  // 7. INDEX (only index extended)
  if (indexExt && !middleExt && !ringExt && !pinkyExt) {
    return GESTURES.INDEX;
  }

  // 8. OPEN_PALM (all four extended)
  if (indexExt && middleExt && ringExt && pinkyExt) {
    return GESTURES.OPEN_PALM;
  }

  // 9. HAND_DETECTED
  return GESTURES.HAND_DETECTED;
}

/**
 * Detect whether two hands are forming a heart shape:
 * index fingertips close together near the top AND thumb tips close together below.
 */
export function detectTwoHandHeart(lmA, lmB) {
  if (!lmA || !lmB || lmA.length < 21 || lmB.length < 21) return null;

  const palmA = dist2D(lmA[0], lmA[9]);
  const palmB = dist2D(lmB[0], lmB[9]);
  const avgPalm = Math.max((palmA + palmB) * 0.5, 0.06);

  const indexDist = dist2D(lmA[8], lmB[8]);
  const thumbDist = dist2D(lmA[4], lmB[4]);
  const mcpDist = dist2D(lmA[5], lmB[5]);
  const wristDist = dist2D(lmA[0], lmB[0]);

  const indexMidY = (lmA[8].y + lmB[8].y) * 0.5;
  const thumbMidY = (lmA[4].y + lmB[4].y) * 0.5;
  const indexMidX = (lmA[8].x + lmB[8].x) * 0.5;
  const thumbMidX = (lmA[4].x + lmB[4].x) * 0.5;

  const closeTop = indexDist < avgPalm * 0.72;
  const closeBottom = thumbDist < avgPalm * 0.72;
  const heartOrientation = thumbMidY > indexMidY + avgPalm * 0.2;
  const horizontallyAligned = Math.abs(indexMidX - thumbMidX) < avgPalm * 0.85;
  // Require fingers/thumbs to arch inward toward each other (avoids matching two straight open palms)
  const archedInward = indexDist < mcpDist * 0.9 && thumbDist < wristDist * 0.82;

  if (closeTop && closeBottom && heartOrientation && horizontallyAligned && archedInward) {
    return {
      x: (indexMidX + thumbMidX) * 0.5,
      y: (indexMidY + thumbMidY) * 0.5
    };
  }
  return null;
}

/**
 * Multi-hand gesture tracker with:
 *  - Fast switching: 2 matching frames OR 80ms (whichever is first)
 *  - One Euro Filter smoothing interpolated at 60fps
 *  - Open-palm horizontal swipe wind impulse
 *  - Two-hand heart detection
 *  - Two-palm energy orb charge & explode state machine
 *  - Hold open palm still for 1.0s => freeze time
 */
export class MultiHandGestureTracker {
  constructor({
    stabilityFrames = 2,
    stabilityMs = 80,
    swipeThreshold = 0.032,
    swipeCooldownMs = 400,
    freezeHoldMs = 1000
  } = {}) {
    this.stabilityFrames = stabilityFrames;
    this.stabilityMs = stabilityMs;
    this.swipeThreshold = swipeThreshold;
    this.swipeCooldownMs = swipeCooldownMs;
    this.freezeHoldMs = freezeHoldMs;

    this.slots = [this.#createSlot(0), this.#createSlot(1)];

    // Energy orb state machine (two open palms close -> pulled apart)
    this.orbCharged = 0; // 0..1
    this.orbActive = false;
    this.orbPrevDist = null;
    this.orbCooldownUntil = 0;
  }

  #createSlot(id) {
    return {
      id,
      active: false,
      rawLandmarks: null,
      smoother: new HandLandmarkSmoother(),
      stableGesture: GESTURES.NONE,
      candidateGesture: GESTURES.NONE,
      candidateFrames: 0,
      candidateStartMs: 0,
      lastPalmX: null,
      lastPalmY: null,
      lastTimeMs: 0,
      lastSwipeMs: 0,
      stillAnchorX: null,
      stillAnchorY: null,
      stillStartMs: 0,
      isFrozen: false
    };
  }

  #palmCenter(landmarks) {
    const ids = [0, 5, 9, 13, 17];
    let x = 0;
    let y = 0;
    for (let i = 0; i < ids.length; i++) {
      x += landmarks[ids[i]].x;
      y += landmarks[ids[i]].y;
    }
    return { x: x / ids.length, y: y / ids.length };
  }

  /**
   * Process a new 30Hz detection result.
   */
  updateDetections(detectedHands, nowMs) {
    const hands = detectedHands || [];
    const assignments = [null, null];

    if (hands.length === 1) {
      const center = this.#palmCenter(hands[0]);
      let bestSlot = 0;
      let bestDist = Infinity;
      for (let s = 0; s < 2; s++) {
        const slot = this.slots[s];
        if (!slot.active || slot.lastPalmX === null) continue;
        const d = Math.hypot(center.x - slot.lastPalmX, center.y - slot.lastPalmY);
        if (d < bestDist) {
          bestDist = d;
          bestSlot = s;
        }
      }
      assignments[bestSlot] = hands[0];
    } else if (hands.length >= 2) {
      const c0 = this.#palmCenter(hands[0]);
      const c1 = this.#palmCenter(hands[1]);
      const s0 = this.slots[0];
      const s1 = this.slots[1];

      if (s0.active && s1.active && s0.lastPalmX !== null && s1.lastPalmX !== null) {
        const keepCost =
          Math.hypot(c0.x - s0.lastPalmX, c0.y - s0.lastPalmY) +
          Math.hypot(c1.x - s1.lastPalmX, c1.y - s1.lastPalmY);
        const swapCost =
          Math.hypot(c1.x - s0.lastPalmX, c1.y - s0.lastPalmY) +
          Math.hypot(c0.x - s1.lastPalmX, c0.y - s1.lastPalmY);

        if (swapCost < keepCost) {
          assignments[0] = hands[1];
          assignments[1] = hands[0];
        } else {
          assignments[0] = hands[0];
          assignments[1] = hands[1];
        }
      } else {
        if (c0.x >= c1.x) {
          assignments[0] = hands[0];
          assignments[1] = hands[1];
        } else {
          assignments[0] = hands[1];
          assignments[1] = hands[0];
        }
      }
    }

    let swipeImpulse = 0;

    for (let s = 0; s < 2; s++) {
      const slot = this.slots[s];
      const lm = assignments[s];

      if (!lm) {
        slot.active = false;
        slot.rawLandmarks = null;
        slot.smoother.reset();
        slot.candidateGesture = GESTURES.NONE;
        slot.candidateFrames = 0;
        slot.candidateStartMs = 0;
        slot.stableGesture = GESTURES.NONE;
        slot.lastPalmX = null;
        slot.lastPalmY = null;
        slot.lastTimeMs = 0;
        slot.stillAnchorX = null;
        slot.stillAnchorY = null;
        slot.stillStartMs = 0;
        slot.isFrozen = false;
        continue;
      }

      const rawGesture = classifyHand(lm);
      const center = this.#palmCenter(lm);

      // Fast gesture switching: 2 matching frames OR >= 80ms, whichever comes first
      if (!slot.active) {
        slot.active = true;
        slot.stableGesture = rawGesture === GESTURES.NONE ? GESTURES.HAND_DETECTED : rawGesture;
        slot.candidateGesture = rawGesture;
        slot.candidateFrames = 1;
        slot.candidateStartMs = nowMs;
      } else if (rawGesture === slot.candidateGesture) {
        slot.candidateFrames += 1;
        if (
          slot.candidateFrames >= this.stabilityFrames ||
          nowMs - slot.candidateStartMs >= this.stabilityMs
        ) {
          slot.stableGesture = rawGesture;
        }
      } else {
        slot.candidateGesture = rawGesture;
        slot.candidateFrames = 1;
        slot.candidateStartMs = nowMs;
      }

      // Open-palm swipe wind impulse
      if (slot.lastPalmX !== null && slot.lastTimeMs > 0 && slot.stableGesture === GESTURES.OPEN_PALM) {
        const dt = Math.max((nowMs - slot.lastTimeMs) / 1000, 0.008);
        const dxMirrored = (1 - center.x) - (1 - slot.lastPalmX);
        const speed = dxMirrored / dt;
        if (
          Math.abs(dxMirrored) > this.swipeThreshold &&
          Math.abs(speed) > 0.72 &&
          nowMs - slot.lastSwipeMs > this.swipeCooldownMs
        ) {
          swipeImpulse += Math.sign(dxMirrored) * Math.min(Math.abs(speed) * 0.85, 2.2);
          slot.lastSwipeMs = nowMs;
        }
      }

      // Open palm held still for 1.0s => Freeze all particles in time
      if (slot.stableGesture === GESTURES.OPEN_PALM) {
        if (slot.stillAnchorX === null) {
          slot.stillAnchorX = center.x;
          slot.stillAnchorY = center.y;
          slot.stillStartMs = nowMs;
          slot.isFrozen = false;
        } else {
          const drift = Math.hypot(center.x - slot.stillAnchorX, center.y - slot.stillAnchorY);
          if (drift > 0.03) {
            slot.stillAnchorX = center.x;
            slot.stillAnchorY = center.y;
            slot.stillStartMs = nowMs;
            slot.isFrozen = false;
          } else if (nowMs - slot.stillStartMs >= this.freezeHoldMs) {
            slot.isFrozen = true;
          }
        }
      } else {
        slot.stillAnchorX = null;
        slot.stillAnchorY = null;
        slot.stillStartMs = 0;
        slot.isFrozen = false;
      }

      slot.rawLandmarks = lm;
      slot.lastPalmX = center.x;
      slot.lastPalmY = center.y;
      slot.lastTimeMs = nowMs;
    }

    return swipeImpulse;
  }

  /**
   * Sample smoothed 60fps hand state + two-hand combos (heart, energy orb, freeze).
   */
  sample(nowMs) {
    const activeHands = [];

    for (let s = 0; s < 2; s++) {
      const slot = this.slots[s];
      if (!slot.active || !slot.rawLandmarks) continue;

      const smoothed = slot.smoother.smooth(slot.rawLandmarks, nowMs);
      const palm = this.#palmCenter(smoothed);
      activeHands.push({
        slotId: slot.id,
        landmarks: smoothed,
        palmNormalized: palm,
        gesture: slot.stableGesture,
        isFrozen: slot.isFrozen
      });
    }

    // Two-hand combos checked BEFORE general shapes
    let heartPoint = null;
    let orbState = { active: false, charge: 0, explode: false, x: 0.5, y: 0.5 };
    let timeFrozen = false;

    if (activeHands.length === 2) {
      const h0 = activeHands[0];
      const h1 = activeHands[1];

      // 1. Two-hand heart
      heartPoint = detectTwoHandHeart(h0.landmarks, h1.landmarks);

      // 2. Energy orb (two open palms together then pulled apart)
      const bothOpen = h0.gesture === GESTURES.OPEN_PALM && h1.gesture === GESTURES.OPEN_PALM && !heartPoint;
      if (bothOpen) {
        const palmDist = Math.hypot(
          h0.palmNormalized.x - h1.palmNormalized.x,
          h0.palmNormalized.y - h1.palmNormalized.y
        );
        const midX = (h0.palmNormalized.x + h1.palmNormalized.x) * 0.5;
        const midY = (h0.palmNormalized.y + h1.palmNormalized.y) * 0.5;
        const expandSpeed = this.orbPrevDist !== null ? palmDist - this.orbPrevDist : 0;
        this.orbPrevDist = palmDist;

        if (nowMs >= this.orbCooldownUntil) {
          if (palmDist < 0.24) {
            this.orbActive = true;
            this.orbCharged = Math.min(1, this.orbCharged + 0.045);
          } else if (this.orbActive && this.orbCharged >= 0.42 && (palmDist > 0.36 || expandSpeed > 0.055)) {
            orbState = { active: false, charge: this.orbCharged, explode: true, x: midX, y: midY };
            this.orbActive = false;
            this.orbCharged = 0;
            this.orbCooldownUntil = nowMs + 1100;
          } else if (this.orbActive && palmDist >= 0.24 && palmDist <= 0.36) {
            this.orbCharged = Math.min(1, this.orbCharged + 0.015);
          }
        }

        if (this.orbActive && !orbState.explode) {
          orbState = { active: true, charge: this.orbCharged, explode: false, x: midX, y: midY };
        }
      } else {
        this.orbActive = false;
        this.orbCharged = Math.max(0, this.orbCharged - 0.08);
        this.orbPrevDist = null;
      }

      // Freeze only when not actively charging/exploding orb or making heart
      if (!heartPoint && !this.orbActive && !orbState.explode) {
        timeFrozen = h0.isFrozen && h1.isFrozen;
      }
    } else {
      this.orbActive = false;
      this.orbCharged = 0;
      this.orbPrevDist = null;
      if (activeHands.length === 1) {
        timeFrozen = activeHands[0].isFrozen;
      }
    }

    return {
      hands: activeHands,
      heartPoint,
      orbState,
      timeFrozen
    };
  }

  reset() {
    this.slots = [this.#createSlot(0), this.#createSlot(1)];
    this.orbCharged = 0;
    this.orbActive = false;
    this.orbPrevDist = null;
    this.orbCooldownUntil = 0;
  }
}
