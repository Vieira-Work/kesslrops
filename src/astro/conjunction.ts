import { sampleTrajectoryAtEpoch, type TrajectorySample } from './rk4J2';
import { vecNorm, vecSub } from './rtn';
import type { EciState, RadialBoundsKm, Vec3 } from './sgp4';

export type AlertSeverity = 'red' | 'amber' | 'green';

export interface StcaThresholdsKm {
  red: number;
  amber: number;
}

export interface ConjunctionObject {
  id: string;
  name: string;
  radialBoundsKm: RadialBoundsKm;
  propagateAt: (epochMs: number) => EciState | null;
}

export interface ConjunctionAlert {
  primaryId: string;
  primaryName: string;
  secondaryId: string;
  secondaryName: string;
  tcaMs: number;
  missDistanceKm: number;
  relativeSpeedKmS: number;
  severity: AlertSeverity;
  primaryPositionKm: Vec3;
  secondaryPositionKm: Vec3;
}

export interface StcaOptions {
  startEpochMs: number;
  horizonHours?: number;
  stepSeconds?: number;
  cellSizeKm?: number;
  mode?: 'all-on-all' | 'target';
  targetId?: string;
  thresholdsKm?: StcaThresholdsKm;
  radialMarginKm?: number;
  maxAlerts?: number;
}

export interface StcaResult {
  alerts: ConjunctionAlert[];
  candidatePairsAfterApogeePerigee: number;
  spatialHashChecks: number;
  goldenSectionRefinements: number;
}

export interface TrajectoryConjunctionEvaluation {
  tcaMs: number;
  missDistanceKm: number;
  relativeSpeedKmS: number;
  severity: AlertSeverity;
}

const DEFAULT_THRESHOLDS_KM: StcaThresholdsKm = { red: 5, amber: 25 };
const DEFAULT_HORIZON_HOURS = 24;
const DEFAULT_STEP_SECONDS = 30;
const DEFAULT_CELL_SIZE_KM = 250;
const DEFAULT_RADIAL_MARGIN_KM = 50;
const GOLDEN_RATIO_CONJUGATE = (Math.sqrt(5) - 1) / 2;

export function classifyConjunctionSeverity(
  missDistanceKm: number,
  thresholdsKm: StcaThresholdsKm = DEFAULT_THRESHOLDS_KM,
): AlertSeverity {
  if (missDistanceKm <= thresholdsKm.red) {
    return 'red';
  }
  if (missDistanceKm <= thresholdsKm.amber) {
    return 'amber';
  }
  return 'green';
}

/**
 * Stage 1 (Hoots Apogee/Perigee filter):
 * Two orbits can only come within `marginKm` if their radial bands overlap.
 */
export function radialIntervalsOverlap(
  a: RadialBoundsKm,
  b: RadialBoundsKm,
  marginKm: number = DEFAULT_RADIAL_MARGIN_KM,
): boolean {
  const maxPerigee = Math.max(a.perigeeRadiusKm, b.perigeeRadiusKm);
  const minApogee = Math.min(a.apogeeRadiusKm, b.apogeeRadiusKm);
  return maxPerigee <= minApogee + marginKm;
}

export function refineTcaGoldenSection(
  propagateA: (epochMs: number) => EciState | null,
  propagateB: (epochMs: number) => EciState | null,
  windowStartMs: number,
  windowEndMs: number,
  toleranceMs: number = 50,
): {
  tcaMs: number;
  missDistanceKm: number;
  relativeSpeedKmS: number;
  primaryPositionKm: Vec3;
  secondaryPositionKm: Vec3;
} | null {
  const evalDist = (tMs: number): number => {
    const sA = propagateA(tMs);
    const sB = propagateB(tMs);
    if (!sA || !sB) {
      return Number.POSITIVE_INFINITY;
    }
    return vecNorm(vecSub(sA.positionKm, sB.positionKm));
  };

  let a = windowStartMs;
  let b = windowEndMs;
  let c = b - GOLDEN_RATIO_CONJUGATE * (b - a);
  let d = a + GOLDEN_RATIO_CONJUGATE * (b - a);
  let fc = evalDist(c);
  let fd = evalDist(d);

  for (let iter = 0; iter < 60 && b - a > toleranceMs; iter += 1) {
    if (fc < fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - GOLDEN_RATIO_CONJUGATE * (b - a);
      fc = evalDist(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + GOLDEN_RATIO_CONJUGATE * (b - a);
      fd = evalDist(d);
    }
  }

  const tcaMs = (a + b) / 2;
  const sA = propagateA(tcaMs);
  const sB = propagateB(tcaMs);
  if (!sA || !sB) {
    return null;
  }

  return {
    tcaMs,
    missDistanceKm: vecNorm(vecSub(sA.positionKm, sB.positionKm)),
    relativeSpeedKmS: vecNorm(vecSub(sA.velocityKmS, sB.velocityKmS)),
    primaryPositionKm: sA.positionKm,
    secondaryPositionKm: sB.positionKm,
  };
}

function cellKey(cx: number, cy: number, cz: number): string {
  return `${cx},${cy},${cz}`;
}

/**
 * 3-stage Short-Term Conflict Alert (STCA) screening engine:
 * 1) Apogee/Perigee radial band filter (Hoots)
 * 2) 3D ECI Spatial Hashing per time step (27-cell neighborhood)
 * 3) Golden-section search TCA refinement
 */
export function screenConjunctions(
  objects: readonly ConjunctionObject[],
  options: StcaOptions,
): StcaResult {
  const {
    startEpochMs,
    horizonHours = DEFAULT_HORIZON_HOURS,
    stepSeconds = DEFAULT_STEP_SECONDS,
    cellSizeKm = DEFAULT_CELL_SIZE_KM,
    mode = 'all-on-all',
    targetId,
    thresholdsKm = DEFAULT_THRESHOLDS_KM,
    radialMarginKm = DEFAULT_RADIAL_MARGIN_KM,
    maxAlerts = 100,
  } = options;

  if (objects.length < 2) {
    return {
      alerts: [],
      candidatePairsAfterApogeePerigee: 0,
      spatialHashChecks: 0,
      goldenSectionRefinements: 0,
    };
  }

  const targetIndex =
    mode === 'target' && targetId ? objects.findIndex((o) => o.id === targetId) : -1;
  if (mode === 'target' && targetIndex === -1) {
    return {
      alerts: [],
      candidatePairsAfterApogeePerigee: 0,
      spatialHashChecks: 0,
      goldenSectionRefinements: 0,
    };
  }

  // Stage 1: Apogee/Perigee eligibility tracking
  const eligibleIndices: number[] = [];
  let candidatePairsAfterApogeePerigee = 0;

  if (mode === 'target') {
    const targetObj = objects[targetIndex]!;
    eligibleIndices.push(targetIndex);
    for (let i = 0; i < objects.length; i += 1) {
      if (i === targetIndex) {
        continue;
      }
      if (radialIntervalsOverlap(targetObj.radialBoundsKm, objects[i]!.radialBoundsKm, radialMarginKm)) {
        eligibleIndices.push(i);
        candidatePairsAfterApogeePerigee += 1;
      }
    }
  } else {
    for (let i = 0; i < objects.length; i += 1) {
      eligibleIndices.push(i);
    }
    for (let i = 0; i < objects.length; i += 1) {
      const boundsI = objects[i]!.radialBoundsKm;
      for (let j = i + 1; j < objects.length; j += 1) {
        if (radialIntervalsOverlap(boundsI, objects[j]!.radialBoundsKm, radialMarginKm)) {
          candidatePairsAfterApogeePerigee += 1;
        }
      }
    }
  }

  const stepMs = stepSeconds * 1000;
  const endEpochMs = startEpochMs + horizonHours * 3600 * 1000;
  const totalSteps = Math.max(1, Math.ceil((endEpochMs - startEpochMs) / stepMs));
  const candidateRadiusKm = Math.max(thresholdsKm.amber * 4, stepSeconds * 9);

  // Track best candidate epoch per pair (key = "i:j" with i < j)
  const bestCandidateByPair = new Map<
    string,
    { i: number; j: number; epochMs: number; approxDistKm: number }
  >();

  let spatialHashChecks = 0;
  const positions = new Map<number, Vec3>();
  const grid = new Map<string, number[]>();

  for (let step = 0; step <= totalSteps; step += 1) {
    const epochMs = Math.min(startEpochMs + step * stepMs, endEpochMs);
    positions.clear();
    grid.clear();

    for (const idx of eligibleIndices) {
      const state = objects[idx]!.propagateAt(epochMs);
      if (!state) {
        continue;
      }
      const pos = state.positionKm;
      positions.set(idx, pos);

      const cx = Math.floor(pos[0] / cellSizeKm);
      const cy = Math.floor(pos[1] / cellSizeKm);
      const cz = Math.floor(pos[2] / cellSizeKm);
      const key = cellKey(cx, cy, cz);
      const bucket = grid.get(key);
      if (bucket) {
        bucket.push(idx);
      } else {
        grid.set(key, [idx]);
      }
    }

    // Stage 2: Spatial Hashing 3D (check same cell + 26 neighbors)
    const queryIndices = mode === 'target' ? [targetIndex] : eligibleIndices;

    for (const idxA of queryIndices) {
      const posA = positions.get(idxA);
      if (!posA) {
        continue;
      }
      const objA = objects[idxA]!;
      const cx = Math.floor(posA[0] / cellSizeKm);
      const cy = Math.floor(posA[1] / cellSizeKm);
      const cz = Math.floor(posA[2] / cellSizeKm);

      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dz = -1; dz <= 1; dz += 1) {
            const neighbors = grid.get(cellKey(cx + dx, cy + dy, cz + dz));
            if (!neighbors) {
              continue;
            }
            for (const idxB of neighbors) {
              if (idxB === idxA) {
                continue;
              }
              if (mode === 'all-on-all' && idxB < idxA) {
                continue;
              }
              const objB = objects[idxB]!;
              if (!radialIntervalsOverlap(objA.radialBoundsKm, objB.radialBoundsKm, radialMarginKm)) {
                continue;
              }

              spatialHashChecks += 1;
              const posB = positions.get(idxB);
              if (!posB) {
                continue;
              }

              const distKm = Math.hypot(
                posA[0] - posB[0],
                posA[1] - posB[1],
                posA[2] - posB[2],
              );

              if (distKm <= candidateRadiusKm) {
                const primaryIdx = mode === 'target' ? targetIndex : Math.min(idxA, idxB);
                const secondaryIdx = mode === 'target' ? idxB : Math.max(idxA, idxB);
                const pairKey = `${primaryIdx}:${secondaryIdx}`;
                const existing = bestCandidateByPair.get(pairKey);
                if (!existing || distKm < existing.approxDistKm) {
                  bestCandidateByPair.set(pairKey, {
                    i: primaryIdx,
                    j: secondaryIdx,
                    epochMs,
                    approxDistKm: distKm,
                  });
                }
              }
            }
          }
        }
      }
    }
  }

  // Stage 3: Golden-section search TCA refinement
  const alerts: ConjunctionAlert[] = [];
  let goldenSectionRefinements = 0;

  for (const candidate of bestCandidateByPair.values()) {
    const objA = objects[candidate.i]!;
    const objB = objects[candidate.j]!;
    const winStart = Math.max(startEpochMs, candidate.epochMs - stepMs);
    const winEnd = Math.min(endEpochMs, candidate.epochMs + stepMs);

    goldenSectionRefinements += 1;
    const refined = refineTcaGoldenSection(objA.propagateAt, objB.propagateAt, winStart, winEnd);
    if (!refined) {
      continue;
    }

    const severity = classifyConjunctionSeverity(refined.missDistanceKm, thresholdsKm);
    if (severity === 'green') {
      continue;
    }

    alerts.push({
      primaryId: objA.id,
      primaryName: objA.name,
      secondaryId: objB.id,
      secondaryName: objB.name,
      tcaMs: refined.tcaMs,
      missDistanceKm: refined.missDistanceKm,
      relativeSpeedKmS: refined.relativeSpeedKmS,
      severity,
      primaryPositionKm: refined.primaryPositionKm,
      secondaryPositionKm: refined.secondaryPositionKm,
    });
  }

  alerts.sort((a, b) => a.missDistanceKm - b.missDistanceKm || a.tcaMs - b.tcaMs);

  return {
    alerts: alerts.slice(0, maxAlerts),
    candidatePairsAfterApogeePerigee,
    spatialHashChecks,
    goldenSectionRefinements,
  };
}

/**
 * Re-evaluates minimum miss distance and TCA between a pre-propagated
 * post-maneuver trajectory (e.g. RK4+J2) and a secondary object propagator.
 */
export function evaluateTrajectoryConjunction(
  primarySamples: readonly TrajectorySample[],
  secondaryPropagateAt: (epochMs: number) => EciState | null,
  thresholdsKm: StcaThresholdsKm = DEFAULT_THRESHOLDS_KM,
): TrajectoryConjunctionEvaluation | null {
  if (primarySamples.length < 2) {
    return null;
  }

  let bestIdx = -1;
  let bestDistKm = Number.POSITIVE_INFINITY;

  for (let i = 0; i < primarySamples.length; i += 1) {
    const sample = primarySamples[i]!;
    const secState = secondaryPropagateAt(sample.epochMs);
    if (!secState) {
      continue;
    }
    const distKm = vecNorm(vecSub(sample.state.positionKm, secState.positionKm));
    if (distKm < bestDistKm) {
      bestDistKm = distKm;
      bestIdx = i;
    }
  }

  if (bestIdx === -1) {
    return null;
  }

  const winStart = primarySamples[Math.max(0, bestIdx - 1)]!.epochMs;
  const winEnd = primarySamples[Math.min(primarySamples.length - 1, bestIdx + 1)]!.epochMs;

  const refined = refineTcaGoldenSection(
    (tMs) => sampleTrajectoryAtEpoch(primarySamples, tMs),
    secondaryPropagateAt,
    winStart,
    winEnd,
  );

  if (!refined) {
    return null;
  }

  return {
    tcaMs: refined.tcaMs,
    missDistanceKm: refined.missDistanceKm,
    relativeSpeedKmS: refined.relativeSpeedKmS,
    severity: classifyConjunctionSeverity(refined.missDistanceKm, thresholdsKm),
  };
}
