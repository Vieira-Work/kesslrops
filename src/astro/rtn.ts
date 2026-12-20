import type { EciState, Vec3 } from './sgp4';

export interface RtnBasis {
  radial: Vec3;
  transverse: Vec3;
  normal: Vec3;
}

export function vecDot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function vecCross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function vecNorm(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function vecScale(a: Vec3, scalar: number): Vec3 {
  return [a[0] * scalar, a[1] * scalar, a[2] * scalar];
}

export function vecAdd(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function vecSub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function vecNormalize(a: Vec3): Vec3 {
  const n = vecNorm(a);
  if (n === 0 || !Number.isFinite(n)) {
    throw new Error('Cannot normalize zero or non-finite vector');
  }
  return [a[0] / n, a[1] / n, a[2] / n];
}

/**
 * Builds the right-handed orthonormal RTN (Radial, Transverse/Prograde, Normal) frame:
 * R = r / |r|
 * N = (r x v) / |r x v|
 * T = N x R
 */
export function computeRtnBasis(state: EciState): RtnBasis {
  const radial = vecNormalize(state.positionKm);
  const angularMomentum = vecCross(state.positionKm, state.velocityKmS);
  const normal = vecNormalize(angularMomentum);
  const transverse = vecNormalize(vecCross(normal, radial));

  return { radial, transverse, normal };
}

/**
 * Converts an impulsive maneuver delta-v from RTN (m/s) to ECI (km/s).
 * dvRtnMps = [radialMps, transverseProgradeMps, normalMps]
 */
export function dvRtnToEciKmS(state: EciState, dvRtnMps: Vec3): Vec3 {
  const { radial, transverse, normal } = computeRtnBasis(state);
  const [dvR, dvT, dvN] = dvRtnMps;
  const kmScale = 1e-3;

  return [
    (dvR * radial[0] + dvT * transverse[0] + dvN * normal[0]) * kmScale,
    (dvR * radial[1] + dvT * transverse[1] + dvN * normal[1]) * kmScale,
    (dvR * radial[2] + dvT * transverse[2] + dvN * normal[2]) * kmScale,
  ];
}

export function applyDeltaVRtn(state: EciState, dvRtnMps: Vec3): EciState {
  const dvEciKmS = dvRtnToEciKmS(state, dvRtnMps);
  return {
    positionKm: [state.positionKm[0], state.positionKm[1], state.positionKm[2]],
    velocityKmS: vecAdd(state.velocityKmS, dvEciKmS),
  };
}
