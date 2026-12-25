# ✧ FROSTINE — Christmas Gesture Experience

A high-performance, browser-based Christmas gesture experience powered by real-time webcam hand tracking, Three.js GPU shaders, Canvas 2D, and Web Audio synthesis. Move your hands to summon snowfall, holographic crystal snowflakes, shatter bursts, meteor showers, neon beat light shows, exploding energy orbs, floating hearts, time freeze, fireworks, air drawing, custom glowing greetings, watermarked photos, and video recordings — all locally in your browser.

---

## ✨ Gesture Controls

| Gesture | Effect |
| --- | --- |
| **Pinch** (thumb + index, others open) | Calls falling six-armed snowflakes (or paints a glowing snow trail in **Draw mode**). |
| **Open Palm** | Grows a prebuilt holographic 3D crystal snowflake. Swipe left/right to blow wind. Move **two open palms** apart/together to resize it. |
| **Hold Open Palm Still (1s)** | **Freezes all particles in time** with an icy vignette. Move your hand to resume. |
| **Fist** | **Shatters** the crystal snowflake into glowing particles (max 800, 1.5s fade), or clears your air drawing in **Draw mode**. |
| **Index Finger** | Reveals your **magic writing** (`Merry Christmas` or a custom message) with a curved wipe over ~3s and twinkling star sparkles (max 110). |
| **Thumbs Up** | Launches festive **fireworks** bursts. |
| **Peace Sign** | Runs a **3-2-1 countdown** and saves a PNG photo with a `"Nazmus Sakib"` watermark. |
| **Three Fingers** (index, middle, ring) | Triggers a glowing **meteor shower** across the night sky. |
| **Rock Sign** (index + pinky) | Unleashes a **neon beat light show** synced to a pulsing 124 BPM rhythm. |
| **Two Open Palms Together → Apart** | Charges a swirling **energy orb** between your palms and **explodes** it with a shockwave when pulled apart. |
| **Two-Hand Heart** | Releases glowing **floating hearts** rising between your hands. |

### Themes & Tools
- **Theme Switcher**: **Midnight Frost** (default), **Aurora Night**, and **Golden Eve** — applied to both UI and all visual effects.
- **Two-Hand Mode (`numHands: 2`)**: Each hand triggers its own effect independently.
- **Draw Mode**: Toggle **Draw** to paint glowing snow trails with pinch and clear with fist.
- **Custom Greeting**: Click **Text** to type any custom message (up to 42 characters) for `INDEX` writing.
- **Sound Effects**: Original Web Audio API synth sounds (muted by default).
- **Video Recording**: Record the composed scene (webcam + effects + watermark) for up to **15s** via `MediaRecorder`.
- **Gesture Guide**: Shown automatically on first launch and always reopenable from **?**.

---

## ⚡ Performance & Architecture

- **Webcam & Detection**: Requests `1280×720` ideal video, downscales frames onto a reusable `640×360` canvas, runs MediaPipe `HandLandmarker` on the main thread (chosen for reliable cross-browser WebGL/WASM stability with `@mediapipe/tasks-vision@1.5.0`) capped at **30 Hz** with a strict non-queueing in-flight guard.
- **Smooth 60fps Interpolation**: Applies a **One Euro Filter** to all 21 landmarks per hand slot between detections.
- **Fast Gesture Switching**: Switches after **2 matching frames OR ~80ms**, whichever comes first.
- **Single Render Loop & GPU Shaders**: One shared Three.js `WebGLRenderer` using `THREE.Points` + custom GLSL SDF shaders for six-armed snowflakes, hearts, sparks, shatter particles, meteors, and energy orbs; prebuilt reusable holographic snowflake; zero Canvas 2D `shadowBlur`.
- **Adaptive Quality Scaling**: Automatically steps down pixel ratio (`2.0 → 1.25 → 1.0`) and particle count if FPS drops below `45` (and recovers when sustained above `56`).
- **Memoized DOM Updates**: Cached text/visibility helpers mutate the DOM only when values change.

---

## 🔒 Privacy

**All camera frames stay strictly inside your browser and are never uploaded, stored on a server, or shared externally.** Hand tracking runs 100% locally via WebAssembly/WebGL using `@mediapipe/tasks-vision`.

---

## 🛠 Tech Stack

- **Vite** `8.4.6` (ES modules)
- **Three.js** `0.188.0`
- **@mediapipe/tasks-vision** `1.5.0` (WASM loaded from jsDelivr pinned to `1.5.0`, official float16 `hand_landmarker.task` model)
- **WebRTC `getUserMedia`**, **Canvas 2D**, **Web Audio API**, **MediaRecorder**

---

## 🚀 Run Locally

Requires **Node.js 18+**.

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (usually `http://localhost:5173`), click **ACTIVATE FROSTINE →**, and allow camera access.

### Build & Preview Production Bundle

```bash
npm run build
npm run preview
```

---

## ☁️ Deploy to Vercel

1. Push this repository to **GitHub** (or GitLab / Bitbucket).
2. Go to [vercel.com/new](https://vercel.com/new) and import the repository.
3. Vercel automatically detects **Vite**:
   - **Framework Preset:** `Vite`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
4. Click **Deploy**. No backend or environment variables are needed.

---

## 👤 Author

**Md. Nazmus Sakib**  
Full Stack Web Developer & Software Developer, former CTO at FabTech.IT  
B.Sc. in Computer Science and Engineering (ongoing), Northern University Bangladesh  
Dhaka, Bangladesh

- **Portfolio:** [https://nazmussakibpro.vercel.app/](https://nazmussakibpro.vercel.app/)
- **GitHub:** [https://github.com/NazmusSakib2036](https://github.com/NazmusSakib2036)
- **LinkedIn:** [https://www.linkedin.com/in/nazmus-sakib-303345241/](https://www.linkedin.com/in/nazmus-sakib-303345241/)
- **Email:** [nazmuss024@gmail.com](mailto:nazmuss024@gmail.com)

---

## 🙏 Credit

Concept inspired by Frostine by ansh-ika12 (https://github.com/ansh-ika12/Frostine).
