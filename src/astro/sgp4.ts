import {
  jday,
  json2satrec,
  propagate,
  sgp4,
  twoline2satrec,
  type OMMJsonObject,
  type SatRec,
} from 'satellite.js';

export type Vec3 = [number, number, number];

export interface EciState {
  positionKm: Vec3;
  velocityKmS: Vec3;
}

export interface RadialBoundsKm {
  perigeeRadiusKm: number;
  apogeeRadiusKm: number;
  semiMajorAxisKm: number;
  eccentricity: number;
}

export const EARTH_MU_KM3_S2 = 398600.4418;
export const EARTH_RADIUS_KM = 6378.137;
export const EARTH_J2 = 1.08262668e-3;
const SECONDS_PER_DAY = 86400;

export function createSatRecFromOmm(omm: OMMJsonObject): SatRec {
  return json2satrec(omm);
}

export function createSatRecFromTle(line1: string, line2: string): SatRec {
  return twoline2satrec(line1, line2);
}

function isFiniteVec3(v: Vec3): boolean {
  return Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
}

export function propagateSgp4(satrec: SatRec, epochMs: number): EciState | null {
  if (!Number.isFinite(epochMs)) {
    return null;
  }

  const result = propagate(satrec, new Date(epochMs), {
    communityDecayCheckEnabled: true,
  });

  if (!result || satrec.error !== 0) {
    return null;
  }

  const positionKm: Vec3 = [result.position.x, result.position.y, result.position.z];
  const velocityKmS: Vec3 = [result.velocity.x, result.velocity.y, result.velocity.z];

  if (!isFiniteVec3(positionKm) || !isFiniteVec3(velocityKmS)) {
    return null;
  }

  return { positionKm, velocityKmS };
}

export function epochMsToJday(epochMs: number): number {
  const d = new Date(epochMs);
  return jday(
    d.getUTCFullYear(),
    d.getUTCMonth() + 1,
    d.getUTCDate(),
    d.getUTCHours(),
    d.getUTCMinutes(),
    d.getUTCSeconds() + d.getUTCMilliseconds() / 1000,
  );
}

/**
 * Fast SGP4 propagation using a precomputed Julian Day (avoids per-object Date/jday overhead in batch loops).
 */
export function propagateSgp4AtJday(satrec: SatRec, jd: number): EciState | null {
  const tsinceMinutes = (jd - satrec.jdsatepoch) * 1440;
  const result = sgp4(satrec, tsinceMinutes);
  if (!result || satrec.error !== 0) {
    return null;
  }

  const px = result.position.x;
  const py = result.position.y;
  const pz = result.position.z;
  const vx = result.velocity.x;
  const vy = result.velocity.y;
  const vz = result.velocity.z;

  if (
    !Number.isFinite(px) ||
    !Number.isFinite(py) ||
    !Number.isFinite(pz) ||
    !Number.isFinite(vx) ||
    !Number.isFinite(vy) ||
    !Number.isFinite(vz)
  ) {
    return null;
  }

  return {
    positionKm: [px, py, pz],
    velocityKmS: [vx, vy, vz],
  };
}

/**
 * Zero-allocation SGP4 propagation directly into typed arrays (for high-throughput STCA screening).
 */
export function propagateSgp4AtJdayInto(
  satrec: SatRec,
  jd: number,
  posX: Float64Array,
  posY: Float64Array,
  posZ: Float64Array,
  velX: Float64Array,
  velY: Float64Array,
  velZ: Float64Array,
  index: number,
): boolean {
  const tsinceMinutes = (jd - satrec.jdsatepoch) * 1440;
  const result = sgp4(satrec, tsinceMinutes);
  if (!result || satrec.error !== 0) {
    return false;
  }

  const px = result.position.x;
  const py = result.position.y;
  const pz = result.position.z;
  const vx = result.velocity.x;
  const vy = result.velocity.y;
  const vz = result.velocity.z;

  if (
    !Number.isFinite(px) ||
    !Number.isFinite(py) ||
    !Number.isFinite(pz) ||
    !Number.isFinite(vx) ||
    !Number.isFinite(vy) ||
    !Number.isFinite(vz)
  ) {
    return false;
  }

  posX[index] = px;
  posY[index] = py;
  posZ[index] = pz;
  velX[index] = vx;
  velY[index] = vy;
  velZ[index] = vz;
  return true;
}

export function computeRadialBoundsFromElements(
  meanMotionRevPerDay: number,
  eccentricity: number,
): RadialBoundsKm {
  const meanMotionRadPerSec = (meanMotionRevPerDay * 2 * Math.PI) / SECONDS_PER_DAY;
  const semiMajorAxisKm = Math.cbrt(
    EARTH_MU_KM3_S2 / (meanMotionRadPerSec * meanMotionRadPerSec),
  );
  return {
    perigeeRadiusKm: semiMajorAxisKm * (1 - eccentricity),
    apogeeRadiusKm: semiMajorAxisKm * (1 + eccentricity),
    semiMajorAxisKm,
    eccentricity,
  };
}

export function computeRadialBoundsFromOmm(
  omm: Pick<OMMJsonObject, 'MEAN_MOTION' | 'ECCENTRICITY'>,
): RadialBoundsKm {
  const meanMotion = Number(omm.MEAN_MOTION);
  const eccentricity = Number(omm.ECCENTRICITY);
  return computeRadialBoundsFromElements(meanMotion, eccentricity);
}

export function computeRadialBoundsFromSatRec(satrec: SatRec): RadialBoundsKm {
  const meanMotionRadPerSec = satrec.no / 60;
  const semiMajorAxisKm = Math.cbrt(
    EARTH_MU_KM3_S2 / (meanMotionRadPerSec * meanMotionRadPerSec),
  );
  const eccentricity = satrec.ecco;
  return {
    perigeeRadiusKm: semiMajorAxisKm * (1 - eccentricity),
    apogeeRadiusKm: semiMajorAxisKm * (1 + eccentricity),
    semiMajorAxisKm,
    eccentricity,
  };
}

export function computeRadialBoundsFromState(state: EciState): RadialBoundsKm {
  const [rx, ry, rz] = state.positionKm;
  const [vx, vy, vz] = state.velocityKmS;

  const r = Math.hypot(rx, ry, rz);
  const v2 = vx * vx + vy * vy + vz * vz;

  const specificEnergy = v2 / 2 - EARTH_MU_KM3_S2 / r;
  const semiMajorAxisKm = -EARTH_MU_KM3_S2 / (2 * specificEnergy);

  const rv = rx * vx + ry * vy + rz * vz;
  const coeffR = v2 / EARTH_MU_KM3_S2 - 1 / r;
  const coeffV = rv / EARTH_MU_KM3_S2;

  const ex = coeffR * rx - coeffV * vx;
  const ey = coeffR * ry - coeffV * vy;
  const ez = coeffR * rz - coeffV * vz;
  const eccentricity = Math.hypot(ex, ey, ez);

  return {
    perigeeRadiusKm: semiMajorAxisKm * (1 - eccentricity),
    apogeeRadiusKm: semiMajorAxisKm * (1 + eccentricity),
    semiMajorAxisKm,
    eccentricity,
  };
}
