import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCatalogSnapshot } from '../data/catalogLoader';
import {
  computeDeorbitDeltaV,
  haversineDistanceKm,
  POINT_NEMO,
  simulateDeorbitBurn,
} from './deorbit';
import { createSatRecFromOmm, propagateSgp4, type EciState } from './sgp4';

describe('deorbit (vis-viva retrograde burn + RK4+J2 descent + Point Nemo)', () => {
  it('computes accurate great-circle surface distances via Haversine', () => {
    expect(
      haversineDistanceKm(POINT_NEMO.latDeg, POINT_NEMO.lonDeg, POINT_NEMO.latDeg, POINT_NEMO.lonDeg),
    ).toBeCloseTo(0, 10);

    // 1 degree along the equator ~ 111.195 km
    const oneDegEq = haversineDistanceKm(0, 0, 0, 1);
    expect(oneDegEq).toBeGreaterThan(111.0);
    expect(oneDegEq).toBeLessThan(111.4);

    // Antipodal points ~ pi * R_earth ~ 20,015 km
    const antipode = haversineDistanceKm(0, 0, 0, 180);
    expect(antipode).toBeGreaterThan(20_000);
    expect(antipode).toBeLessThan(20_030);
  });

  it('computes a realistic ISS deorbit burn (~95-120 m/s) reaching <= 100 km in under 1 orbit', async () => {
    const snapshotPath = path.resolve(process.cwd(), 'public', 'data', 'gp-snapshot.json');
    const snapshot = parseCatalogSnapshot(JSON.parse(await readFile(snapshotPath, 'utf8')));
    const iss = snapshot.objects.find((o) => o.noradId === 25544)!;
    const satrec = createSatRecFromOmm(iss.omm);
    const t0 = Date.parse(snapshot.fetchedAt);
    const issState = propagateSgp4(satrec, t0)!;

    const result = simulateDeorbitBurn(issState, t0, {
      targetPerigeeAltKm: 80,
      reentryAltKm: 100,
      stepSeconds: 10,
    });

    expect(result.reentered).toBe(true);
    expect(result.warning).toBeUndefined();
    expect(result.dvRetrogradeMps).toBeGreaterThan(90);
    expect(result.dvRetrogradeMps).toBeLessThan(130);

    // Reentry interface occurs in roughly half an orbit (~25 to 60 minutes)
    expect(result.timeToReentrySec).toBeGreaterThan(20 * 60);
    expect(result.timeToReentrySec).toBeLessThan(65 * 60);
    expect(result.reentryEpochMs).toBeCloseTo(t0 + result.timeToReentrySec * 1000, 1);

    expect(result.reentryAltKm).toBeLessThanOrEqual(100.1);
    expect(result.reentryAltKm).toBeGreaterThan(99.5);
    expect(Math.abs(result.reentryLatDeg)).toBeLessThanOrEqual(53);
    expect(Math.abs(result.reentryLonDeg)).toBeLessThanOrEqual(180);

    expect(result.distanceToPointNemoKm).toBeGreaterThanOrEqual(0);
    expect(result.distanceToPointNemoKm).toBeLessThanOrEqual(20_030);
    expect(result.trajectorySamples.length).toBeGreaterThan(100);
  });

  it('flags a high-delta-v warning for GEO orbits without throwing', () => {
    const geoState: EciState = {
      positionKm: [42164, 0, 0],
      velocityKmS: [0, 3.0746, 0],
    };

    const plan = computeDeorbitDeltaV(geoState, 80);
    expect(plan.dvRetrogradeMps).toBeGreaterThan(1400);
    expect(plan.warning).toBeDefined();
  });
});
