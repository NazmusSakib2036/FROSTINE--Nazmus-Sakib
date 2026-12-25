const REVEAL_DURATION = 3.0;
const MAX_SPARKLES = 110;

/**
 * Magic Writing Canvas 2D layer — zero `shadowBlur` for blazing 60fps!
 * Renders "Merry Christmas" (or a custom message) in bold Georgia with layered
 * glowing stroke passes, revealed left-to-right with a curved wipe over ~3s.
 * Supports `setFrozen(true)` to freeze all twinkling sparkles in mid-air.
 */
export class ChristmasWriting {
  constructor(canvas, themePalette) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.theme = themePalette;

    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.message = 'Merry Christmas';
    this.lines = ['Merry Christmas'];
    this.fontSize = 84;
    this.lineHeight = 98;
    this.bounds = { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };

    this.visible = false;
    this.frozen = false;
    this.progress = 0;
    this.completed = false;
    this.sparkles = [];
    this._elapsed = 0;
    this._emitAccum = 0;

    this.resize(this.width, this.height);
  }

  resize(width, height, dprOverride) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.dpr = dprOverride || Math.min(window.devicePixelRatio || 1, 2);

    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this._layoutText();
  }

  setTheme(themePalette) {
    this.theme = themePalette;
  }

  setFrozen(frozen) {
    this.frozen = Boolean(frozen);
  }

  setMessage(text) {
    const cleaned = (text || '').trim().slice(0, 42);
    this.message = cleaned || 'Merry Christmas';
    this._layoutText();
  }

  triggerReveal(restart = false) {
    if (!this.visible || restart) {
      this.visible = true;
      this.progress = 0;
      this.completed = false;
      this.sparkles = [];
      this._emitAccum = 0;
      this._layoutText();
      return true;
    }
    return false;
  }

  clear() {
    this.visible = false;
    this.progress = 0;
    this.completed = false;
    this.sparkles = [];
    this.ctx.clearRect(0, 0, this.width, this.height);
  }

  _layoutText() {
    const ctx = this.ctx;
    const isMobile = this.width < 700;
    const maxAllowedWidth = Math.min(this.width * (isMobile ? 0.88 : 0.78), 1080);

    const words = this.message.split(/\s+/).filter(Boolean);
    let candidateLines = [this.message];
    if (words.length >= 2 && (this.message.length > 18 || isMobile)) {
      let bestSplit = 1;
      let bestDiff = Infinity;
      for (let i = 1; i < words.length; i++) {
        const diff = Math.abs(words.slice(0, i).join(' ').length - words.slice(i).join(' ').length);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestSplit = i;
        }
      }
      candidateLines = [words.slice(0, bestSplit).join(' '), words.slice(bestSplit).join(' ')];
    }

    let fontSize = isMobile
      ? Math.max(36, Math.min(64, this.width * 0.135))
      : Math.max(58, Math.min(116, this.width * 0.088));

    const measureMax = (lines, size) => {
      ctx.font = `700 ${size}px Georgia, "Times New Roman", serif`;
      let maxW = 0;
      for (let i = 0; i < lines.length; i++) {
        maxW = Math.max(maxW, ctx.measureText(lines[i]).width);
      }
      return maxW;
    };

    let chosenLines = candidateLines;
    if (!isMobile && measureMax([this.message], fontSize) <= maxAllowedWidth) {
      chosenLines = [this.message];
    }

    let maxWidth = measureMax(chosenLines, fontSize);
    while (maxWidth > maxAllowedWidth && fontSize > 26) {
      fontSize -= 2;
      maxWidth = measureMax(chosenLines, fontSize);
    }

    this.lines = chosenLines;
    this.fontSize = fontSize;
    this.lineHeight = fontSize * 1.18;

    const totalHeight = this.lines.length * this.lineHeight;
    const centerX = this.width * 0.5;
    const centerY = isMobile ? this.height * 0.4 : this.height * 0.46;

    this.bounds = {
      left: centerX - maxWidth * 0.5 - 24,
      right: centerX + maxWidth * 0.5 + 24,
      top: centerY - totalHeight * 0.5 - 12,
      bottom: centerY + totalHeight * 0.5 + 12,
      width: maxWidth + 48,
      height: totalHeight + 24,
      centerX,
      centerY
    };
  }

  _spawnSparkle(x, y, alongEdge = false) {
    if (this.sparkles.length >= MAX_SPARKLES) {
      this.sparkles.shift();
    }
    const isGold = Math.random() < 0.58;
    this.sparkles.push({
      x,
      y,
      vx: alongEdge ? (Math.random() - 0.35) * 28 : (Math.random() - 0.5) * 8,
      vy: alongEdge ? -12 - Math.random() * 28 : -4 + (Math.random() - 0.5) * 10,
      size: alongEdge ? 4.5 + Math.random() * 7.5 : 3 + Math.random() * 6.5,
      age: 0,
      life: alongEdge ? 0.65 + Math.random() * 0.75 : 1.4 + Math.random() * 1.9,
      phase: Math.random() * Math.PI * 2,
      color: isGold ? (this.theme.sparkleGold || '#ffd966') : (this.theme.sparkleWhite || '#ffffff'),
      rotation: Math.random() * Math.PI * 0.25
    });
  }

  _drawStarPath(ctx, radius) {
    const inner = radius * 0.22;
    ctx.beginPath();
    ctx.moveTo(0, -radius);
    ctx.quadraticCurveTo(inner, -inner, radius, 0);
    ctx.quadraticCurveTo(inner, inner, 0, radius);
    ctx.quadraticCurveTo(-inner, inner, -radius, 0);
    ctx.quadraticCurveTo(-inner, -inner, 0, -radius);
    ctx.closePath();
  }

  _drawFourPointStar(ctx, x, y, radius, color, alpha, rotation = 0) {
    if (alpha <= 0.01 || radius <= 0.2) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    ctx.fillStyle = color;

    // Fast layered glow (zero shadowBlur!)
    ctx.globalAlpha = alpha * 0.26;
    this._drawStarPath(ctx, radius * 1.85);
    ctx.fill();

    ctx.globalAlpha = alpha;
    this._drawStarPath(ctx, radius);
    ctx.fill();
    ctx.restore();
  }

  update(dt) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    if (!this.visible) return;

    const simDt = this.frozen ? 0 : Math.min(Math.max(dt, 0.001), 0.05);
    this._elapsed += simDt;

    if (!this.completed && simDt > 0) {
      this.progress = Math.min(1, this.progress + simDt / REVEAL_DURATION);
      if (this.progress >= 1) this.completed = true;
    }

    const ease = this.progress < 1 ? 1 - Math.pow(1 - this.progress, 2.2) : 1;
    const edgeX = this.bounds.left + this.bounds.width * ease;

    if (simDt > 0) {
      if (!this.completed) {
        this._emitAccum += simDt * 68;
        while (this._emitAccum >= 1) {
          this._emitAccum -= 1;
          const y = this.bounds.top + Math.random() * this.bounds.height;
          const curveOffset = Math.sin(((y - this.bounds.top) / Math.max(1, this.bounds.height)) * Math.PI) * 28;
          this._spawnSparkle(edgeX + curveOffset * 0.45 + (Math.random() - 0.5) * 18, y, true);
        }
      } else if (this.sparkles.length < MAX_SPARKLES) {
        this._emitAccum += simDt * 22;
        while (this._emitAccum >= 1 && this.sparkles.length < MAX_SPARKLES) {
          this._emitAccum -= 1;
          const sx = this.bounds.left - 14 + Math.random() * (this.bounds.width + 28);
          const sy = this.bounds.top - 10 + Math.random() * (this.bounds.height + 20);
          this._spawnSparkle(sx, sy, false);
        }
      }
    }

    // Layered multi-pass text glow (zero shadowBlur!)
    const { top, bottom, height, centerX, centerY } = this.bounds;
    const curveAmp = this.completed ? 0 : 34;

    ctx.save();
    if (!this.completed) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(edgeX - curveAmp * 0.5, 0);
      ctx.bezierCurveTo(
        edgeX + curveAmp,
        top + height * 0.25,
        edgeX + curveAmp,
        top + height * 0.75,
        edgeX - curveAmp * 0.5,
        this.height
      );
      ctx.lineTo(0, this.height);
      ctx.closePath();
      ctx.clip();
    }

    const startY = centerY - ((this.lines.length - 1) * this.lineHeight) * 0.5;
    ctx.font = `700 ${this.fontSize}px Georgia, "Times New Roman", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const mainFill = this.theme.writingColor || '#38bdf8';
    const outerGlow = this.theme.writingGlow || '#0284c7';
    const coreHighlight = this.theme.writingHighlight || '#e0f2fe';
    const breathe = 0.92 + Math.sin(this._elapsed * 2.4) * 0.08;

    // Wide soft outer halo stroke
    ctx.strokeStyle = outerGlow;
    ctx.lineWidth = Math.max(12, this.fontSize * 0.22);
    ctx.globalAlpha = 0.14 * breathe;
    for (let i = 0; i < this.lines.length; i++) {
      ctx.strokeText(this.lines[i], centerX, startY + i * this.lineHeight);
    }

    // Medium crisp glow stroke
    ctx.lineWidth = Math.max(5, this.fontSize * 0.09);
    ctx.globalAlpha = 0.34 * breathe;
    for (let i = 0; i < this.lines.length; i++) {
      ctx.strokeText(this.lines[i], centerX, startY + i * this.lineHeight);
    }

    // Solid bold Georgia fill
    ctx.globalAlpha = 1;
    ctx.fillStyle = mainFill;
    for (let i = 0; i < this.lines.length; i++) {
      ctx.fillText(this.lines[i], centerX, startY + i * this.lineHeight);
    }

    // Crisp bright edge highlight
    ctx.lineWidth = Math.max(0.9, this.fontSize * 0.016);
    ctx.strokeStyle = coreHighlight;
    ctx.globalAlpha = 0.48;
    for (let i = 0; i < this.lines.length; i++) {
      ctx.strokeText(this.lines[i], centerX, startY + i * this.lineHeight);
    }

    ctx.restore();

    if (!this.completed && this.progress > 0.01) {
      const midY = (top + bottom) * 0.5 + Math.sin(this._elapsed * 9) * (height * 0.18);
      this._drawFourPointStar(ctx, edgeX + 18, midY, 15, '#ffffff', 0.92, this._elapsed * 2.2);
      this._drawFourPointStar(ctx, edgeX + 18, midY, 9, this.theme.sparkleGold || '#ffd966', 0.95, -this._elapsed * 2.6);
    }

    for (let i = this.sparkles.length - 1; i >= 0; i--) {
      const s = this.sparkles[i];
      if (simDt > 0) {
        s.age += simDt;
        if (s.age >= s.life) {
          this.sparkles.splice(i, 1);
          continue;
        }
        s.x += s.vx * simDt;
        s.y += s.vy * simDt;
      }

      const t = s.age / s.life;
      const envelope = Math.sin(t * Math.PI);
      const twinkle = 0.55 + 0.45 * Math.sin(this._elapsed * 8.5 + s.phase);
      this._drawFourPointStar(ctx, s.x, s.y, s.size * (0.7 + 0.35 * twinkle), s.color, envelope * twinkle, s.rotation);
    }
  }
}
