import { computeRtnBasis, vecAdd, vecNorm, vecScale } from '../astro/rtn';
import {
  createSatRecFromOmm,
  propagateSgp4,
  type EciState,
} from '../astro/sgp4';
import type { OmmRecord } from './catalogLoader';
import type { SyntheticObjectInput } from '../workers/protocol';

export const CONFLICT_PRIMARY_NORAD_ID = 25544;
export const CONFLICT_PRIMARY_ID = '25544';
export const CONFLICT_DEBRIS_ID = 'DEBRIS-SIM-01';
export const CONFLICT_DEBRIS_NAME = 'COSMOS-1408 DEB (SIM)';
export const CONFLICT_LEAD_MINUTES = 45;
export const CONFLICT_NOMINAL_MISS_KM = 0.8;

export interface ConflictScenario {
  primaryId: string;
  secondaryId: string;
  secondaryName: string;
  baseEpochMs: number;
  expectedTcaMs: number;
  nominalMissKm: number;
  syntheticObject: SyntheticObjectInput;
}

/**
 * Generates a deterministic critical conjunction scenario (~0.8 km miss distance at T0 + 45 min)
 * against the ISS (25544) at any UTC date/time.
 */
export function createConflictScenario(
  issOmm: OmmRecord,
  baseEpochMs: number,
  options?: { leadMinutes?: number; missDistanceKm?: number },
): ConflictScenario {
  const leadMinutes = options?.leadMinutes ?? CONFLICT_LEAD_MINUTES;
  const missDistanceKm = options?.missDistanceKm ?? CONFLICT_NOMINAL_MISS_KM;
  const expectedTcaMs = baseEpochMs + leadMinutes * 60 * 1000;

  const issSatRec = createSatRecFromOmm(issOmm);
  const issAtTca = propagateSgp4(issSatRec, expectedTcaMs);
  if (!issAtTca) {
    throw new Error('Could not propagate ISS state at conflict TCA epoch');
  }

  // Place debris offset strictly along R (orthogonal to T-N crossing plane)
  // so true TCA occurs at T0 + leadMinutes with exact missDistanceKm.
  // Give the debris a slightly elliptical orbit (1.035x speed -> ~103 min period vs ISS ~92.9 min)
  // to avoid artificial identical-period orbital resonance at the opposite node.
  const { radial, transverse, normal } = computeRtnBasis(issAtTca);
  const debrisSpeedKmS = vecNorm(issAtTca.velocityKmS) * 1.035;
  const crossingAngleRad = Math.PI / 3; // 60 deg crossing -> ~7.8 km/s relative speed

  const debrisAtTca: EciState = {
    positionKm: vecAdd(issAtTca.positionKm, vecScale(radial, missDistanceKm)),
    velocityKmS: vecAdd(
      vecScale(transverse, debrisSpeedKmS * Math.cos(crossingAngleRad)),
      vecScale(normal, debrisSpeedKmS * Math.sin(crossingAngleRad)),
    ),
  };

  return {
    primaryId: CONFLICT_PRIMARY_ID,
    secondaryId: CONFLICT_DEBRIS_ID,
    secondaryName: CONFLICT_DEBRIS_NAME,
    baseEpochMs,
    expectedTcaMs,
    nominalMissKm: missDistanceKm,
    syntheticObject: {
      id: CONFLICT_DEBRIS_ID,
      name: CONFLICT_DEBRIS_NAME,
      referenceEpochMs: expectedTcaMs,
      stateAtReference: debrisAtTca,
      cacheSpanHours: 4,
    },
  };
}
