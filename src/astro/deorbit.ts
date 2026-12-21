import { eciToGeodeticCoords } from './coordinates';
import { rk4StepJ2, type TrajectorySample } from './rk4J2';
import {
  EARTH_MU_KM3_S2,
  EARTH_RADIUS_KM,
  type EciState,
  type Vec3,
} from './sgp4';

export const POINT_NEMO = {
  latDeg: -48.8767,
  lonDeg: -123.3933,
} as const;

const MEAN_EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;
const DEFAULT_TARGET_PERIGEE_ALT_KM = 80;
const DEFAULT_REENTRY_ALT_KM = 100;
const DEFAULT_STEP_SECONDS = 10;
const DEFAULT_MAX_DURATION_SECONDS = 7200;
const HIGH_DV_WARNING_MPS = 1200;

export interface DeorbitDeltaVResult {
  dvRetrogradeMps: number;
  targetPerigeeAltKm: number;
  burnDirectionEci: Vec3;
  postBurnState: EciState;
  warning?: string;
}

export interface DeorbitSimulationOptions {
  targetPerigeeAltKm?: number;
  reentryAltKm?: number;
  stepSeconds?: number;
  maxDurationSeconds?: number;
}

export interface DeorbitSimulationResult {
  dvRetrogradeMps: number;
  targetPerigeeAltKm: number;
  burnDirectionEci: Vec3;
  reentered: boolean;
  timeToReentrySec: number;
  reentryEpochMs: number;
  reentryLatDeg: number;
  reentryLonDeg: number;
  reentryAltKm: number;
  distanceToPointNemoKm: number;
  warning?: string;
  trajectorySamples: TrajectorySample[];
}

/**
 * Great-circle surface distance (km) between two geodetic points using the Haversine formula.
 */
export function haversineDistanceKm(
  lat1Deg: number,
  lon1Deg: number,
  lat2Deg: number,
  lon2Deg: number,
): number {
  const lat1 = lat1Deg * DEG_TO_RAD;
  const lat2 = lat2Deg * DEG_TO_RAD;
  const dLat = (lat2Deg - lat1Deg) * DEG_TO_RAD;
  const dLon = (lon2Deg - lon1Deg) * DEG_TO_RAD;

  const sinHalfLat = Math.sin(dLat / 2);
  const sinHalfLon = Math.sin(dLon / 2);
  const a =
    sinHalfLat * sinHalfLat +
    Math.cos(lat1) * Math.cos(lat2) * sinHalfLon * sinHalfLon;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));

  return MEAN_EARTH_RADIUS_KM * c;
}

/**
 * Computes the retrograde delta-v (vis-viva transfer) required to lower orbital perigee
 * to `targetPerigeeAltKm` (default 80 km) from the current ECI state.
 */
export function computeDeorbitDeltaV(
  state: EciState,
  targetPerigeeAltKm: number = DEFAULT_TARGET_PERIGEE_ALT_KM,
): DeorbitDeltaVResult {
  const [rx, ry, rz] = state.positionKm;
  const [vx, vy, vz] = state.velocityKmS;

  const r = Math.hypot(rx, ry, rz);
  const v = Math.hypot(vx, vy, vz);
  if (r <= 0 || v <= 0 || !Number.isFinite(r) || !Number.isFinite(v)) {
    throw new Error('Invalid ECI state for deorbit delta-v calculation');
  }

  const burnDirectionEci: Vec3 = [-vx / v, -vy / v, -vz / v];
  const rPerigeeTargetKm = EARTH_RADIUS_KM + targetPerigeeAltKm;

  if (r <= rPerigeeTargetKm) {
    return {
      dvRetrogradeMps: 0,
      targetPerigeeAltKm,
      burnDirectionEci,
      postBurnState: {
        positionKm: [rx, ry, rz],
        velocityKmS: [vx, vy, vz],
      },
    };
  }

  const aTransferKm = 0.5 * (r + rPerigeeTargetKm);
  const vTargetKmS = Math.sqrt(
    Math.max(0, EARTH_MU_KM3_S2 * (2 / r - 1 / aTransferKm)),
  );
  const dvRetrogradeKmS = Math.max(0, v - vTargetKmS);
  const dvRetrogradeMps = dvRetrogradeKmS * 1000;

  const postBurnState: EciState = {
    positionKm: [rx, ry, rz],
    velocityKmS: [
      vx + burnDirectionEci[0] * dvRetrogradeKmS,
      vy + burnDirectionEci[1] * dvRetrogradeKmS,
      vz + burnDirectionEci[2] * dvRetrogradeKmS,
    ],
  };

  const warning =
    dvRetrogradeMps > HIGH_DV_WARNING_MPS
      ? `High Δv (${Math.round(dvRetrogradeMps)} m/s) required for direct deorbit from this altitude.`
      : undefined;

  return {
    dvRetrogradeMps,
    targetPerigeeAltKm,
    burnDirectionEci,
    postBurnState,
    warning,
  };
}

/**
 * Simulates an impulsive retrograde deorbit burn and propagates the descent trajectory
 * with RK4+J2 until crossing the Karman line (`reentryAltKm`, default 100 km), refining
 * the exact crossing epoch and computing surface distance to Point Nemo.
 */
export function simulateDeorbitBurn(
  initialState: EciState,
  burnEpochMs: number,
  options: DeorbitSimulationOptions = {},
): DeorbitSimulationResult {
  const targetPerigeeAltKm = options.targetPerigeeAltKm ?? DEFAULT_TARGET_PERIGEE_ALT_KM;
  const reentryAltKm = options.reentryAltKm ?? DEFAULT_REENTRY_ALT_KM;
  const stepSeconds = options.stepSeconds ?? DEFAULT_STEP_SECONDS;
  const maxDurationSeconds = options.maxDurationSeconds ?? DEFAULT_MAX_DURATION_SECONDS;

  const dvPlan = computeDeorbitDeltaV(initialState, targetPerigeeAltKm);

  const trajectorySamples: TrajectorySample[] = [
    {
      epochMs: burnEpochMs,
      state: dvPlan.postBurnState,
    },
  ];

  const startGeo = eciToGeodeticCoords(dvPlan.postBurnState.positionKm, burnEpochMs);
  if (startGeo.altKm <= reentryAltKm) {
    return {
      dvRetrogradeMps: dvPlan.dvRetrogradeMps,
      targetPerigeeAltKm: dvPlan.targetPerigeeAltKm,
      burnDirectionEci: dvPlan.burnDirectionEci,
      reentered: true,
      timeToReentrySec: 0,
      reentryEpochMs: burnEpochMs,
      reentryLatDeg: startGeo.latDeg,
      reentryLonDeg: startGeo.lonDeg,
      reentryAltKm: startGeo.altKm,
      distanceToPointNemoKm: haversineDistanceKm(
        startGeo.latDeg,
        startGeo.lonDeg,
        POINT_NEMO.latDeg,
        POINT_NEMO.lonDeg,
      ),
      warning: dvPlan.warning,
      trajectorySamples,
    };
  }

  let prevState = dvPlan.postBurnState;
  let prevEpochMs = burnEpochMs;
  let elapsedSec = 0;
  let reentered = false;
  let finalEpochMs = burnEpochMs;
  let finalGeo = startGeo;

  const maxSteps = Math.max(1, Math.ceil(maxDurationSeconds / stepSeconds));

  for (let step = 1; step <= maxSteps; step += 1) {
    const dt = Math.min(stepSeconds, maxDurationSeconds - elapsedSec);
    if (dt <= 0) {
      break;
    }

    const nextState = rk4StepJ2(prevState, dt);
    const nextEpochMs = prevEpochMs + dt * 1000;
    elapsedSec += dt;

    // Quick spherical radius check before full geodetic conversion
    const rKm = Math.hypot(
      nextState.positionKm[0],
      nextState.positionKm[1],
      nextState.positionKm[2],
    );
    const nearInterface = rKm - EARTH_RADIUS_KM <= reentryAltKm + 30;

    if (nearInterface) {
      const nextGeo = eciToGeodeticCoords(nextState.positionKm, nextEpochMs);
      if (nextGeo.altKm <= reentryAltKm) {
        // Refine exact Karman line crossing via bisection with RK4+J2
        let loSec = 0;
        let hiSec = dt;
        let crossingState = nextState;
        let crossingEpochMs = nextEpochMs;
        let crossingGeo = nextGeo;

        for (let iter = 0; iter < 12; iter += 1) {
          const midSec = 0.5 * (loSec + hiSec);
          const midState = rk4StepJ2(prevState, midSec);
          const midEpochMs = prevEpochMs + midSec * 1000;
          const midGeo = eciToGeodeticCoords(midState.positionKm, midEpochMs);

          if (midGeo.altKm <= reentryAltKm) {
            hiSec = midSec;
            crossingState = midState;
            crossingEpochMs = midEpochMs;
            crossingGeo = midGeo;
          } else {
            loSec = midSec;
          }
        }

        trajectorySamples.push({
          epochMs: crossingEpochMs,
          state: crossingState,
        });
        reentered = true;
        finalEpochMs = crossingEpochMs;
        finalGeo = crossingGeo;
        break;
      }
    }

    trajectorySamples.push({
      epochMs: nextEpochMs,
      state: nextState,
    });
    prevState = nextState;
    prevEpochMs = nextEpochMs;
  }

  if (!reentered) {
    finalEpochMs = prevEpochMs;
    finalGeo = eciToGeodeticCoords(prevState.positionKm, prevEpochMs);
  }

  const distanceToPointNemoKm = haversineDistanceKm(
    finalGeo.latDeg,
    finalGeo.lonDeg,
    POINT_NEMO.latDeg,
    POINT_NEMO.lonDeg,
  );

  return {
    dvRetrogradeMps: dvPlan.dvRetrogradeMps,
    targetPerigeeAltKm: dvPlan.targetPerigeeAltKm,
    burnDirectionEci: dvPlan.burnDirectionEci,
    reentered,
    timeToReentrySec: (finalEpochMs - burnEpochMs) / 1000,
    reentryEpochMs: finalEpochMs,
    reentryLatDeg: finalGeo.latDeg,
    reentryLonDeg: finalGeo.lonDeg,
    reentryAltKm: finalGeo.altKm,
    distanceToPointNemoKm,
    warning: dvPlan.warning,
    trajectorySamples,
  };
}
