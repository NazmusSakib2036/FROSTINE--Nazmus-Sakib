import * as THREE from 'three';

const MAX_SNOWFLAKES = 220;
const MAX_SHATTER_PARTICLES = 800;
const SHATTER_BURST_COUNT = 220;
const SHATTER_LIFETIME = 1.5;

const MAX_FIREWORK_PARTICLES = 900;
const FIREWORK_BURST_COUNT = 78;

const MAX_METEORS = 18;
const MAX_HEARTS = 110;
const MAX_ORB_SPARKS = 260;

const BASE_CRYSTAL_ARM_PX = 175;

/* ============================================================================
   GLSL Shaders (procedural crisp shapes — zero texture downloads, blazing fast)
   ============================================================================ */
const PARTICLE_VERT = `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    vAlpha = aAlpha;
    vColor = aColor;
    gl_PointSize = aSize;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const PARTICLE_FRAG = `
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    if (vAlpha <= 0.005) discard;
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;
    float core = smoothstep(0.5, 0.0, d);
    float glow = pow(core, 2.0);
    vec3 col = mix(vColor, vec3(1.0), pow(core, 4.8) * 0.65);
    gl_FragColor = vec4(col, glow * vAlpha);
  }
`;

// Crisp 6-armed branched snowflake shader rendered via a single THREE.Points call
const SNOW_VERT = `
  attribute float aSize;
  attribute float aAngle;
  attribute float aAlpha;
  varying float vAngle;
  varying float vAlpha;

  void main() {
    vAngle = aAngle;
    vAlpha = aAlpha;
    gl_PointSize = aSize;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SNOW_FRAG = `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vAngle;
  varying float vAlpha;

  float sdSeg(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a;
    vec2 ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h);
  }

  void main() {
    float alpha = vAlpha * uOpacity;
    if (alpha <= 0.01) discard;

    vec2 p = (gl_PointCoord - 0.5) * 2.0;
    float c = cos(vAngle);
    float s = sin(vAngle);
    p = mat2(c, -s, s, c) * p;

    // Fold into 6-fold rotational symmetry
    float angle = atan(p.y, p.x);
    float sector = 3.14159265 / 3.0;
    angle = mod(angle + sector * 0.5, sector) - sector * 0.5;
    float r = length(p);
    if (r > 1.0) discard;

    vec2 q = vec2(cos(angle), abs(sin(angle))) * r;
    float d = sdSeg(q, vec2(0.0), vec2(0.88, 0.0));
    d = min(d, sdSeg(q, vec2(0.52, 0.0), vec2(0.74, 0.24)));

    float arm = smoothstep(0.095, 0.018, d);
    float centerGlow = smoothstep(0.28, 0.0, r) * 0.5;
    float intensity = clamp(arm + centerGlow, 0.0, 1.0);
    if (intensity <= 0.02) discard;

    vec3 col = mix(uColor, vec3(1.0), arm * 0.55);
    gl_FragColor = vec4(col, intensity * alpha);
  }
`;

// Crisp glowing SDF heart shader rendered via THREE.Points
const HEART_VERT = `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    vAlpha = aAlpha;
    vColor = aColor;
    gl_PointSize = aSize;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const HEART_FRAG = `
  varying float vAlpha;
  varying vec3 vColor;

  float dot2(vec2 v) { return dot(v, v); }

  float sdHeart(vec2 p) {
    p.x = abs(p.x);
    if (p.y + p.x > 1.0)
      return sqrt(dot2(p - vec2(0.25, 0.75))) - sqrt(2.0) / 4.0;
    return sqrt(min(dot2(p - vec2(0.0, 1.0)),
                    dot2(p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
  }

  void main() {
    if (vAlpha <= 0.01) discard;
    vec2 p = gl_PointCoord - vec2(0.5);
    p.x *= 2.55;
    p.y = -p.y * 2.55 + 0.58;
    float d = sdHeart(p);
    float fill = smoothstep(0.07, -0.05, d);
    float halo = smoothstep(0.45, 0.0, d) * 0.42;
    float a = clamp(fill + halo, 0.0, 1.0) * vAlpha;
    if (a <= 0.01) discard;
    vec3 col = mix(vColor, vec3(1.0, 0.92, 0.96), smoothstep(0.02, -0.32, d) * 0.45);
    gl_FragColor = vec4(col, a);
  }
`;

/**
 * Shared Three.js GPU-accelerated visual effects engine for FROSTINE:
 *  - Snowfall (Points + 6-arm crystal SDF shader + swipe wind)
 *  - Prebuilt holographic 3D crystal snowflake (two-hand resizable)
 *  - Particle shatter bursts (max 800, 1.5s fade)
 *  - Festive fireworks (Thumbs Up)
 *  - Meteor shower (Three Fingers)
 *  - Floating hearts (Two-Hand Heart)
 *  - Charging & exploding Energy Orb (Two Palms Together → Apart)
 *  - Neon Beat Light Show (Rock Sign)
 *  - Freeze Time (Open Palm held still 1s)
 *  - Adaptive quality scaling below 45 FPS
 */
export class FrostineHologram {
  constructor(canvas, themePalette) {
    this.canvas = canvas;
    this.theme = themePalette;
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.baseDpr = Math.min(window.devicePixelRatio || 1, 2);
    this.currentDpr = this.baseDpr;
    this.qualityScale = 1.0;

    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(
      -this.width * 0.5,
      this.width * 0.5,
      this.height * 0.5,
      -this.height * 0.5,
      -1000,
      1000
    );
    this.camera.position.z = 500;

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.setSize(this.width, this.height, false);

    this._geometries = [];
    this._materials = [];
    this._elapsed = 0;
    this.frozen = false;
    this.windVelocity = 0;

    // 1. Snowfall (THREE.Points)
    this.snowActive = false;
    this.snowOpacity = 0;
    this._initSnowfall();

    // 2. Prebuilt crystal snowflake
    this.crystalVisible = false;
    this.crystalScale = 0;
    this.crystalTargetScale = 1;
    this.crystalX = 0;
    this.crystalY = 0;
    this.crystalTargetX = 0;
    this.crystalTargetY = 0;
    this._initCrystal();

    // 3. Shatter particle pool (max 800)
    this.shatterCursor = 0;
    this._initShatterSystem();

    // 4. Fireworks system
    this.fireworksActive = false;
    this.fireworkCooldown = 0;
    this.fireworkCursor = 0;
    this.rockets = [];
    this._initFireworksSystem();

    // 5. Meteor shower (Three Fingers)
    this.meteorsActive = false;
    this.meteorCooldown = 0;
    this._initMeteors();

    // 6. Floating hearts (Two-Hand Heart)
    this.heartsActive = false;
    this.heartSpawnAccum = 0;
    this.heartCursor = 0;
    this._initHearts();

    // 7. Energy orb & shockwave (Two palms together -> apart)
    this.orbSparkCursor = 0;
    this.shockwaveAge = 99;
    this.shockwaveOrigin = { x: 0, y: 0 };
    this._initEnergyOrb();

    // 8. Neon beat light show (Rock sign)
    this.neonActive = false;
    this.neonAlpha = 0;
    this.beatPhase = 0;
    this._initNeonBeatShow();
  }

  _trackGeo(g) {
    this._geometries.push(g);
    return g;
  }

  _trackMat(m) {
    this._materials.push(m);
    return m;
  }

  /* ------------------------------------------------------------------------
     1. Snowfall (THREE.Points SDF shader)
     ------------------------------------------------------------------------ */
  _initSnowfall() {
    this.snowPos = new Float32Array(MAX_SNOWFLAKES * 3);
    this.snowSize = new Float32Array(MAX_SNOWFLAKES);
    this.snowAngle = new Float32Array(MAX_SNOWFLAKES);
    this.snowAlpha = new Float32Array(MAX_SNOWFLAKES);
    this.snowData = new Array(MAX_SNOWFLAKES);

    const halfW = this.width * 0.5 + 45;
    const halfH = this.height * 0.5 + 45;

    for (let i = 0; i < MAX_SNOWFLAKES; i++) {
      const sizePx = 14 + Math.random() * 24;
      this.snowData[i] = {
        x: (Math.random() * 2 - 1) * halfW,
        y: (Math.random() * 2 - 1) * halfH,
        z: (Math.random() - 0.5) * 30,
        size: sizePx,
        speed: 48 + Math.random() * 98,
        driftAmp: 12 + Math.random() * 34,
        driftFreq: 0.6 + Math.random() * 1.4,
        driftPhase: Math.random() * Math.PI * 2,
        angle: Math.random() * Math.PI * 2,
        spin: (Math.random() * 2 - 1) * 1.4,
        alpha: 0.55 + Math.random() * 0.45
      };
      this.snowPos[i * 3] = this.snowData[i].x;
      this.snowPos[i * 3 + 1] = this.snowData[i].y;
      this.snowPos[i * 3 + 2] = this.snowData[i].z;
      this.snowSize[i] = sizePx * this.currentDpr;
      this.snowAngle[i] = this.snowData[i].angle;
      this.snowAlpha[i] = this.snowData[i].alpha;
    }

    const geo = this._trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(this.snowPos, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.snowSize, 1));
    geo.setAttribute('aAngle', new THREE.BufferAttribute(this.snowAngle, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.snowAlpha, 1));

    this.snowMaterial = this._trackMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(this.theme.snow) },
          uOpacity: { value: 0 }
        },
        vertexShader: SNOW_VERT,
        fragmentShader: SNOW_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );

    this.snowPoints = new THREE.Points(geo, this.snowMaterial);
    this.snowPoints.frustumCulled = false;
    this.snowPoints.visible = false;
    this.scene.add(this.snowPoints);
  }

  /* ------------------------------------------------------------------------
     2. Prebuilt Holographic Crystal Snowflake
     ------------------------------------------------------------------------ */
  _initCrystal() {
    this.crystalRoot = new THREE.Group();
    this.crystalRoot.visible = false;
    this.crystalRoot.scale.setScalar(0.001);
    this.scene.add(this.crystalRoot);

    this.crystalArmsGroup = new THREE.Group();
    this.crystalRoot.add(this.crystalArmsGroup);

    this.crystalRingsGroup = new THREE.Group();
    this.crystalRoot.add(this.crystalRingsGroup);

    this.crystalOuterMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(this.theme.crystalOuter),
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );

    this.crystalMidMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(this.theme.crystalMid),
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );

    this.crystalCoreMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(this.theme.crystalCore),
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );

    const addTube = (parent, start, end, outerR, midR, coreR) => {
      const curve = new THREE.LineCurve3(start, end);
      parent.add(new THREE.Mesh(this._trackGeo(new THREE.TubeGeometry(curve, 1, outerR, 6, false)), this.crystalOuterMat));
      parent.add(new THREE.Mesh(this._trackGeo(new THREE.TubeGeometry(curve, 1, midR, 6, false)), this.crystalMidMat));
      parent.add(new THREE.Mesh(this._trackGeo(new THREE.TubeGeometry(curve, 1, coreR, 5, false)), this.crystalCoreMat));
    };

    const armLen = BASE_CRYSTAL_ARM_PX;
    for (let i = 0; i < 6; i++) {
      const arm = new THREE.Group();
      arm.rotation.z = (i * Math.PI) / 3;

      addTube(arm, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, armLen, 0), 7.8, 3.6, 1.45);

      const b1Y = armLen * 0.42;
      const b1Len = armLen * 0.34;
      const b1A = Math.PI * 0.32;
      addTube(arm, new THREE.Vector3(0, b1Y, 0), new THREE.Vector3(-Math.sin(b1A) * b1Len, b1Y + Math.cos(b1A) * b1Len, 0), 5.4, 2.5, 1.0);
      addTube(arm, new THREE.Vector3(0, b1Y, 0), new THREE.Vector3(Math.sin(b1A) * b1Len, b1Y + Math.cos(b1A) * b1Len, 0), 5.4, 2.5, 1.0);

      const b2Y = armLen * 0.72;
      const b2Len = armLen * 0.24;
      const b2A = Math.PI * 0.34;
      addTube(arm, new THREE.Vector3(0, b2Y, 0), new THREE.Vector3(-Math.sin(b2A) * b2Len, b2Y + Math.cos(b2A) * b2Len, 0), 4.6, 2.1, 0.85);
      addTube(arm, new THREE.Vector3(0, b2Y, 0), new THREE.Vector3(Math.sin(b2A) * b2Len, b2Y + Math.cos(b2A) * b2Len, 0), 4.6, 2.1, 0.85);

      const tipMesh = new THREE.Mesh(this._trackGeo(new THREE.OctahedronGeometry(6.5, 0)), this.crystalCoreMat);
      tipMesh.position.set(0, armLen + 2, 0);
      arm.add(tipMesh);

      this.crystalArmsGroup.add(arm);
    }

    this.crystalArmsGroup.add(new THREE.Mesh(this._trackGeo(new THREE.SphereGeometry(14, 14, 14)), this.crystalCoreMat));
    this.crystalArmsGroup.add(new THREE.Mesh(this._trackGeo(new THREE.SphereGeometry(28, 14, 14)), this.crystalOuterMat));

    this.crystalRingsGroup.add(new THREE.Mesh(this._trackGeo(new THREE.TorusGeometry(46, 2.1, 8, 42)), this.crystalMidMat));
    this.crystalRingsGroup.add(new THREE.Mesh(this._trackGeo(new THREE.TorusGeometry(46, 5.2, 8, 42)), this.crystalOuterMat));
    this.crystalRingsGroup.add(new THREE.Mesh(this._trackGeo(new THREE.TorusGeometry(82, 1.5, 8, 6)), this.crystalMidMat));
    this.crystalRingsGroup.add(new THREE.Mesh(this._trackGeo(new THREE.TorusGeometry(82, 3.8, 8, 6)), this.crystalOuterMat));
  }

  /* ------------------------------------------------------------------------
     3. Shatter Particles (max 800)
     ------------------------------------------------------------------------ */
  _initShatterSystem() {
    this.shatterData = Array.from({ length: MAX_SHATTER_PARTICLES }, () => ({
      active: false, vx: 0, vy: 0, vz: 0, age: 0, life: SHATTER_LIFETIME, baseSize: 12
    }));
    this.shatterPos = new Float32Array(MAX_SHATTER_PARTICLES * 3);
    this.shatterCol = new Float32Array(MAX_SHATTER_PARTICLES * 3);
    this.shatterSize = new Float32Array(MAX_SHATTER_PARTICLES);
    this.shatterAlpha = new Float32Array(MAX_SHATTER_PARTICLES);

    const geo = this._trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(this.shatterPos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.shatterCol, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.shatterSize, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.shatterAlpha, 1));

    this.shatterPoints = new THREE.Points(
      geo,
      this._trackMat(
        new THREE.ShaderMaterial({
          vertexShader: PARTICLE_VERT,
          fragmentShader: PARTICLE_FRAG,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      )
    );
    this.shatterPoints.frustumCulled = false;
    this.scene.add(this.shatterPoints);
  }

  /* ------------------------------------------------------------------------
     4. Fireworks System (Thumbs Up)
     ------------------------------------------------------------------------ */
  _initFireworksSystem() {
    this.fwData = Array.from({ length: MAX_FIREWORK_PARTICLES }, () => ({
      active: false, vx: 0, vy: 0, vz: 0, age: 0, life: 1.2, baseSize: 10, drag: 1.8, gravity: 180
    }));
    this.fwPos = new Float32Array(MAX_FIREWORK_PARTICLES * 3);
    this.fwCol = new Float32Array(MAX_FIREWORK_PARTICLES * 3);
    this.fwSize = new Float32Array(MAX_FIREWORK_PARTICLES);
    this.fwAlpha = new Float32Array(MAX_FIREWORK_PARTICLES);

    const geo = this._trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(this.fwPos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.fwCol, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.fwSize, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.fwAlpha, 1));

    this.fwPoints = new THREE.Points(
      geo,
      this._trackMat(
        new THREE.ShaderMaterial({
          vertexShader: PARTICLE_VERT,
          fragmentShader: PARTICLE_FRAG,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      )
    );
    this.fwPoints.frustumCulled = false;
    this.scene.add(this.fwPoints);
  }

  /* ------------------------------------------------------------------------
     5. Meteor Shower (Three Fingers)
     ------------------------------------------------------------------------ */
  _initMeteors() {
    this.meteors = Array.from({ length: MAX_METEORS }, () => ({
      active: false, x: 0, y: 0, vx: 0, vy: 0, len: 120, age: 0, life: 1.0
    }));
    this.meteorLinePos = new Float32Array(MAX_METEORS * 2 * 3);
    this.meteorHeadPos = new Float32Array(MAX_METEORS * 3);
    this.meteorHeadCol = new Float32Array(MAX_METEORS * 3);
    this.meteorHeadSize = new Float32Array(MAX_METEORS);
    this.meteorHeadAlpha = new Float32Array(MAX_METEORS);

    const lineGeo = this._trackGeo(new THREE.BufferGeometry());
    lineGeo.setAttribute('position', new THREE.BufferAttribute(this.meteorLinePos, 3));
    this.meteorLineMat = this._trackMat(
      new THREE.LineBasicMaterial({
        color: new THREE.Color(this.theme.meteorTail || '#7ee8ff'),
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    this.meteorLines = new THREE.LineSegments(lineGeo, this.meteorLineMat);
    this.meteorLines.frustumCulled = false;
    this.scene.add(this.meteorLines);

    const headGeo = this._trackGeo(new THREE.BufferGeometry());
    headGeo.setAttribute('position', new THREE.BufferAttribute(this.meteorHeadPos, 3));
    headGeo.setAttribute('aColor', new THREE.BufferAttribute(this.meteorHeadCol, 3));
    headGeo.setAttribute('aSize', new THREE.BufferAttribute(this.meteorHeadSize, 1));
    headGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.meteorHeadAlpha, 1));
    this.meteorHeads = new THREE.Points(
      headGeo,
      this._trackMat(
        new THREE.ShaderMaterial({
          vertexShader: PARTICLE_VERT,
          fragmentShader: PARTICLE_FRAG,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      )
    );
    this.meteorHeads.frustumCulled = false;
    this.scene.add(this.meteorHeads);
  }

  /* ------------------------------------------------------------------------
     6. Floating Hearts (Two-Hand Heart)
     ------------------------------------------------------------------------ */
  _initHearts() {
    this.hearts = Array.from({ length: MAX_HEARTS }, () => ({
      active: false, x: 0, y: 0, vx: 0, vy: 0, swayAmp: 24, swayFreq: 2, phase: 0, age: 0, life: 3.0, size: 32
    }));
    this.heartPos = new Float32Array(MAX_HEARTS * 3);
    this.heartCol = new Float32Array(MAX_HEARTS * 3);
    this.heartSize = new Float32Array(MAX_HEARTS);
    this.heartAlpha = new Float32Array(MAX_HEARTS);

    const geo = this._trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(this.heartPos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.heartCol, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.heartSize, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.heartAlpha, 1));

    this.heartPoints = new THREE.Points(
      geo,
      this._trackMat(
        new THREE.ShaderMaterial({
          vertexShader: HEART_VERT,
          fragmentShader: HEART_FRAG,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      )
    );
    this.heartPoints.frustumCulled = false;
    this.scene.add(this.heartPoints);
  }

  /* ------------------------------------------------------------------------
     7. Energy Orb & Radial Shockwave (Two Open Palms Together -> Apart)
     ------------------------------------------------------------------------ */
  _initEnergyOrb() {
    this.orbGroup = new THREE.Group();
    this.orbGroup.visible = false;
    this.scene.add(this.orbGroup);

    this.orbCoreMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#ffffff'),
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    this.orbAuraMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(this.theme.crystalMid),
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    this.orbOuterMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(this.theme.neonA || '#38bdf8'),
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );

    this.orbGroup.add(new THREE.Mesh(this._trackGeo(new THREE.SphereGeometry(22, 18, 18)), this.orbCoreMat));
    this.orbGroup.add(new THREE.Mesh(this._trackGeo(new THREE.SphereGeometry(40, 18, 18)), this.orbAuraMat));
    this.orbRing1 = new THREE.Mesh(this._trackGeo(new THREE.TorusGeometry(54, 2.4, 8, 40)), this.orbAuraMat);
    this.orbRing2 = new THREE.Mesh(this._trackGeo(new THREE.TorusGeometry(66, 1.8, 8, 40)), this.orbOuterMat);
    this.orbRing2.rotation.x = Math.PI * 0.35;
    this.orbGroup.add(this.orbRing1, this.orbRing2);

    // Shockwave ring on explosion
    this.shockwaveMat = this._trackMat(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(this.theme.crystalMid),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    this.shockwaveMesh = new THREE.Mesh(this._trackGeo(new THREE.TorusGeometry(1, 0.08, 8, 48)), this.shockwaveMat);
    this.shockwaveMesh.visible = false;
    this.scene.add(this.shockwaveMesh);

    // Explosion sparks pool
    this.orbSparkData = Array.from({ length: MAX_ORB_SPARKS }, () => ({
      active: false, vx: 0, vy: 0, vz: 0, age: 0, life: 1.2, baseSize: 14
    }));
    this.orbSparkPos = new Float32Array(MAX_ORB_SPARKS * 3);
    this.orbSparkCol = new Float32Array(MAX_ORB_SPARKS * 3);
    this.orbSparkSize = new Float32Array(MAX_ORB_SPARKS);
    this.orbSparkAlpha = new Float32Array(MAX_ORB_SPARKS);

    const sparkGeo = this._trackGeo(new THREE.BufferGeometry());
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.orbSparkPos, 3));
    sparkGeo.setAttribute('aColor', new THREE.BufferAttribute(this.orbSparkCol, 3));
    sparkGeo.setAttribute('aSize', new THREE.BufferAttribute(this.orbSparkSize, 1));
    sparkGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.orbSparkAlpha, 1));

    this.orbSparkPoints = new THREE.Points(
      sparkGeo,
      this._trackMat(
        new THREE.ShaderMaterial({
          vertexShader: PARTICLE_VERT,
          fragmentShader: PARTICLE_FRAG,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      )
    );
    this.orbSparkPoints.frustumCulled = false;
    this.scene.add(this.orbSparkPoints);
  }

  /* ------------------------------------------------------------------------
     8. Neon Beat Light Show (Rock Sign)
     ------------------------------------------------------------------------ */
  _initNeonBeatShow() {
    this.neonGroup = new THREE.Group();
    this.neonGroup.visible = false;
    this.neonGroup.position.z = -40;
    this.scene.add(this.neonGroup);

    this.neonMatA = this._trackMat(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(this.theme.neonA || '#38bdf8'),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    this.neonMatB = this._trackMat(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(this.theme.neonB || '#818cf8'),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );

    // 8 sweeping radial laser beams
    this.neonBeams = new THREE.Group();
    const beamGeo = this._trackGeo(new THREE.PlaneGeometry(14, 1800));
    for (let i = 0; i < 8; i++) {
      const mat = i % 2 === 0 ? this.neonMatA : this.neonMatB;
      const beam = new THREE.Mesh(beamGeo, mat);
      beam.rotation.z = (i * Math.PI) / 4;
      this.neonBeams.add(beam);
    }
    this.neonGroup.add(this.neonBeams);

    // 3 rhythmic pulsing beat rings
    this.neonRings = [];
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(
        this._trackGeo(new THREE.TorusGeometry(90 + i * 75, 4.5 - i * 0.8, 8, 56)),
        i % 2 === 0 ? this.neonMatA : this.neonMatB
      );
      this.neonGroup.add(ring);
      this.neonRings.push(ring);
    }
  }

  /* ------------------------------------------------------------------------
     Public API
     ------------------------------------------------------------------------ */
  setTheme(themePalette) {
    this.theme = themePalette;
    this.snowMaterial.uniforms.uColor.value.set(themePalette.snow);
    this.crystalOuterMat.color.set(themePalette.crystalOuter);
    this.crystalMidMat.color.set(themePalette.crystalMid);
    this.crystalCoreMat.color.set(themePalette.crystalCore);
    this.meteorLineMat.color.set(themePalette.meteorTail || themePalette.snow);
    this.orbAuraMat.color.set(themePalette.crystalMid);
    this.orbOuterMat.color.set(themePalette.neonA || themePalette.crystalOuter);
    this.shockwaveMat.color.set(themePalette.crystalMid);
    this.neonMatA.color.set(themePalette.neonA || themePalette.crystalOuter);
    this.neonMatB.color.set(themePalette.neonB || themePalette.crystalMid);
  }

  setQualityScale(scale, targetDpr) {
    const clampedScale = Math.max(0.5, Math.min(1.0, scale));
    const clampedDpr = Math.max(1, Math.min(this.baseDpr, targetDpr));

    if (clampedScale !== this.qualityScale) {
      this.qualityScale = clampedScale;
      const snowCount = Math.max(90, Math.round(MAX_SNOWFLAKES * this.qualityScale));
      this.snowPoints.geometry.setDrawRange(0, snowCount);
    }
    if (Math.abs(clampedDpr - this.currentDpr) > 0.05) {
      this.currentDpr = clampedDpr;
      this.renderer.setPixelRatio(this.currentDpr);
      this.renderer.setSize(this.width, this.height, false);
      for (let i = 0; i < MAX_SNOWFLAKES; i++) {
        this.snowSize[i] = this.snowData[i].size * this.currentDpr;
      }
      this.snowPoints.geometry.attributes.aSize.needsUpdate = true;
    }
  }

  resize(width, height) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.baseDpr = Math.min(window.devicePixelRatio || 1, 2);
    this.currentDpr = Math.min(this.currentDpr, this.baseDpr);

    this.camera.left = -this.width * 0.5;
    this.camera.right = this.width * 0.5;
    this.camera.top = this.height * 0.5;
    this.camera.bottom = -this.height * 0.5;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.setSize(this.width, this.height, false);
  }

  setFrozen(frozen) {
    this.frozen = Boolean(frozen);
  }

  setSnowActive(active) {
    this.snowActive = Boolean(active);
  }

  applyWind(impulse) {
    if (!impulse) return;
    this.windVelocity = Math.max(-520, Math.min(520, this.windVelocity + impulse * 240));
  }

  setCrystalState({ visible, x, y, scaleMultiplier = 1 }) {
    if (visible) {
      if (!this.crystalVisible && this.crystalScale < 0.05) {
        this.crystalX = x;
        this.crystalY = y;
      }
      this.crystalVisible = true;
      this.crystalTargetX = x;
      this.crystalTargetY = y;
      this.crystalTargetScale = Math.max(0.45, Math.min(2.15, scaleMultiplier));
    } else {
      this.crystalVisible = false;
    }
  }

  triggerShatter() {
    if (this.crystalScale < 0.12) return false;
    const ox = this.crystalRoot.position.x;
    const oy = this.crystalRoot.position.y;
    const rScale = Math.max(0.55, this.crystalScale);
    const count = Math.round(SHATTER_BURST_COUNT * this.qualityScale);

    const primary = new THREE.Color(this.theme.shatter);
    const white = new THREE.Color('#ffffff');

    for (let i = 0; i < count; i++) {
      const idx = this.shatterCursor;
      this.shatterCursor = (this.shatterCursor + 1) % MAX_SHATTER_PARTICLES;

      const armA = ((i % 6) * Math.PI) / 3 + (Math.random() - 0.5) * 0.45;
      const dist = Math.random() * BASE_CRYSTAL_ARM_PX * rScale * 0.92;
      const burstA = armA + (Math.random() - 0.5) * 1.1;
      const speed = (140 + Math.random() * 340) * Math.max(0.8, rScale * 0.85);

      const p = this.shatterData[idx];
      p.active = true;
      p.age = 0;
      p.life = SHATTER_LIFETIME * (0.85 + Math.random() * 0.25);
      p.vx = Math.cos(burstA) * speed;
      p.vy = Math.sin(burstA) * speed + 40;
      p.vz = (Math.random() - 0.5) * 120;
      p.baseSize = (8 + Math.random() * 14) * this.currentDpr;

      const mix = Math.random() * 0.35;
      this.shatterPos[idx * 3] = ox + Math.cos(armA) * dist;
      this.shatterPos[idx * 3 + 1] = oy + Math.sin(armA) * dist;
      this.shatterPos[idx * 3 + 2] = (Math.random() - 0.5) * 24;
      this.shatterCol[idx * 3] = THREE.MathUtils.lerp(primary.r, white.r, mix);
      this.shatterCol[idx * 3 + 1] = THREE.MathUtils.lerp(primary.g, white.g, mix);
      this.shatterCol[idx * 3 + 2] = THREE.MathUtils.lerp(primary.b, white.b, mix);
      this.shatterSize[idx] = p.baseSize;
      this.shatterAlpha[idx] = 1;
    }

    this.crystalVisible = false;
    this.crystalScale = 0;
    this.crystalRoot.visible = false;
    this.crystalRoot.scale.setScalar(0.001);
    return true;
  }

  setFireworksActive(active) {
    const next = Boolean(active);
    if (next && !this.fireworksActive) {
      this.launchFirework();
      this.fireworkCooldown = 0.44;
    }
    this.fireworksActive = next;
  }

  launchFirework(customX = null) {
    const targetX = customX !== null ? customX : (Math.random() * 0.7 - 0.35) * this.width;
    const targetY = (0.1 + Math.random() * 0.28) * this.height;
    const startY = -this.height * 0.52;
    const palette = this.theme.fireworks;
    const colorHex = palette[Math.floor(Math.random() * palette.length)];

    this.rockets.push({
      x: targetX + (Math.random() - 0.5) * 90,
      y: startY,
      vx: (Math.random() - 0.5) * 45,
      vy: (targetY - startY) / 0.55,
      targetY,
      colorHex,
      trailTimer: 0
    });
  }

  _spawnFireworkSpark(x, y, vx, vy, color, size, life, drag = 1.6, gravity = 175) {
    const idx = this.fireworkCursor;
    this.fireworkCursor = (this.fireworkCursor + 1) % MAX_FIREWORK_PARTICLES;
    const p = this.fwData[idx];
    p.active = true;
    p.age = 0;
    p.life = life;
    p.vx = vx;
    p.vy = vy;
    p.vz = (Math.random() - 0.5) * 40;
    p.baseSize = size * this.currentDpr;
    p.drag = drag;
    p.gravity = gravity;

    this.fwPos[idx * 3] = x;
    this.fwPos[idx * 3 + 1] = y;
    this.fwPos[idx * 3 + 2] = 10;
    this.fwCol[idx * 3] = color.r;
    this.fwCol[idx * 3 + 1] = color.g;
    this.fwCol[idx * 3 + 2] = color.b;
    this.fwSize[idx] = p.baseSize;
    this.fwAlpha[idx] = 1;
  }

  _explodeFirework(x, y, primaryHex) {
    const palette = this.theme.fireworks;
    const c1 = new THREE.Color(primaryHex);
    const c2 = new THREE.Color(palette[Math.floor(Math.random() * palette.length)]);
    const white = new THREE.Color('#ffffff');
    const count = Math.round(FIREWORK_BURST_COUNT * this.qualityScale);

    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.14;
      const ring = i % 3 === 0 ? 0.62 : 1.0;
      const spd = (110 + Math.random() * 210) * ring;
      const col = i % 5 === 0 ? white : i % 2 === 0 ? c1 : c2;
      this._spawnFireworkSpark(x, y, Math.cos(a) * spd, Math.sin(a) * spd, col, 9 + Math.random() * 11, 1.0 + Math.random() * 0.6, 1.9, 185);
    }
  }

  setMeteorsActive(active) {
    this.meteorsActive = Boolean(active);
  }

  _spawnMeteor() {
    for (let i = 0; i < MAX_METEORS; i++) {
      const m = this.meteors[i];
      if (m.active) continue;
      m.active = true;
      m.x = (Math.random() * 1.15 - 0.35) * this.width;
      m.y = this.height * 0.56 + Math.random() * 60;
      const speed = 560 + Math.random() * 340;
      const angle = -Math.PI * 0.72 + (Math.random() - 0.5) * 0.14;
      m.vx = Math.cos(angle) * speed;
      m.vy = Math.sin(angle) * speed;
      m.len = 110 + Math.random() * 95;
      m.age = 0;
      m.life = 1.45;
      break;
    }
  }

  setHeartsActive(active, worldX = 0, worldY = 0) {
    this.heartsActive = Boolean(active);
    this.heartOriginX = worldX;
    this.heartOriginY = worldY;
  }

  _spawnHeart(ox, oy) {
    const idx = this.heartCursor;
    this.heartCursor = (this.heartCursor + 1) % MAX_HEARTS;
    const h = this.hearts[idx];
    h.active = true;
    h.x = ox + (Math.random() - 0.5) * 85;
    h.y = oy + (Math.random() - 0.5) * 40;
    h.vx = (Math.random() - 0.5) * 38;
    h.vy = 85 + Math.random() * 85;
    h.swayAmp = 18 + Math.random() * 28;
    h.swayFreq = 1.6 + Math.random() * 1.8;
    h.phase = Math.random() * Math.PI * 2;
    h.age = 0;
    h.life = 2.6 + Math.random() * 1.4;
    h.size = (24 + Math.random() * 28) * this.currentDpr;

    const palette = this.theme.hearts || ['#ff5c8a', '#ff88ad', '#fda4af', '#7ee8ff'];
    const c = new THREE.Color(palette[Math.floor(Math.random() * palette.length)]);
    this.heartCol[idx * 3] = c.r;
    this.heartCol[idx * 3 + 1] = c.g;
    this.heartCol[idx * 3 + 2] = c.b;
    this.heartSize[idx] = h.size;
    this.heartAlpha[idx] = 1;
  }

  updateEnergyOrb({ active, charge, x, y }) {
    if (!active || charge <= 0.02) {
      this.orbGroup.visible = false;
      return;
    }
    this.orbGroup.visible = true;
    this.orbGroup.position.set(x, y, 25);
    const scale = 0.35 + charge * 1.45 + Math.sin(this._elapsed * 14) * 0.07;
    this.orbGroup.scale.setScalar(scale);
    this.orbAuraMat.opacity = 0.35 + charge * 0.45;
    this.orbOuterMat.opacity = 0.25 + charge * 0.45;
  }

  explodeEnergyOrb(x, y) {
    this.orbGroup.visible = false;
    this.shockwaveOrigin.x = x;
    this.shockwaveOrigin.y = y;
    this.shockwaveAge = 0;
    this.shockwaveMesh.visible = true;
    this.shockwaveMesh.position.set(x, y, 30);

    const c1 = new THREE.Color(this.theme.crystalMid);
    const c2 = new THREE.Color(this.theme.neonA || '#38bdf8');
    const white = new THREE.Color('#ffffff');
    const count = Math.round(MAX_ORB_SPARKS * this.qualityScale);

    for (let i = 0; i < count; i++) {
      const idx = this.orbSparkCursor;
      this.orbSparkCursor = (this.orbSparkCursor + 1) % MAX_ORB_SPARKS;
      const a = Math.random() * Math.PI * 2;
      const speed = 150 + Math.random() * 520;
      const p = this.orbSparkData[idx];
      p.active = true;
      p.age = 0;
      p.life = 0.85 + Math.random() * 0.55;
      p.vx = Math.cos(a) * speed;
      p.vy = Math.sin(a) * speed;
      p.vz = (Math.random() - 0.5) * 100;
      p.baseSize = (10 + Math.random() * 18) * this.currentDpr;

      const col = i % 4 === 0 ? white : i % 2 === 0 ? c1 : c2;
      this.orbSparkPos[idx * 3] = x;
      this.orbSparkPos[idx * 3 + 1] = y;
      this.orbSparkPos[idx * 3 + 2] = 28;
      this.orbSparkCol[idx * 3] = col.r;
      this.orbSparkCol[idx * 3 + 1] = col.g;
      this.orbSparkCol[idx * 3 + 2] = col.b;
      this.orbSparkSize[idx] = p.baseSize;
      this.orbSparkAlpha[idx] = 1;
    }
  }

  setNeonActive(active) {
    this.neonActive = Boolean(active);
  }

  /* ------------------------------------------------------------------------
     Main Render & Simulation Step
     ------------------------------------------------------------------------ */
  update(dt, { onFireworkBurst, onBeatPulse } = {}) {
    const rawDt = Math.min(Math.max(dt, 0.001), 0.05);
    const simDt = this.frozen ? 0 : rawDt; // Hold palm 1s freezes ALL particles in time!
    this._elapsed += simDt;

    // 1. Wind decay & snowfall
    if (!this.frozen) {
      this.windVelocity *= Math.exp(-1.7 * simDt);
      if (Math.abs(this.windVelocity) < 0.5) this.windVelocity = 0;
    }

    const targetSnowOp = this.snowActive ? 0.94 : 0;
    this.snowOpacity += (targetSnowOp - this.snowOpacity) * (1 - Math.exp(-(this.snowActive ? 7.5 : 4.5) * rawDt));
    this.snowMaterial.uniforms.uOpacity.value = this.snowOpacity;
    this.snowPoints.visible = this.snowOpacity > 0.01;

    if (this.snowPoints.visible && simDt > 0) {
      const halfW = this.width * 0.5 + 45;
      const halfH = this.height * 0.5 + 45;
      const activeSnowCount = Math.max(90, Math.round(MAX_SNOWFLAKES * this.qualityScale));

      for (let i = 0; i < activeSnowCount; i++) {
        const f = this.snowData[i];
        f.y -= f.speed * simDt;
        const drift = Math.sin(this._elapsed * f.driftFreq + f.driftPhase) * f.driftAmp;
        f.x += (drift + this.windVelocity) * simDt;
        f.angle += (f.spin + this.windVelocity * 0.008) * simDt;

        if (f.y < -halfH) {
          f.y = halfH + 15;
          f.x = (Math.random() * 2 - 1) * halfW;
        }
        if (f.x > halfW) f.x -= halfW * 2;
        if (f.x < -halfW) f.x += halfW * 2;

        this.snowPos[i * 3] = f.x;
        this.snowPos[i * 3 + 1] = f.y;
        this.snowAngle[i] = f.angle;
      }
      this.snowPoints.geometry.attributes.position.needsUpdate = true;
      this.snowPoints.geometry.attributes.aAngle.needsUpdate = true;
    }

    // 2. Holographic crystal snowflake
    const targetScale = this.crystalVisible ? this.crystalTargetScale : 0;
    this.crystalScale += (targetScale - this.crystalScale) * (1 - Math.exp(-(this.crystalVisible ? 7.6 : 6.2) * rawDt));
    if (this.crystalScale > 0.015) {
      this.crystalRoot.visible = true;
      const posRate = 1 - Math.exp(-12 * rawDt);
      this.crystalX += (this.crystalTargetX - this.crystalX) * posRate;
      this.crystalY += (this.crystalTargetY - this.crystalY) * posRate;
      this.crystalRoot.position.set(this.crystalX, this.crystalY, 0);
      this.crystalRoot.scale.setScalar(this.crystalScale);
      if (simDt > 0) {
        this.crystalArmsGroup.rotation.z += simDt * 0.48;
        this.crystalRingsGroup.rotation.z -= simDt * 0.3;
      }
      const pulse = 0.88 + Math.sin(this._elapsed * 3.2) * 0.12;
      this.crystalOuterMat.opacity = 0.34 * pulse;
    } else if (!this.crystalVisible) {
      this.crystalRoot.visible = false;
      this.crystalScale = 0;
    }

    // 3. Shatter particles
    if (simDt > 0) {
      let dirty = false;
      for (let i = 0; i < MAX_SHATTER_PARTICLES; i++) {
        const p = this.shatterData[i];
        if (!p.active) continue;
        dirty = true;
        p.age += simDt;
        if (p.age >= p.life) {
          p.active = false;
          this.shatterAlpha[i] = 0;
          continue;
        }
        const t = p.age / p.life;
        const drag = Math.exp(-1.55 * simDt);
        p.vx *= drag;
        p.vy = p.vy * drag - 120 * simDt;
        p.vz *= drag;
        this.shatterPos[i * 3] += p.vx * simDt;
        this.shatterPos[i * 3 + 1] += p.vy * simDt;
        this.shatterPos[i * 3 + 2] += p.vz * simDt;
        this.shatterAlpha[i] = Math.pow(1 - t, 1.45);
        this.shatterSize[i] = p.baseSize * (1 - t * 0.55);
      }
      if (dirty) {
        this.shatterPoints.geometry.attributes.position.needsUpdate = true;
        this.shatterPoints.geometry.attributes.aAlpha.needsUpdate = true;
        this.shatterPoints.geometry.attributes.aSize.needsUpdate = true;
      }
    }

    // 4. Fireworks
    if (simDt > 0) {
      if (this.fireworksActive) {
        this.fireworkCooldown -= simDt;
        if (this.fireworkCooldown <= 0) {
          this.launchFirework();
          this.fireworkCooldown = 0.45 + Math.random() * 0.32;
        }
      }

      const white = new THREE.Color('#ffffff');
      for (let i = this.rockets.length - 1; i >= 0; i--) {
        const r = this.rockets[i];
        r.x += r.vx * simDt;
        r.y += r.vy * simDt;
        r.trailTimer -= simDt;
        if (r.trailTimer <= 0) {
          this._spawnFireworkSpark(r.x, r.y, (Math.random() - 0.5) * 18, -40, white, 6, 0.32, 2.0, 60);
          r.trailTimer = 0.028;
        }
        if (r.y >= r.targetY) {
          this._explodeFirework(r.x, r.y, r.colorHex);
          if (onFireworkBurst) onFireworkBurst();
          this.rockets.splice(i, 1);
        }
      }

      let fwDirty = false;
      for (let i = 0; i < MAX_FIREWORK_PARTICLES; i++) {
        const p = this.fwData[i];
        if (!p.active) continue;
        fwDirty = true;
        p.age += simDt;
        if (p.age >= p.life) {
          p.active = false;
          this.fwAlpha[i] = 0;
          continue;
        }
        const t = p.age / p.life;
        const drag = Math.exp(-p.drag * simDt);
        p.vx *= drag;
        p.vy = p.vy * drag - p.gravity * simDt;
        this.fwPos[i * 3] += p.vx * simDt;
        this.fwPos[i * 3 + 1] += p.vy * simDt;
        const twinkle = 0.78 + Math.sin(this._elapsed * 22 + i * 1.7) * 0.22;
        this.fwAlpha[i] = Math.pow(1 - t, 1.35) * twinkle;
        this.fwSize[i] = p.baseSize * (1 - t * 0.45);
      }
      if (fwDirty || this.rockets.length > 0) {
        this.fwPoints.geometry.attributes.position.needsUpdate = true;
        this.fwPoints.geometry.attributes.aAlpha.needsUpdate = true;
        this.fwPoints.geometry.attributes.aSize.needsUpdate = true;
      }
    }

    // 5. Meteor shower
    if (simDt > 0) {
      if (this.meteorsActive) {
        this.meteorCooldown -= simDt;
        if (this.meteorCooldown <= 0) {
          this._spawnMeteor();
          this.meteorCooldown = 0.14 + Math.random() * 0.16;
        }
      }

      const headCol = new THREE.Color('#ffffff');
      const tailTint = new THREE.Color(this.theme.meteorTail || this.theme.snow);
      let mDirty = false;

      for (let i = 0; i < MAX_METEORS; i++) {
        const m = this.meteors[i];
        if (!m.active) {
          this.meteorHeadAlpha[i] = 0;
          this.meteorLinePos[i * 6] = 0;
          this.meteorLinePos[i * 6 + 1] = -9999;
          this.meteorLinePos[i * 6 + 3] = 0;
          this.meteorLinePos[i * 6 + 4] = -9999;
          continue;
        }
        mDirty = true;
        m.age += simDt;
        m.x += m.vx * simDt;
        m.y += m.vy * simDt;

        if (m.age >= m.life || m.y < -this.height * 0.65 || m.x < -this.width * 0.7) {
          m.active = false;
          this.meteorHeadAlpha[i] = 0;
          continue;
        }

        const speed = Math.hypot(m.vx, m.vy);
        const dx = (m.vx / speed) * m.len;
        const dy = (m.vy / speed) * m.len;
        const fade = Math.sin(Math.min(1, m.age / m.life) * Math.PI);

        this.meteorLinePos[i * 6] = m.x;
        this.meteorLinePos[i * 6 + 1] = m.y;
        this.meteorLinePos[i * 6 + 2] = 5;
        this.meteorLinePos[i * 6 + 3] = m.x - dx;
        this.meteorLinePos[i * 6 + 4] = m.y - dy;
        this.meteorLinePos[i * 6 + 5] = 5;

        this.meteorHeadPos[i * 3] = m.x;
        this.meteorHeadPos[i * 3 + 1] = m.y;
        this.meteorHeadPos[i * 3 + 2] = 6;
        this.meteorHeadCol[i * 3] = THREE.MathUtils.lerp(tailTint.r, headCol.r, 0.7);
        this.meteorHeadCol[i * 3 + 1] = THREE.MathUtils.lerp(tailTint.g, headCol.g, 0.7);
        this.meteorHeadCol[i * 3 + 2] = THREE.MathUtils.lerp(tailTint.b, headCol.b, 0.7);
        this.meteorHeadSize[i] = 24 * this.currentDpr * (0.7 + 0.3 * fade);
        this.meteorHeadAlpha[i] = fade;
      }

      if (mDirty) {
        this.meteorLines.geometry.attributes.position.needsUpdate = true;
        this.meteorHeads.geometry.attributes.position.needsUpdate = true;
        this.meteorHeads.geometry.attributes.aColor.needsUpdate = true;
        this.meteorHeads.geometry.attributes.aSize.needsUpdate = true;
        this.meteorHeads.geometry.attributes.aAlpha.needsUpdate = true;
      }
    }

    // 6. Floating hearts
    if (simDt > 0) {
      if (this.heartsActive) {
        this.heartSpawnAccum += simDt * 18;
        while (this.heartSpawnAccum >= 1) {
          this.heartSpawnAccum -= 1;
          this._spawnHeart(this.heartOriginX || 0, this.heartOriginY || 0);
        }
      }

      let hDirty = false;
      for (let i = 0; i < MAX_HEARTS; i++) {
        const h = this.hearts[i];
        if (!h.active) continue;
        hDirty = true;
        h.age += simDt;
        if (h.age >= h.life) {
          h.active = false;
          this.heartAlpha[i] = 0;
          continue;
        }
        const t = h.age / h.life;
        h.y += h.vy * simDt;
        h.x += (h.vx + Math.sin(this._elapsed * h.swayFreq + h.phase) * h.swayAmp) * simDt;
        this.heartPos[i * 3] = h.x;
        this.heartPos[i * 3 + 1] = h.y;
        this.heartPos[i * 3 + 2] = 18;
        this.heartAlpha[i] = Math.sin(t * Math.PI) * 0.95;
        this.heartSize[i] = h.size * (0.72 + Math.sin(t * Math.PI * 0.5) * 0.55);
      }

      if (hDirty) {
        this.heartPoints.geometry.attributes.position.needsUpdate = true;
        this.heartPoints.geometry.attributes.aColor.needsUpdate = true;
        this.heartPoints.geometry.attributes.aSize.needsUpdate = true;
        this.heartPoints.geometry.attributes.aAlpha.needsUpdate = true;
      }
    }

    // 7. Energy orb spin, shockwave & explosion sparks
    if (this.orbGroup.visible && simDt > 0) {
      this.orbRing1.rotation.z += simDt * 5.2;
      this.orbRing2.rotation.y += simDt * 4.1;
      this.orbRing2.rotation.z -= simDt * 3.0;
    }

    if (simDt > 0 && this.shockwaveAge < 0.75) {
      this.shockwaveAge += simDt;
      const t = this.shockwaveAge / 0.75;
      const s = 18 + t * Math.max(this.width, this.height) * 0.6;
      this.shockwaveMesh.scale.setScalar(s);
      this.shockwaveMat.opacity = Math.pow(1 - t, 1.8) * 0.85;
      if (this.shockwaveAge >= 0.75) this.shockwaveMesh.visible = false;
    }

    if (simDt > 0) {
      let oDirty = false;
      for (let i = 0; i < MAX_ORB_SPARKS; i++) {
        const p = this.orbSparkData[i];
        if (!p.active) continue;
        oDirty = true;
        p.age += simDt;
        if (p.age >= p.life) {
          p.active = false;
          this.orbSparkAlpha[i] = 0;
          continue;
        }
        const t = p.age / p.life;
        const drag = Math.exp(-2.2 * simDt);
        p.vx *= drag;
        p.vy *= drag;
        this.orbSparkPos[i * 3] += p.vx * simDt;
        this.orbSparkPos[i * 3 + 1] += p.vy * simDt;
        this.orbSparkAlpha[i] = Math.pow(1 - t, 1.5);
        this.orbSparkSize[i] = p.baseSize * (1 - t * 0.5);
      }
      if (oDirty) {
        this.orbSparkPoints.geometry.attributes.position.needsUpdate = true;
        this.orbSparkPoints.geometry.attributes.aAlpha.needsUpdate = true;
        this.orbSparkPoints.geometry.attributes.aSize.needsUpdate = true;
      }
    }

    // 8. Neon beat light show (Rock sign)
    const targetNeon = this.neonActive ? 1 : 0;
    this.neonAlpha += (targetNeon - this.neonAlpha) * (1 - Math.exp(-7 * rawDt));
    this.neonGroup.visible = this.neonAlpha > 0.015;
    if (this.neonGroup.visible) {
      const prevBeat = Math.floor(this.beatPhase);
      this.beatPhase += rawDt * (124 / 60); // 124 BPM festive synth pulse
      const currBeat = Math.floor(this.beatPhase);
      if (this.neonActive && currBeat > prevBeat && onBeatPulse) {
        onBeatPulse(currBeat);
      }
      const beatFrac = this.beatPhase - currBeat;
      const kick = Math.pow(1 - beatFrac, 3.2);

      this.neonBeams.rotation.z += rawDt * 0.85;
      this.neonMatA.opacity = (0.16 + kick * 0.34) * this.neonAlpha;
      this.neonMatB.opacity = (0.14 + kick * 0.28) * this.neonAlpha;

      for (let i = 0; i < this.neonRings.length; i++) {
        const s = 1 + kick * (0.28 + i * 0.14);
        this.neonRings[i].scale.setScalar(s);
        this.neonRings[i].rotation.z += rawDt * (i % 2 === 0 ? 0.5 : -0.45);
      }
    }

    // Single shared WebGL render pass
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this._geometries.forEach((g) => g.dispose());
    this._materials.forEach((m) => m.dispose());
    this._geometries = [];
    this._materials = [];
    this.renderer.dispose();
  }
}
