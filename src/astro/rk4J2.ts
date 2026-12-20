import {
  EARTH_J2,
  EARTH_MU_KM3_S2,
  EARTH_RADIUS_KM,
  type EciState,
  type Vec3,
} from './sgp4';

export interface TrajectorySample {
  epochMs: number;
  state: EciState;
}

export interface PropagateRk4Options {
  durationSeconds: number;
  stepSeconds?: number;
}

const DEFAULT_STEP_SECONDS = 20;

export function computeJ2AccelerationKmS2(positionKm: Vec3): Vec3 {
  const [x, y, z] = positionKm;
  const r2 = x * x + y * y + z * z;
  const r = Math.sqrt(r2);
  const r3 = r2 * r;
  const r5 = r3 * r2;

  const centralFactor = -EARTH_MU_KM3_S2 / r3;
  const z2OverR2 = (z * z) / r2;
  const j2Factor = (-1.5 * EARTH_J2 * EARTH_MU_KM3_S2 * EARTH_RADIUS_KM * EARTH_RADIUS_KM) / r5;

  const xyTerm = 1 - 5 * z2OverR2;
  const zTerm = 3 - 5 * z2OverR2;

  return [
    centralFactor * x + j2Factor * x * xyTerm,
    centralFactor * y + j2Factor * y * xyTerm,
    centralFactor * z + j2Factor * z * zTerm,
  ];
}

export function rk4StepJ2(state: EciState, dtSeconds: number): EciState {
  const [x0, y0, z0] = state.positionKm;
  const [vx0, vy0, vz0] = state.velocityKmS;

  const a1 = computeJ2AccelerationKmS2([x0, y0, z0]);
  const k1r: Vec3 = [vx0, vy0, vz0];
  const k1v = a1;

  const halfDt = 0.5 * dtSeconds;

  const r2: Vec3 = [x0 + halfDt * k1r[0], y0 + halfDt * k1r[1], z0 + halfDt * k1r[2]];
  const v2: Vec3 = [vx0 + halfDt * k1v[0], vy0 + halfDt * k1v[1], vz0 + halfDt * k1v[2]];
  const a2 = computeJ2AccelerationKmS2(r2);
  const k2r = v2;
  const k2v = a2;

  const r3: Vec3 = [x0 + halfDt * k2r[0], y0 + halfDt * k2r[1], z0 + halfDt * k2r[2]];
  const v3: Vec3 = [vx0 + halfDt * k2v[0], vy0 + halfDt * k2v[1], vz0 + halfDt * k2v[2]];
  const a3 = computeJ2AccelerationKmS2(r3);
  const k3r = v3;
  const k3v = a3;

  const r4: Vec3 = [x0 + dtSeconds * k3r[0], y0 + dtSeconds * k3r[1], z0 + dtSeconds * k3r[2]];
  const v4: Vec3 = [vx0 + dtSeconds * k3v[0], vy0 + dtSeconds * k3v[1], vz0 + dtSeconds * k3v[2]];
  const a4 = computeJ2AccelerationKmS2(r4);
  const k4r = v4;
  const k4v = a4;

  const sixthDt = dtSeconds / 6;

  return {
    positionKm: [
      x0 + sixthDt * (k1r[0] + 2 * k2r[0] + 2 * k3r[0] + k4r[0]),
      y0 + sixthDt * (k1r[1] + 2 * k2r[1] + 2 * k3r[1] + k4r[1]),
      z0 + sixthDt * (k1r[2] + 2 * k2r[2] + 2 * k3r[2] + k4r[2]),
    ],
    velocityKmS: [
      vx0 + sixthDt * (k1v[0] + 2 * k2v[0] + 2 * k3v[0] + k4v[0]),
      vy0 + sixthDt * (k1v[1] + 2 * k2v[1] + 2 * k3v[1] + k4v[1]),
      vz0 + sixthDt * (k1v[2] + 2 * k2v[2] + 2 * k3v[2] + k4v[2]),
    ],
  };
}

export function propagateRk4J2(
  initialState: EciState,
  startEpochMs: number,
  options: PropagateRk4Options,
): TrajectorySample[] {
  const { durationSeconds, stepSeconds = DEFAULT_STEP_SECONDS } = options;
  if (stepSeconds <= 0 || !Number.isFinite(stepSeconds)) {
    throw new Error('stepSeconds must be a positive finite number');
  }
  if (!Number.isFinite(durationSeconds)) {
    throw new Error('durationSeconds must be finite');
  }

  const samples: TrajectorySample[] = [
    {
      epochMs: startEpochMs,
      state: {
        positionKm: [...initialState.positionKm],
        velocityKmS: [...initialState.velocityKmS],
      },
    },
  ];

  if (durationSeconds === 0) {
    return samples;
  }

  const direction = Math.sign(durationSeconds);
  const absDuration = Math.abs(durationSeconds);
  const fullSteps = Math.floor(absDuration / stepSeconds);
  const remainder = absDuration - fullSteps * stepSeconds;

  let currentState = samples[0]!.state;
  let elapsedSeconds = 0;

  for (let i = 0; i < fullSteps; i += 1) {
    const dt = direction * stepSeconds;
    currentState = rk4StepJ2(currentState, dt);
    elapsedSeconds += dt;
    samples.push({
      epochMs: startEpochMs + elapsedSeconds * 1000,
      state: currentState,
    });
  }

  if (remainder > 1e-9) {
    const dt = direction * remainder;
    currentState = rk4StepJ2(currentState, dt);
    elapsedSeconds += dt;
    samples.push({
      epochMs: startEpochMs + elapsedSeconds * 1000,
      state: currentState,
    });
  }

  return samples;
}

export function propagateRk4J2ToEpoch(
  initialState: EciState,
  startEpochMs: number,
  targetEpochMs: number,
  maxStepSeconds: number = DEFAULT_STEP_SECONDS,
): EciState {
  const durationSeconds = (targetEpochMs - startEpochMs) / 1000;
  if (durationSeconds === 0) {
    return {
      positionKm: [...initialState.positionKm],
      velocityKmS: [...initialState.velocityKmS],
    };
  }

  const direction = Math.sign(durationSeconds);
  const absDuration = Math.abs(durationSeconds);
  const fullSteps = Math.floor(absDuration / maxStepSeconds);
  const remainder = absDuration - fullSteps * maxStepSeconds;

  let currentState: EciState = {
    positionKm: [...initialState.positionKm],
    velocityKmS: [...initialState.velocityKmS],
  };

  for (let i = 0; i < fullSteps; i += 1) {
    currentState = rk4StepJ2(currentState, direction * maxStepSeconds);
  }
  if (remainder > 1e-9) {
    currentState = rk4StepJ2(currentState, direction * remainder);
  }

  return currentState;
}

/**
 * Cubic Hermite interpolation of position and velocity between adjacent trajectory samples.
 * Assumes samples are sorted in ascending order of epochMs.
 */
export function sampleTrajectoryAtEpoch(
  samples: readonly TrajectorySample[],
  epochMs: number,
): EciState | null {
  if (samples.length === 0) {
    return null;
  }

  const first = samples[0]!;
  const last = samples[samples.length - 1]!;
  if (epochMs < first.epochMs || epochMs > last.epochMs) {
    return null;
  }
  if (epochMs === first.epochMs) {
    return first.state;
  }
  if (epochMs === last.epochMs) {
    return last.state;
  }

  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid]!.epochMs <= epochMs) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const s0 = samples[lo]!;
  const s1 = samples[hi]!;
  const dtSeconds = (s1.epochMs - s0.epochMs) / 1000;
  if (dtSeconds <= 0) {
    return s0.state;
  }

  const u = (epochMs - s0.epochMs) / (s1.epochMs - s0.epochMs);
  const u2 = u * u;
  const u3 = u2 * u;

  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;

  const dh00 = (6 * u2 - 6 * u) / dtSeconds;
  const dh10 = 3 * u2 - 4 * u + 1;
  const dh01 = (-6 * u2 + 6 * u) / dtSeconds;
  const dh11 = 3 * u2 - 2 * u;

  const p0 = s0.state.positionKm;
  const v0 = s0.state.velocityKmS;
  const p1 = s1.state.positionKm;
  const v1 = s1.state.velocityKmS;

  return {
    positionKm: [
      h00 * p0[0] + h10 * dtSeconds * v0[0] + h01 * p1[0] + h11 * dtSeconds * v1[0],
      h00 * p0[1] + h10 * dtSeconds * v0[1] + h01 * p1[1] + h11 * dtSeconds * v1[1],
      h00 * p0[2] + h10 * dtSeconds * v0[2] + h01 * p1[2] + h11 * dtSeconds * v1[2],
    ],
    velocityKmS: [
      dh00 * p0[0] + dh10 * v0[0] + dh01 * p1[0] + dh11 * v1[0],
      dh00 * p0[1] + dh10 * v0[1] + dh01 * p1[1] + dh11 * v1[1],
      dh00 * p0[2] + dh10 * v0[2] + dh01 * p1[2] + dh11 * v1[2],
    ],
  };
}
