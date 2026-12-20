import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCatalogSnapshot } from '../data/catalogLoader';
import {
  evaluateTrajectoryConjunction,
  radialIntervalsOverlap,
  screenConjunctions,
  type ConjunctionObject,
} from './conjunction';
import {
  propagateRk4J2,
  propagateRk4J2ToEpoch,
  sampleTrajectoryAtEpoch,
} from './rk4J2';
import {
  applyDeltaVRtn,
  computeRtnBasis,
  vecAdd,
  vecNorm,
  vecScale,
} from './rtn';
import {
  computeRadialBoundsFromOmm,
  computeRadialBoundsFromState,
  createSatRecFromOmm,
  propagateSgp4,
  type EciState,
} from './sgp4';

describe('conjunction (3-stage STCA + CAM clearance)', () => {
  it('filters non-overlapping radial bands in stage 1 (Apogee/Perigee)', () => {
    const leo = { perigeeRadiusKm: 6780, apogeeRadiusKm: 6810, semiMajorAxisKm: 6795, eccentricity: 0.002 };
    const geo = { perigeeRadiusKm: 42150, apogeeRadiusKm: 42175, semiMajorAxisKm: 42164, eccentricity: 0.0003 };
    expect(radialIntervalsOverlap(leo, geo, 50)).toBe(false);
    expect(radialIntervalsOverlap(leo, { ...leo, perigeeRadiusKm: 6830, apogeeRadiusKm: 6860 }, 50)).toBe(true);
  });

  it('detects a deterministic ~0.8 km red conjunction at T0+45m and clears it to green after prograde CAM', async () => {
    const snapshotPath = path.resolve(process.cwd(), 'public', 'data', 'gp-snapshot.json');
    const snapshot = parseCatalogSnapshot(JSON.parse(await readFile(snapshotPath, 'utf8')));
    const issEntry = snapshot.objects.find((obj) => obj.noradId === 25544)!;
    const issSatRec = createSatRecFromOmm(issEntry.omm);

    const t0 = Date.parse(snapshot.fetchedAt);
    const expectedTcaMs = t0 + 45 * 60 * 1000;
    const issAtTca = propagateSgp4(issSatRec, expectedTcaMs)!;

    // Construct synthetic debris crossing ISS at T0+45m with ~0.8 km radial offset (orthogonal to T-N plane)
    const { radial, transverse, normal } = computeRtnBasis(issAtTca);
    const speedKmS = vecNorm(issAtTca.velocityKmS);
    const debrisAtTca: EciState = {
      positionKm: vecAdd(issAtTca.positionKm, vecScale(radial, 0.8)),
      velocityKmS: vecAdd(
        vecScale(transverse, speedKmS * Math.cos(Math.PI / 3)),
        vecScale(normal, speedKmS * Math.sin(Math.PI / 3)),
      ),
    };

    // Pre-propagate debris from T0 to T0+90m using RK4+J2 for fast deterministic evaluation
    const debrisAtT0 = propagateRk4J2ToEpoch(debrisAtTca, expectedTcaMs, t0, 15);
    const debrisSamples = propagateRk4J2(debrisAtT0, t0, {
      durationSeconds: 90 * 60,
      stepSeconds: 15,
    });

    const issObj: ConjunctionObject = {
      id: '25544',
      name: issEntry.name,
      radialBoundsKm: computeRadialBoundsFromOmm(issEntry.omm),
      propagateAt: (epochMs) => propagateSgp4(issSatRec, epochMs),
    };

    const debrisObj: ConjunctionObject = {
      id: 'DEBRIS-SIM-01',
      name: 'DEBRIS-SIM-01',
      radialBoundsKm: computeRadialBoundsFromState(debrisAtTca),
      propagateAt: (epochMs) => sampleTrajectoryAtEpoch(debrisSamples, epochMs),
    };

    // Include a high-altitude object to ensure stage-1 filtering drops it cleanly
    const geoDummy: ConjunctionObject = {
      id: 'GEO-DUMMY',
      name: 'GEO-DUMMY',
      radialBoundsKm: {
        perigeeRadiusKm: 42150,
        apogeeRadiusKm: 42175,
        semiMajorAxisKm: 42164,
        eccentricity: 0.0003,
      },
      propagateAt: () => ({ positionKm: [42164, 0, 0], velocityKmS: [0, 3.075, 0] }),
    };

    const stca = screenConjunctions([issObj, debrisObj, geoDummy], {
      startEpochMs: t0,
      horizonHours: 1.5,
      stepSeconds: 30,
      cellSizeKm: 250,
      mode: 'target',
      targetId: '25544',
      thresholdsKm: { red: 5, amber: 25 },
    });

    // GEO dummy was filtered out by Stage 1 Apogee/Perigee
    expect(stca.candidatePairsAfterApogeePerigee).toBe(1);
    expect(stca.goldenSectionRefinements).toBeGreaterThanOrEqual(1);
    expect(stca.alerts.length).toBeGreaterThanOrEqual(1);

    const redAlert = stca.alerts.find((a) => a.secondaryId === 'DEBRIS-SIM-01')!;
    expect(redAlert).toBeDefined();
    expect(redAlert.severity).toBe('red');
    expect(Math.abs(redAlert.tcaMs - expectedTcaMs)).toBeLessThan(2_000);
    expect(redAlert.missDistanceKm).toBeGreaterThan(0.65);
    expect(redAlert.missDistanceKm).toBeLessThan(0.95);
    expect(redAlert.relativeSpeedKmS).toBeGreaterThan(5);

    // Apply prograde CAM burn at T0 (+3.5 m/s along T) and propagate ISS with RK4+J2
    const issAtT0 = propagateSgp4(issSatRec, t0)!;
    const issBurned = applyDeltaVRtn(issAtT0, [0, 3.5, 0]);
    const issPostCamSamples = propagateRk4J2(issBurned, t0, {
      durationSeconds: 90 * 60,
      stepSeconds: 15,
    });

    const postCamEval = evaluateTrajectoryConjunction(
      issPostCamSamples,
      debrisObj.propagateAt,
      { red: 5, amber: 25 },
    )!;

    expect(postCamEval).not.toBeNull();
    expect(postCamEval.missDistanceKm).toBeGreaterThan(25);
    expect(postCamEval.severity).toBe('green');
  });

  it('filters docked/formation pairs with near-zero relative speed (< 0.05 km/s at < 2 km)', async () => {
    const snapshotPath = path.resolve(process.cwd(), 'public', 'data', 'gp-snapshot.json');
    const snapshot = parseCatalogSnapshot(JSON.parse(await readFile(snapshotPath, 'utf8')));
    const issEntry = snapshot.objects.find((obj) => obj.noradId === 25544)!;
    const issSatRec = createSatRecFromOmm(issEntry.omm);

    const t0 = Date.parse(snapshot.fetchedAt);
    const issObj: ConjunctionObject = {
      id: '25544',
      name: issEntry.name,
      radialBoundsKm: computeRadialBoundsFromOmm(issEntry.omm),
      propagateAt: (epochMs) => propagateSgp4(issSatRec, epochMs),
    };

    // Simulated docked module flying 50 meters away with ~0.001 km/s relative speed
    const dockedObj: ConjunctionObject = {
      id: 'DOCKED-MOD',
      name: 'ISS (NAUKA)',
      radialBoundsKm: computeRadialBoundsFromOmm(issEntry.omm),
      propagateAt: (epochMs) => {
        const s = propagateSgp4(issSatRec, epochMs);
        if (!s) {
          return null;
        }
        return {
          positionKm: [s.positionKm[0] + 0.05, s.positionKm[1], s.positionKm[2]],
          velocityKmS: [s.velocityKmS[0] + 0.001, s.velocityKmS[1], s.velocityKmS[2]],
        };
      },
    };

    const filtered = screenConjunctions([issObj, dockedObj], {
      startEpochMs: t0,
      horizonHours: 1,
      stepSeconds: 30,
      mode: 'target',
      targetId: '25544',
    });
    expect(filtered.alerts).toHaveLength(0);

    const unfiltered = screenConjunctions([issObj, dockedObj], {
      startEpochMs: t0,
      horizonHours: 1,
      stepSeconds: 30,
      mode: 'target',
      targetId: '25544',
      filterDockedPairs: false,
    });
    expect(unfiltered.alerts.length).toBeGreaterThanOrEqual(1);
    expect(unfiltered.alerts[0]!.secondaryId).toBe('DOCKED-MOD');
    expect(unfiltered.alerts[0]!.relativeSpeedKmS).toBeLessThan(0.05);
  });
});
