import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeRtnBasis, vecAdd, vecNorm, vecScale } from '../astro/rtn';
import {
  createSatRecFromOmm,
  EARTH_RADIUS_KM,
  propagateSgp4,
  type EciState,
} from '../astro/sgp4';
import { parseCatalogSnapshot } from '../data/catalogLoader';
import { OrbitEngine } from './orbitEngine';

async function loadRealSnapshot() {
  const snapshotPath = path.resolve(process.cwd(), 'public', 'data', 'gp-snapshot.json');
  const raw: unknown = JSON.parse(await readFile(snapshotPath, 'utf8'));
  return parseCatalogSnapshot(raw);
}

describe('OrbitEngine (Worker core)', () => {
  it('propagates 1250 real catalog objects into a Transferable Float32Array with coherent ISS position', async () => {
    const snapshot = await loadRealSnapshot();
    const engine = new OrbitEngine();
    const ommList = snapshot.objects.map((o) => o.omm);

    const init = engine.handleRequest({
      type: 'INIT_CATALOG',
      requestId: 1,
      objects: ommList,
    });
    expect(init.response.type).toBe('CATALOG_READY');
    if (init.response.type !== 'CATALOG_READY') {
      return;
    }
    expect(init.response.totalCount).toBe(snapshot.totalCount);

    const epochMs = Date.parse(snapshot.fetchedAt);
    const prop = engine.handleRequest({
      type: 'PROPAGATE_SNAPSHOT',
      requestId: 2,
      epochMs,
    });

    expect(prop.response.type).toBe('POSITIONS_BUFFER');
    if (prop.response.type !== 'POSITIONS_BUFFER') {
      return;
    }
    expect(prop.response.count).toBe(snapshot.totalCount);
    expect(prop.response.positions).toBeInstanceOf(Float32Array);
    expect(prop.response.positions.length).toBe(snapshot.totalCount * 3);
    expect(prop.transferables).toContain(prop.response.positions.buffer);

    const issIndex = snapshot.objects.findIndex((o) => o.noradId === 25544);
    expect(issIndex).toBeGreaterThanOrEqual(0);
    const x = prop.response.positions[issIndex * 3]!;
    const y = prop.response.positions[issIndex * 3 + 1]!;
    const z = prop.response.positions[issIndex * 3 + 2]!;
    expect(Number.isFinite(x)).toBe(true);
    expect(Number.isFinite(y)).toBe(true);
    expect(Number.isFinite(z)).toBe(true);

    const radiusNormalized = Math.hypot(x, y, z);
    const altitudeKm = (radiusNormalized - 1) * EARTH_RADIUS_KM;
    expect(altitudeKm).toBeGreaterThan(380);
    expect(altitudeKm).toBeLessThan(460);
  });

  it('runs 24h all-on-all STCA over 1250 real objects in under 2000 ms', async () => {
    const snapshot = await loadRealSnapshot();
    const engine = new OrbitEngine();
    engine.handleRequest({
      type: 'INIT_CATALOG',
      requestId: 1,
      objects: snapshot.objects.map((o) => o.omm),
    });

    const epochMs = Date.parse(snapshot.fetchedAt);
    const stca = engine.handleRequest({
      type: 'RUN_STCA',
      requestId: 2,
      epochMs,
      horizonHours: 24,
      mode: 'all-on-all',
      thresholdsKm: { red: 5, amber: 25 },
    });

    expect(stca.response.type).toBe('STCA_RESULT');
    if (stca.response.type !== 'STCA_RESULT') {
      return;
    }
    expect(stca.response.computeMs).toBeLessThan(2000);
    expect(stca.response.candidatePairsAfterApogeePerigee).toBeGreaterThan(0);
  });

  it('simulates CAM against synthetic conflict debris (red -> green) and returns Transferable trajectoryScene', async () => {
    const snapshot = await loadRealSnapshot();
    const issEntry = snapshot.objects.find((o) => o.noradId === 25544)!;
    const issSatRec = createSatRecFromOmm(issEntry.omm);

    const t0 = Date.parse(snapshot.fetchedAt);
    const tcaMs = t0 + 45 * 60 * 1000;
    const issAtTca = propagateSgp4(issSatRec, tcaMs)!;
    const { radial, transverse, normal } = computeRtnBasis(issAtTca);
    const speedKmS = vecNorm(issAtTca.velocityKmS);

    const debrisAtTca: EciState = {
      positionKm: vecAdd(issAtTca.positionKm, vecScale(radial, 0.8)),
      velocityKmS: vecAdd(
        vecScale(transverse, speedKmS * Math.cos(Math.PI / 3)),
        vecScale(normal, speedKmS * Math.sin(Math.PI / 3)),
      ),
    };

    const engine = new OrbitEngine();
    engine.handleRequest({
      type: 'INIT_CATALOG',
      requestId: 1,
      objects: [issEntry.omm],
      syntheticObjects: [
        {
          id: 'DEBRIS-SIM-01',
          name: 'DEBRIS-SIM-01',
          referenceEpochMs: tcaMs,
          stateAtReference: debrisAtTca,
          cacheSpanHours: 2,
        },
      ],
    });

    // Verify red alert before maneuver
    const preStca = engine.handleRequest({
      type: 'RUN_STCA',
      requestId: 2,
      epochMs: t0,
      horizonHours: 1.5,
      mode: 'target',
      targetId: '25544',
      thresholdsKm: { red: 5, amber: 25 },
    });
    expect(preStca.response.type).toBe('STCA_RESULT');
    if (preStca.response.type !== 'STCA_RESULT') {
      return;
    }
    const redAlert = preStca.response.alerts.find((a) => a.secondaryId === 'DEBRIS-SIM-01');
    expect(redAlert?.severity).toBe('red');
    expect(redAlert?.missDistanceKm).toBeLessThan(1.0);

    // Apply prograde CAM (+3.5 m/s) at T0 -> clears to green (> 25 km)
    const cam = engine.handleRequest({
      type: 'SIMULATE_CAM',
      requestId: 3,
      targetId: '25544',
      secondaryId: 'DEBRIS-SIM-01',
      burnEpochMs: t0,
      dvRtnMps: [0, 3.5, 0],
      horizonHours: 1.5,
      stepSeconds: 15,
      thresholdsKm: { red: 5, amber: 25 },
    });

    expect(cam.response.type).toBe('CAM_RESULT');
    if (cam.response.type !== 'CAM_RESULT') {
      return;
    }
    expect(cam.response.newSeverity).toBe('green');
    expect(cam.response.newMissDistanceKm).toBeGreaterThan(25);
    expect(cam.response.trajectoryScene).toBeInstanceOf(Float32Array);
    expect(cam.response.trajectoryScene.length).toBe(cam.response.sampleCount * 3);
    expect(cam.transferables).toContain(cam.response.trajectoryScene.buffer);
  });

  it('computes 3D orbit path and geodetic ground track for ISS', async () => {
    const snapshot = await loadRealSnapshot();
    const issEntry = snapshot.objects.find((o) => o.noradId === 25544)!;
    const engine = new OrbitEngine();
    engine.handleRequest({
      type: 'INIT_CATALOG',
      requestId: 1,
      objects: [issEntry.omm],
    });

    const epochMs = Date.parse(snapshot.fetchedAt);
    const orbit = engine.handleRequest({
      type: 'GET_ORBIT_PATH',
      requestId: 2,
      objectId: '25544',
      epochMs,
      durationMinutes: 93,
      stepSeconds: 60,
    });

    expect(orbit.response.type).toBe('ORBIT_PATH_RESULT');
    if (orbit.response.type !== 'ORBIT_PATH_RESULT') {
      return;
    }
    expect(orbit.response.orbitScene).toBeInstanceOf(Float32Array);
    expect(orbit.response.orbitScene.length).toBe(94 * 3);
    expect(orbit.transferables).toContain(orbit.response.orbitScene.buffer);
    expect(orbit.response.groundTrack.length).toBe(94);
    for (const pt of orbit.response.groundTrack) {
      expect(Math.abs(pt.latDeg)).toBeLessThanOrEqual(52.5);
      expect(pt.altKm).toBeGreaterThan(380);
      expect(pt.altKm).toBeLessThan(460);
    }
  });

  it('simulates breakup on ISS, propagates debris pre/post impact via Transferable buffer, and clears cleanly', async () => {
    const snapshot = await loadRealSnapshot();
    const issEntry = snapshot.objects.find((o) => o.noradId === 25544)!;
    const engine = new OrbitEngine();
    engine.handleRequest({
      type: 'INIT_CATALOG',
      requestId: 1,
      objects: [issEntry.omm],
    });

    const impactEpochMs = Date.parse(snapshot.fetchedAt) + 45 * 60 * 1000;
    const breakup = engine.handleRequest({
      type: 'SIMULATE_BREAKUP',
      requestId: 2,
      targetId: '25544',
      impactEpochMs,
      fragmentCount: 250,
      seed: 42,
    });

    expect(breakup.response.type).toBe('BREAKUP_RESULT');
    if (breakup.response.type !== 'BREAKUP_RESULT') {
      return;
    }
    expect(breakup.response.activeCount).toBeGreaterThan(200);
    expect(breakup.response.activeCount + breakup.response.decayedCount).toBe(250);
    expect(breakup.response.impactEpochMs).toBe(impactEpochMs);
    expect(breakup.response.impactScenePosition.every((v) => Number.isFinite(v))).toBe(true);

    // Pre-impact snapshot: debrisPositions exists (Transferable) but all coords are NaN
    const preSnap = engine.handleRequest({
      type: 'PROPAGATE_SNAPSHOT',
      requestId: 3,
      epochMs: impactEpochMs - 60_000,
    });
    expect(preSnap.response.type).toBe('POSITIONS_BUFFER');
    if (preSnap.response.type !== 'POSITIONS_BUFFER') {
      return;
    }
    expect(preSnap.response.debrisCount).toBe(250);
    expect(preSnap.response.debrisPositions).toBeInstanceOf(Float32Array);
    expect(preSnap.transferables).toContain(preSnap.response.debrisPositions!.buffer);
    for (let i = 0; i < preSnap.response.debrisPositions!.length; i += 1) {
      expect(Number.isNaN(preSnap.response.debrisPositions![i])).toBe(true);
    }

    // Post-impact snapshot: fresh buffer with finite active debris positions
    const postSnap = engine.handleRequest({
      type: 'PROPAGATE_SNAPSHOT',
      requestId: 4,
      epochMs: impactEpochMs + 30 * 60 * 1000,
    });
    expect(postSnap.response.type).toBe('POSITIONS_BUFFER');
    if (postSnap.response.type !== 'POSITIONS_BUFFER') {
      return;
    }
    expect(postSnap.response.debrisCount).toBe(250);
    expect(postSnap.response.debrisPositions).toBeInstanceOf(Float32Array);
    expect(postSnap.response.debrisPositions!.buffer).not.toBe(
      preSnap.response.debrisPositions!.buffer,
    );
    expect(postSnap.transferables).toContain(postSnap.response.debrisPositions!.buffer);
    expect(postSnap.response.computeMs).toBeLessThan(15);

    let finiteFragments = 0;
    const debrisBuf = postSnap.response.debrisPositions!;
    for (let i = 0; i < 250; i += 1) {
      if (
        Number.isFinite(debrisBuf[i * 3]) &&
        Number.isFinite(debrisBuf[i * 3 + 1]) &&
        Number.isFinite(debrisBuf[i * 3 + 2])
      ) {
        finiteFragments += 1;
      }
    }
    expect(finiteFragments).toBe(breakup.response.activeCount);

    // Clear breakup -> subsequent snapshots return debrisCount === 0
    const cleared = engine.handleRequest({
      type: 'CLEAR_BREAKUP',
      requestId: 5,
    });
    expect(cleared.response.type).toBe('BREAKUP_CLEARED');

    const afterClear = engine.handleRequest({
      type: 'PROPAGATE_SNAPSHOT',
      requestId: 6,
      epochMs: impactEpochMs + 35 * 60 * 1000,
    });
    expect(afterClear.response.type).toBe('POSITIONS_BUFFER');
    if (afterClear.response.type !== 'POSITIONS_BUFFER') {
      return;
    }
    expect(afterClear.response.debrisCount).toBe(0);
    expect(afterClear.response.debrisPositions).toBeUndefined();
  });

  it('simulates deorbit burn for ISS returning Transferable trajectoryScene, groundTrack, and Point Nemo distance', async () => {
    const snapshot = await loadRealSnapshot();
    const issEntry = snapshot.objects.find((o) => o.noradId === 25544)!;
    const engine = new OrbitEngine();
    engine.handleRequest({
      type: 'INIT_CATALOG',
      requestId: 1,
      objects: [issEntry.omm],
    });

    const burnEpochMs = Date.parse(snapshot.fetchedAt);
    const deorbit = engine.handleRequest({
      type: 'SIMULATE_DEORBIT',
      requestId: 2,
      targetId: '25544',
      burnEpochMs,
    });

    expect(deorbit.response.type).toBe('DEORBIT_RESULT');
    if (deorbit.response.type !== 'DEORBIT_RESULT') {
      return;
    }
    expect(deorbit.response.reentered).toBe(true);
    expect(deorbit.response.dvRetrogradeMps).toBeGreaterThan(80);
    expect(deorbit.response.dvRetrogradeMps).toBeLessThan(150);
    expect(deorbit.response.timeToReentrySec).toBeGreaterThan(600);
    expect(deorbit.response.timeToReentrySec).toBeLessThan(5400);
    expect(deorbit.response.reentryAltKm).toBeLessThanOrEqual(100.5);
    expect(deorbit.response.trajectoryScene).toBeInstanceOf(Float32Array);
    expect(deorbit.response.trajectoryScene.length).toBeGreaterThan(30);
    expect(deorbit.transferables).toContain(deorbit.response.trajectoryScene.buffer);
    expect(deorbit.response.groundTrack.length).toBe(deorbit.response.trajectoryScene.length / 3);
    expect(deorbit.response.reentryScenePosition).not.toBeNull();
    expect(deorbit.response.reentryScenePosition!.every((v) => Number.isFinite(v))).toBe(true);
    expect(deorbit.response.distanceToPointNemoKm).toBeGreaterThanOrEqual(0);
    expect(deorbit.response.distanceToPointNemoKm).toBeLessThan(20_500);
  });
});
