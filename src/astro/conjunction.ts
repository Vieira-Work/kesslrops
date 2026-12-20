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
  /** Optional zero-allocation batch propagator into SoA Float64Arrays */
  propagateAtInto?: (
    epochMs: number,
    posX: Float64Array,
    posY: Float64Array,
    posZ: Float64Array,
    velX: Float64Array,
    velY: Float64Array,
    velZ: Float64Array,
    index: number,
  ) => boolean;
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
  /** Ignore docked / co-orbiting formation pairs (missDistance < 2 km and relSpeed < 0.05 km/s). Default: true */
  filterDockedPairs?: boolean;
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
const DOCKED_MAX_DISTANCE_KM = 2;
const DOCKED_MAX_REL_SPEED_KM_S = 0.05;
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

const CELL_BIAS = 32768;
const CELL_STRIDE = 65536;

// 13 forward neighbor offsets (half of 26 neighbors) so each cell pair is visited once in all-on-all mode
const HALF_NEIGHBOR_OFFSETS: readonly [number, number, number][] = [
  [1, 0, 0],
  [-1, 1, 0],
  [0, 1, 0],
  [1, 1, 0],
  [-1, -1, 1],
  [0, -1, 1],
  [1, -1, 1],
  [-1, 0, 1],
  [0, 0, 1],
  [1, 0, 1],
  [-1, 1, 1],
  [0, 1, 1],
  [1, 1, 1],
];

function cellKeyNumeric(cx: number, cy: number, cz: number): number {
  return ((cx + CELL_BIAS) * CELL_STRIDE + (cy + CELL_BIAS)) * CELL_STRIDE + (cz + CELL_BIAS);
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
    filterDockedPairs = true,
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
  // Max relative speed in LEO is ~15.5 km/s; half-step separation is <= ~8 * stepSeconds km
  const candidateRadiusKm = Math.max(thresholdsKm.amber * 4, stepSeconds * 8);
  const candidateRadiusSq = candidateRadiusKm * candidateRadiusKm;
  // Linear CPA pre-filter threshold before Golden-Section refinement
  const cpaFilterKm = Math.max(thresholdsKm.amber * 1.6, 40);
  const cpaFilterSq = cpaFilterKm * cpaFilterKm;
  const halfStepWindowSec = stepSeconds * 0.6;
  // Guarantee 27-cell neighborhood invariant even for custom stepSeconds > 30s
  const effectiveCellSizeKm = Math.max(cellSizeKm, candidateRadiusKm);
  const invCellSize = 1 / effectiveCellSizeKm;

  // Track best candidate epoch per pair (key = i * N + j with i < j)
  const objectCount = objects.length;
  const bestCandidateByPair = new Map<
    number,
    { i: number; j: number; epochMs: number; approxDistSq: number }
  >();

  let spatialHashChecks = 0;
  const posX = new Float64Array(objectCount);
  const posY = new Float64Array(objectCount);
  const posZ = new Float64Array(objectCount);
  const velX = new Float64Array(objectCount);
  const velY = new Float64Array(objectCount);
  const velZ = new Float64Array(objectCount);
  const perigeeArr = new Float64Array(objectCount);
  const apogeeArr = new Float64Array(objectCount);
  for (let i = 0; i < objectCount; i += 1) {
    perigeeArr[i] = objects[i]!.radialBoundsKm.perigeeRadiusKm;
    apogeeArr[i] = objects[i]!.radialBoundsKm.apogeeRadiusKm;
  }

  const validMask = new Uint8Array(objectCount);
  const grid = new Map<number, { cx: number; cy: number; cz: number; indices: number[] }>();

  const checkPair = (idxA: number, idxB: number, epochMs: number): void => {
    const maxPerigee = perigeeArr[idxA]! > perigeeArr[idxB]! ? perigeeArr[idxA]! : perigeeArr[idxB]!;
    const minApogee = apogeeArr[idxA]! < apogeeArr[idxB]! ? apogeeArr[idxA]! : apogeeArr[idxB]!;
    if (maxPerigee > minApogee + radialMarginKm) {
      return;
    }

    spatialHashChecks += 1;
    const rx = posX[idxA]! - posX[idxB]!;
    const ry = posY[idxA]! - posY[idxB]!;
    const rz = posZ[idxA]! - posZ[idxB]!;
    const distSq = rx * rx + ry * ry + rz * rz;
    if (distSq > candidateRadiusSq) {
      return;
    }

    // Linear closest-approach estimate inside [-0.6*dt, +0.6*dt]
    const rvx = velX[idxA]! - velX[idxB]!;
    const rvy = velY[idxA]! - velY[idxB]!;
    const rvz = velZ[idxA]! - velZ[idxB]!;
    const rvSq = rvx * rvx + rvy * rvy + rvz * rvz;
    let tCpa = 0;
    if (rvSq > 1e-12) {
      tCpa = -(rx * rvx + ry * rvy + rz * rvz) / rvSq;
      if (tCpa < -halfStepWindowSec) tCpa = -halfStepWindowSec;
      else if (tCpa > halfStepWindowSec) tCpa = halfStepWindowSec;
    }
    const cxRel = rx + rvx * tCpa;
    const cyRel = ry + rvy * tCpa;
    const czRel = rz + rvz * tCpa;
    const cpaDistSq = cxRel * cxRel + cyRel * cyRel + czRel * czRel;

    if (cpaDistSq <= cpaFilterSq) {
      const primaryIdx = mode === 'target' ? targetIndex : idxA < idxB ? idxA : idxB;
      const secondaryIdx = mode === 'target' ? idxB : idxA < idxB ? idxB : idxA;
      const pairKey = primaryIdx * objectCount + secondaryIdx;
      const existing = bestCandidateByPair.get(pairKey);
      if (!existing || cpaDistSq < existing.approxDistSq) {
        bestCandidateByPair.set(pairKey, {
          i: primaryIdx,
          j: secondaryIdx,
          epochMs: epochMs + tCpa * 1000,
          approxDistSq: cpaDistSq,
        });
      }
    }
  };

  for (let step = 0; step <= totalSteps; step += 1) {
    const epochMs = Math.min(startEpochMs + step * stepMs, endEpochMs);
    validMask.fill(0);
    grid.clear();

    for (let e = 0; e < eligibleIndices.length; e += 1) {
      const idx = eligibleIndices[e]!;
      const obj = objects[idx]!;
      let ok = false;
      if (obj.propagateAtInto) {
        ok = obj.propagateAtInto(epochMs, posX, posY, posZ, velX, velY, velZ, idx);
      } else {
        const state = obj.propagateAt(epochMs);
        if (state) {
          posX[idx] = state.positionKm[0];
          posY[idx] = state.positionKm[1];
          posZ[idx] = state.positionKm[2];
          velX[idx] = state.velocityKmS[0];
          velY[idx] = state.velocityKmS[1];
          velZ[idx] = state.velocityKmS[2];
          ok = true;
        }
      }
      if (!ok) {
        continue;
      }
      validMask[idx] = 1;

      const cx = Math.floor(posX[idx]! * invCellSize);
      const cy = Math.floor(posY[idx]! * invCellSize);
      const cz = Math.floor(posZ[idx]! * invCellSize);
      const key = cellKeyNumeric(cx, cy, cz);
      const bucket = grid.get(key);
      if (bucket) {
        bucket.indices.push(idx);
      } else {
        grid.set(key, { cx, cy, cz, indices: [idx] });
      }
    }

    // Stage 2: Spatial Hashing 3D
    if (mode === 'target') {
      if (validMask[targetIndex] === 0) {
        continue;
      }
      const cx = Math.floor(posX[targetIndex]! * invCellSize);
      const cy = Math.floor(posY[targetIndex]! * invCellSize);
      const cz = Math.floor(posZ[targetIndex]! * invCellSize);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dz = -1; dz <= 1; dz += 1) {
            const bucket = grid.get(cellKeyNumeric(cx + dx, cy + dy, cz + dz));
            if (!bucket) {
              continue;
            }
            const indices = bucket.indices;
            for (let n = 0; n < indices.length; n += 1) {
              const idxB = indices[n]!;
              if (idxB !== targetIndex) {
                checkPair(targetIndex, idxB, epochMs);
              }
            }
          }
        }
      }
    } else {
      // Iterate occupied cells once; check intra-cell pairs and 13 canonical forward neighbor cells
      for (const bucket of grid.values()) {
        const listA = bucket.indices;
        const lenA = listA.length;
        for (let a = 0; a < lenA; a += 1) {
          const idxA = listA[a]!;
          for (let b = a + 1; b < lenA; b += 1) {
            checkPair(idxA, listA[b]!, epochMs);
          }
        }

        const { cx, cy, cz } = bucket;
        for (let o = 0; o < HALF_NEIGHBOR_OFFSETS.length; o += 1) {
          const offset = HALF_NEIGHBOR_OFFSETS[o]!;
          const neighbor = grid.get(
            cellKeyNumeric(cx + offset[0], cy + offset[1], cz + offset[2]),
          );
          if (!neighbor) {
            continue;
          }
          const listB = neighbor.indices;
          const lenB = listB.length;
          for (let a = 0; a < lenA; a += 1) {
            const idxA = listA[a]!;
            for (let b = 0; b < lenB; b += 1) {
              checkPair(idxA, listB[b]!, epochMs);
            }
          }
        }
      }
    }
  }

  // Stage 3: Golden-section search TCA refinement (prioritize closest linear CPA candidates)
  const alerts: ConjunctionAlert[] = [];
  let goldenSectionRefinements = 0;

  const sortedCandidates = Array.from(bestCandidateByPair.values()).sort(
    (a, b) => a.approxDistSq - b.approxDistSq,
  );
  const maxRefinements = Math.max(maxAlerts * 3, 250);
  const refinementLimit = Math.min(sortedCandidates.length, maxRefinements);
  const refineHalfWindowMs = Math.max(stepMs * 0.6, 15_000);

  for (let c = 0; c < refinementLimit; c += 1) {
    const candidate = sortedCandidates[c]!;
    const objA = objects[candidate.i]!;
    const objB = objects[candidate.j]!;
    const winStart = Math.max(startEpochMs, candidate.epochMs - refineHalfWindowMs);
    const winEnd = Math.min(endEpochMs, candidate.epochMs + refineHalfWindowMs);

    goldenSectionRefinements += 1;
    const refined = refineTcaGoldenSection(
      objA.propagateAt,
      objB.propagateAt,
      winStart,
      winEnd,
      200,
    );
    if (!refined) {
      continue;
    }

    if (
      filterDockedPairs &&
      refined.missDistanceKm < DOCKED_MAX_DISTANCE_KM &&
      refined.relativeSpeedKmS < DOCKED_MAX_REL_SPEED_KM_S
    ) {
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
