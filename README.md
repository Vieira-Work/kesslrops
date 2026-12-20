# KesslrOps

**Space Traffic Management & Conjunction Avoidance Console**

[![Live Demo](https://img.shields.io/badge/Live_Demo-GitHub_Pages-0ea5e9?style=for-the-badge)](https://vieira-work.github.io/kesslrops/)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981?style=for-the-badge)](LICENSE)

![KesslrOps ATC-inspired Space Traffic Management Console](docs/screenshot.png)

> **Live Demo:** [https://vieira-work.github.io/kesslrops/](https://vieira-work.github.io/kesslrops/)

KesslrOps brings the clarity of an **Air Traffic Control (ATC)** radar console to **Space Traffic Management (STM)**. It tracks 1,250 real orbital objects from CelesTrak in 3D, screens 24-hour close approaches in a dedicated Web Worker, and lets operators simulate real-time **Collision Avoidance Maneuvers (CAM)** in the **RTN** orbital frame using a pure-TypeScript **RK4 + J2** numerical propagator.

---

## From ATC to Space Traffic Management

| Aviation (ATC) | Space Traffic Management (STM) | In KesslrOps |
| --- | --- | --- |
| **STCA** (Short-Term Conflict Alert) | 24h orbital conjunction screening | 3-stage engine: Hoots Apogee/Perigee filter → 3D ECI spatial hashing → Golden-section TCA refinement |
| **CPA** (Closest Point of Approach) | **TCA** (Time of Closest Approach) & miss distance | Severity triage (`CRITICAL ≤ 5 km`, `WARNING ≤ 25 km`, `CLEAR > 25 km`) with pulsing 3D TCA marker |
| **Vectoring / Altitude Clearance** | **CAM** (Collision Avoidance Maneuver) via Δv impulse | Real-time RTN sliders (`Prograde/Retro`, `Radial`, `Normal`) + burn epoch selector propagated via RK4 + J2 |

---

## Key Features

- **Real CelesTrak Orbital Catalog (1,250 objects):** Offline-ready OMM snapshot (`stations`, `visual`, `cosmos-1408-debris`, deterministic `starlink` sample) automatically refreshed via GitHub Actions (`update-catalog.yml`).
- **Dual Projection (`3D Globe | 2D Ground Track`):** Switch instantly between the Three.js 3D tactical globe (`InstancedMesh` in 1 draw call, dynamic day/night terminator, Fresnel atmospheric halo) and a 2D Equirectangular mission-control map showing 100% of Earth at once with sinusoidal ground tracks, solar terminator, clickable satellites, pulsing TCA markers, and antimeridian-safe trajectories.
- **3-Stage STCA Conjunction Engine:** Filters out non-overlapping radial bands (Hoots), screens 27-cell 3D spatial hash neighborhoods in ECI, refines exact TCA via golden-section search, and filters docked/co-orbiting pairs (`< 2 km` with relative speed `< 0.05 km/s`).
- **One-Click Deterministic Conflict Scenario:** Injects a synthetic debris object (`COSMOS-1408 DEB (SIM)`) on a ~0.8 km crossing trajectory with the ISS (`25544`) at `T0 + 45 min` at any UTC date/time.
- **Real-Time RTN CAM Simulator (RK4 + J2):** Applies impulsive Δv in the Radial-Transverse-Normal frame, numerically integrates the post-burn orbit with Earth's J2 zonal harmonic, renders the dashed emerald post-maneuver trajectory on the globe, and updates miss distance before → after in milliseconds.
- **Time-Warp & 24h Forecast Scrubber:** Smooth `1x / 10x / 60x / 600x` simulation clock, play/pause, and interactive 24-hour timeline with TCA alert ticks.

---

## Architecture

All heavy astrodynamics (SGP4 propagation, 3-stage STCA screening, and RK4+J2 CAM integration) run off the main thread in a dedicated ES module **Web Worker**, exchanging `Float32Array` buffers as **Transferables** for zero-copy 60 FPS rendering.

```mermaid
flowchart LR
  subgraph Main["Main Thread (React + Three.js HUD)"]
    UI["ATC HUD\n(TopBar · AlertStrip · InspectorPanel · TimelineBar)"]
    Scene["GlobeScene\n(Earth Shader · InstancedMesh · OrbitLines)"]
    Client["OrbitWorkerClient\n(Typed RPC)"]
    UI <--> Client
    Scene <--> Client
  end

  subgraph Worker["Web Worker (orbit.worker.ts + OrbitEngine)"]
    SGP4["src/astro/sgp4.ts\n(satellite.js v7.2)"]
    STCA["src/astro/conjunction.ts\n(Apogee/Perigee → 3D Hash → Golden-Section)"]
    CAM["src/astro/rtn.ts + rk4J2.ts\n(RTN Δv → RK4 + J2 Integrator)"]
  end

  Snapshot["public/data/gp-snapshot.json\n(CelesTrak OMM · 1,250 objects)"] --> Main
  Client -- "INIT_CATALOG / PROPAGATE / RUN_STCA / SIMULATE_CAM" --> Worker
  Worker -- "Transferable Float32Array (positions, orbits, CAM)" --> Client
```

---

## Measured Performance

| Metric | Measured Result |
| --- | --- |
| Tracked real catalog objects | **1,250** (ISS `25544` + curated CelesTrak groups) |
| 24h all-on-all STCA screening | **~1.5 s** (`< 2,000 ms` budget across 1,250 objects) |
| Post-burn RK4 + J2 CAM simulation | **~7 ms** (burn-to-TCA + dashed 3D trajectory) |
| Satellite cloud rendering | **1 draw call** (`THREE.InstancedMesh`, 60 FPS) |
| Unit test suite (Vitest) | **29 / 29 passing** across 10 test suites |

---

## Quick Start

```bash
# 1. Install dependencies
npm ci

# 2. Start local dev server
npm run dev
```

Open `http://localhost:5173`, click **Conflict Scenario** in the top bar to stage a critical ~0.8 km ISS conjunction, then click **Simulate Δv** (or adjust the RTN sliders) to clear the conjunction past 25 km.

### Available Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Start Vite development server with HMR |
| `npm run build` | Type-check and build production bundle (`dist/`) |
| `npm run preview` | Preview production bundle locally |
| `npm run typecheck` | Run TypeScript strict type checking (`tsc --noEmit`) |
| `npm run lint` | Run ESLint across the codebase |
| `npm run test` | Run Vitest unit & astrodynamics test suite |
| `npm run catalog:fetch` | Refresh `public/data/gp-snapshot.json` from CelesTrak |

---

## License

Released under the [MIT License](LICENSE). Orbital element data courtesy of [CelesTrak](https://celestrak.org/).
