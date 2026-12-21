import { computeGmst } from './coordinates';
import {
  EARTH_J2,
  EARTH_MU_KM3_S2,
  EARTH_RADIUS_KM,
  type EciState,
  type Vec3,
} from './sgp4';

const TWO_PI = Math.PI * 2;
const DEFAULT_FRAGMENT_COUNT = 250;
const DEFAULT_SEED = 20261220;
const DEFAULT_DECAY_ALTITUDE_KM = 120;

export interface BreakupFragmentElements {
  /** Semi-major axis (km) */
  aKm: number;
  /** Eccentricity */
  e: number;
  /** Inclination (rad) */
  incRad: number;
  /** Right ascension of ascending node at impact (rad) */
  raan0Rad: number;
  /** Argument of perigee at impact (rad) */
  argp0Rad: number;
  /** Mean anomaly at impact (rad) */
  meanAnomaly0Rad: number;
  /** Secular RAAN drift due to J2 (rad/s) */
  raanDotRadS: number;
  /** Secular argument of perigee drift due to J2 (rad/s) */
  argpDotRadS: number;
  /** Secular mean anomaly rate n + dM/dt_J2 (rad/s) */
  meanAnomalyDotRadS: number;
  /** Perigee altitude above equatorial radius (km) */
  perigeeAltKm: number;
  /** Apogee altitude above equatorial radius (km) */
  apogeeAltKm: number;
  /** Ejection delta-v magnitude applied to this fragment (m/s) */
  ejDeltaVMps: number;
  /** True if fragment perigee is already below atmosphere or hyperbolic */
  decayedImmediate: boolean;
}

export interface BreakupCloud {
  impactEpochMs: number;
  impactState: EciState;
  seed: number;
  fragmentCount: number;
  minPerigeeKm: number;
  maxApogeeKm: number;
  decayedImmediateCount: number;
  fragments: BreakupFragmentElements[];
}

export interface GenerateBreakupOptions {
  fragmentCount?: number;
  seed?: number;
  relativeSpeedKmS?: number;
  decayAltitudeKm?: number;
}

/**
 * Deterministic 32-bit PRNG (Mulberry32) yielding floats in [0, 1).
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleStandardNormal(rand: () => number): number {
  const u1 = Math.max(1e-12, rand());
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(TWO_PI * u2);
}

function sampleIsotropicUnitVec(rand: () => number): Vec3 {
  const z = 2 * rand() - 1;
  const phi = TWO_PI * rand();
  const rXy = Math.sqrt(Math.max(0, 1 - z * z));
  return [rXy * Math.cos(phi), rXy * Math.sin(phi), z];
}

function wrapRadians2Pi(rad: number): number {
  const r = rad % TWO_PI;
  return r < 0 ? r + TWO_PI : r;
}

function wrapRadiansPi(rad: number): number {
  let r = (rad + Math.PI) % TWO_PI;
  if (r < 0) {
    r += TWO_PI;
  }
  return r - Math.PI;
}

/**
 * Converts an ECI state [r, v] to classical Keplerian elements + J2 secular rates.
 */
export function stateToKeplerJ2(
  state: EciState,
  ejDeltaVMps: number = 0,
  decayAltitudeKm: number = DEFAULT_DECAY_ALTITUDE_KM,
): BreakupFragmentElements {
  const [rx, ry, rz] = state.positionKm;
  const [vx, vy, vz] = state.velocityKmS;

  const r = Math.hypot(rx, ry, rz);
  const v2 = vx * vx + vy * vy + vz * vz;

  // Angular momentum h = r x v
  const hx = ry * vz - rz * vy;
  const hy = rz * vx - rx * vz;
  const hz = rx * vy - ry * vx;
  const hMag = Math.hypot(hx, hy, hz);

  // Node vector n = k x h = (-hy, hx, 0)
  const nx = -hy;
  const ny = hx;
  const nMag = Math.hypot(nx, ny);

  // Eccentricity vector
  const rv = rx * vx + ry * vy + rz * vz;
  const coeffR = v2 / EARTH_MU_KM3_S2 - 1 / r;
  const coeffV = rv / EARTH_MU_KM3_S2;
  const ex = coeffR * rx - coeffV * vx;
  const ey = coeffR * ry - coeffV * vy;
  const ez = coeffR * rz - coeffV * vz;
  const e = Math.hypot(ex, ey, ez);

  const specificEnergy = 0.5 * v2 - EARTH_MU_KM3_S2 / r;
  const aKm = -EARTH_MU_KM3_S2 / (2 * specificEnergy);

  if (!Number.isFinite(aKm) || aKm <= 0 || e >= 0.99 || hMag < 1e-6) {
    return {
      aKm: Number.NaN,
      e,
      incRad: 0,
      raan0Rad: 0,
      argp0Rad: 0,
      meanAnomaly0Rad: 0,
      raanDotRadS: 0,
      argpDotRadS: 0,
      meanAnomalyDotRadS: 0,
      perigeeAltKm: -EARTH_RADIUS_KM,
      apogeeAltKm: Number.POSITIVE_INFINITY,
      ejDeltaVMps,
      decayedImmediate: true,
    };
  }

  const perigeeRadiusKm = aKm * (1 - e);
  const apogeeRadiusKm = aKm * (1 + e);
  const perigeeAltKm = perigeeRadiusKm - EARTH_RADIUS_KM;
  const apogeeAltKm = apogeeRadiusKm - EARTH_RADIUS_KM;
  const decayedImmediate = perigeeAltKm < decayAltitudeKm;

  const incRad = Math.acos(Math.max(-1, Math.min(1, hz / hMag)));
  const raan0Rad = nMag > 1e-10 ? wrapRadians2Pi(Math.atan2(ny, nx)) : 0;

  let argp0Rad = 0;
  let trueAnomalyRad = 0;

  if (e > 1e-8) {
    if (nMag > 1e-10) {
      const cosArgp = Math.max(-1, Math.min(1, (nx * ex + ny * ey) / (nMag * e)));
      argp0Rad = Math.acos(cosArgp);
      if (ez < 0) {
        argp0Rad = TWO_PI - argp0Rad;
      }
    } else {
      argp0Rad = wrapRadians2Pi(Math.atan2(ey, ex));
    }

    const cosNu = Math.max(-1, Math.min(1, (ex * rx + ey * ry + ez * rz) / (e * r)));
    trueAnomalyRad = Math.acos(cosNu);
    if (rv < 0) {
      trueAnomalyRad = TWO_PI - trueAnomalyRad;
    }
  } else if (nMag > 1e-10) {
    // Near-circular inclined orbit: measure argument of latitude from ascending node
    const cosU = Math.max(-1, Math.min(1, (nx * rx + ny * ry) / (nMag * r)));
    trueAnomalyRad = Math.acos(cosU);
    if (rz < 0) {
      trueAnomalyRad = TWO_PI - trueAnomalyRad;
    }
  } else {
    trueAnomalyRad = wrapRadians2Pi(Math.atan2(ry, rx));
  }

  // True anomaly -> Eccentric anomaly -> Mean anomaly
  const halfNu = 0.5 * trueAnomalyRad;
  const eccAnom0 = 2 * Math.atan2(
    Math.sqrt(1 - e) * Math.sin(halfNu),
    Math.sqrt(1 + e) * Math.cos(halfNu),
  );
  const meanAnomaly0Rad = wrapRadians2Pi(eccAnom0 - e * Math.sin(eccAnom0));

  // Mean motion & J2 secular rates
  const n = Math.sqrt(EARTH_MU_KM3_S2 / (aKm * aKm * aKm));
  const oneMinusE2 = 1 - e * e;
  const pKm = aKm * oneMinusE2;
  const cosI = Math.cos(incRad);
  const cos2I = cosI * cosI;
  const j2Factor = 1.5 * n * EARTH_J2 * ((EARTH_RADIUS_KM / pKm) ** 2);

  const raanDotRadS = -j2Factor * cosI;
  const argpDotRadS = 0.5 * j2Factor * (5 * cos2I - 1);
  const meanAnomalyDotRadS = n + 0.5 * j2Factor * Math.sqrt(oneMinusE2) * (3 * cos2I - 1);

  return {
    aKm,
    e,
    incRad,
    raan0Rad,
    argp0Rad,
    meanAnomaly0Rad,
    raanDotRadS,
    argpDotRadS,
    meanAnomalyDotRadS,
    perigeeAltKm,
    apogeeAltKm,
    ejDeltaVMps,
    decayedImmediate,
  };
}

/**
 * Generates a deterministic Kessler-style orbital debris cloud from an impact ECI state.
 * Ejection delta-v follows a log-normal distribution (inspired by the NASA Standard Breakup Model)
 * with isotropic 3D directions, precomputed once into Keplerian + J2 secular elements.
 */
export function generateBreakupCloud(
  impactState: EciState,
  impactEpochMs: number,
  options: GenerateBreakupOptions = {},
): BreakupCloud {
  const fragmentCount = Math.max(
    1,
    Math.min(1000, Math.round(options.fragmentCount ?? DEFAULT_FRAGMENT_COUNT)),
  );
  const seed = options.seed ?? DEFAULT_SEED;
  const relativeSpeedKmS = options.relativeSpeedKmS ?? 7.5;
  const decayAltitudeKm = options.decayAltitudeKm ?? DEFAULT_DECAY_ALTITUDE_KM;

  const rand = mulberry32(seed);
  const speedScale = Math.max(0.6, Math.min(1.8, relativeSpeedKmS / 7.5));

  const fragments: BreakupFragmentElements[] = [];
  let minPerigeeKm = Number.POSITIVE_INFINITY;
  let maxApogeeKm = Number.NEGATIVE_INFINITY;
  let decayedImmediateCount = 0;

  for (let i = 0; i < fragmentCount; i += 1) {
    const dir = sampleIsotropicUnitVec(rand);
    // Log-normal ejection speed: median ~55 m/s, mostly 15-160 m/s, tail up to ~380 m/s
    const z = sampleStandardNormal(rand);
    const rawDvMps = Math.exp(Math.log(55) + 0.65 * z) * speedScale;
    const ejDeltaVMps = Math.max(10, Math.min(380, rawDvMps));
    const dvKmS = ejDeltaVMps * 1e-3;

    const fragState: EciState = {
      positionKm: [
        impactState.positionKm[0],
        impactState.positionKm[1],
        impactState.positionKm[2],
      ],
      velocityKmS: [
        impactState.velocityKmS[0] + dir[0] * dvKmS,
        impactState.velocityKmS[1] + dir[1] * dvKmS,
        impactState.velocityKmS[2] + dir[2] * dvKmS,
      ],
    };

    const elem = stateToKeplerJ2(fragState, ejDeltaVMps, decayAltitudeKm);
    fragments.push(elem);

    if (elem.decayedImmediate) {
      decayedImmediateCount += 1;
    } else {
      if (elem.perigeeAltKm < minPerigeeKm) {
        minPerigeeKm = elem.perigeeAltKm;
      }
      if (elem.apogeeAltKm > maxApogeeKm) {
        maxApogeeKm = elem.apogeeAltKm;
      }
    }
  }

  if (!Number.isFinite(minPerigeeKm)) {
    minPerigeeKm = 0;
  }
  if (!Number.isFinite(maxApogeeKm)) {
    maxApogeeKm = 0;
  }

  return {
    impactEpochMs,
    impactState: {
      positionKm: [...impactState.positionKm],
      velocityKmS: [...impactState.velocityKmS],
    },
    seed,
    fragmentCount,
    minPerigeeKm,
    maxApogeeKm,
    decayedImmediateCount,
    fragments,
  };
}

function solveKeplerEquation(meanAnomalyRad: number, e: number): number {
  const M = wrapRadiansPi(meanAnomalyRad);
  let E = M + e * Math.sin(M);
  for (let iter = 0; iter < 4; iter += 1) {
    const f = E - e * Math.sin(E) - M;
    const df = 1 - e * Math.cos(E);
    E -= f / df;
  }
  return E;
}

/**
 * Propagates all breakup fragments analytically (Kepler + J2 secular) to `epochMs`
 * in ECI kilometers, writing packed `[x, y, z, ...]` into a Float64Array.
 * Fragments before `impactEpochMs` or immediately decayed are filled with `NaN`.
 */
export function propagateBreakupCloudEci(
  cloud: BreakupCloud,
  epochMs: number,
  outBuffer?: Float64Array,
): Float64Array {
  const count = cloud.fragments.length;
  const out = outBuffer && outBuffer.length >= count * 3
    ? outBuffer
    : new Float64Array(count * 3);

  const dtSec = (epochMs - cloud.impactEpochMs) / 1000;
  if (dtSec < 0) {
    out.fill(Number.NaN, 0, count * 3);
    return out;
  }

  for (let i = 0; i < count; i += 1) {
    const f = cloud.fragments[i]!;
    const offset = i * 3;
    if (f.decayedImmediate) {
      out[offset] = Number.NaN;
      out[offset + 1] = Number.NaN;
      out[offset + 2] = Number.NaN;
      continue;
    }

    const M = f.meanAnomaly0Rad + f.meanAnomalyDotRadS * dtSec;
    const E = solveKeplerEquation(M, f.e);
    const cosE = Math.cos(E);
    const sinE = Math.sin(E);

    const xp = f.aKm * (cosE - f.e);
    const yp = f.aKm * Math.sqrt(1 - f.e * f.e) * sinE;

    const raan = f.raan0Rad + f.raanDotRadS * dtSec;
    const argp = f.argp0Rad + f.argpDotRadS * dtSec;
    const cosO = Math.cos(raan);
    const sinO = Math.sin(raan);
    const cosW = Math.cos(argp);
    const sinW = Math.sin(argp);
    const cosI = Math.cos(f.incRad);
    const sinI = Math.sin(f.incRad);

    const px = cosO * cosW - sinO * sinW * cosI;
    const py = sinO * cosW + cosO * sinW * cosI;
    const pz = sinW * sinI;

    const qx = -cosO * sinW - sinO * cosW * cosI;
    const qy = -sinO * sinW + cosO * cosW * cosI;
    const qz = cosW * sinI;

    out[offset] = xp * px + yp * qx;
    out[offset + 1] = xp * py + yp * qy;
    out[offset + 2] = xp * pz + yp * qz;
  }

  return out;
}

/**
 * Propagates all breakup fragments directly into normalized Y-up ECEF scene coordinates
 * (`Float32Array`, ready to transfer to Three.js InstancedMesh or Map2DView).
 */
export function propagateBreakupCloud(
  cloud: BreakupCloud,
  epochMs: number,
  outBuffer?: Float32Array,
): Float32Array {
  const count = cloud.fragments.length;
  const out = outBuffer && outBuffer.length >= count * 3
    ? outBuffer
    : new Float32Array(count * 3);

  const dtSec = (epochMs - cloud.impactEpochMs) / 1000;
  if (dtSec < 0) {
    out.fill(Number.NaN, 0, count * 3);
    return out;
  }

  const gmst = computeGmst(epochMs);
  const cosG = Math.cos(gmst);
  const sinG = Math.sin(gmst);
  const invRe = 1 / EARTH_RADIUS_KM;

  for (let i = 0; i < count; i += 1) {
    const f = cloud.fragments[i]!;
    const offset = i * 3;
    if (f.decayedImmediate) {
      out[offset] = Number.NaN;
      out[offset + 1] = Number.NaN;
      out[offset + 2] = Number.NaN;
      continue;
    }

    const M = f.meanAnomaly0Rad + f.meanAnomalyDotRadS * dtSec;
    const E = solveKeplerEquation(M, f.e);
    const cosE = Math.cos(E);
    const sinE = Math.sin(E);

    const xp = f.aKm * (cosE - f.e);
    const yp = f.aKm * Math.sqrt(1 - f.e * f.e) * sinE;

    const raan = f.raan0Rad + f.raanDotRadS * dtSec;
    const argp = f.argp0Rad + f.argpDotRadS * dtSec;
    const cosO = Math.cos(raan);
    const sinO = Math.sin(raan);
    const cosW = Math.cos(argp);
    const sinW = Math.sin(argp);
    const cosI = Math.cos(f.incRad);
    const sinI = Math.sin(f.incRad);

    const px = cosO * cosW - sinO * sinW * cosI;
    const py = sinO * cosW + cosO * sinW * cosI;
    const pz = sinW * sinI;

    const qx = -cosO * sinW - sinO * cosW * cosI;
    const qy = -sinO * sinW + cosO * cosW * cosI;
    const qz = cosW * sinI;

    const eciX = xp * px + yp * qx;
    const eciY = xp * py + yp * qy;
    const eciZ = xp * pz + yp * qz;

    // ECI -> ECEF -> right-handed Y-up scene normalized to Earth radius = 1
    const ecfX = eciX * cosG + eciY * sinG;
    const ecfY = -eciX * sinG + eciY * cosG;

    out[offset] = ecfX * invRe;
    out[offset + 1] = eciZ * invRe;
    out[offset + 2] = -ecfY * invRe;
  }

  return out;
}
