import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCatalogSnapshot } from '../data/catalogLoader';
import {
  ecefToEci,
  eciToEcef,
  eciToGeodeticCoords,
  eciToSceneNormalized,
} from './coordinates';
import { createSatRecFromOmm, EARTH_RADIUS_KM, propagateSgp4 } from './sgp4';

describe('coordinates', () => {
  it('converts ISS ECI position to coherent geodetic coordinates and round-trips ECI <-> ECEF', async () => {
    const snapshotPath = path.resolve(process.cwd(), 'public', 'data', 'gp-snapshot.json');
    const snapshot = parseCatalogSnapshot(JSON.parse(await readFile(snapshotPath, 'utf8')));
    const iss = snapshot.objects.find((obj) => obj.noradId === 25544)!;
    const satrec = createSatRecFromOmm(iss.omm);
    const epochMs = Date.parse(snapshot.fetchedAt);

    const state = propagateSgp4(satrec, epochMs)!;
    const geo = eciToGeodeticCoords(state.positionKm, epochMs);

    // ISS inclination is ~51.64 deg
    expect(Math.abs(geo.latDeg)).toBeLessThanOrEqual(52.5);
    expect(geo.lonDeg).toBeGreaterThanOrEqual(-180);
    expect(geo.lonDeg).toBeLessThanOrEqual(180);
    expect(geo.altKm).toBeGreaterThan(380);
    expect(geo.altKm).toBeLessThan(460);

    // ECI -> ECEF -> ECI round-trip consistency
    const ecef = eciToEcef(state.positionKm, epochMs);
    const roundTrip = ecefToEci(ecef, epochMs);
    const errKm = Math.hypot(
      roundTrip[0] - state.positionKm[0],
      roundTrip[1] - state.positionKm[1],
      roundTrip[2] - state.positionKm[2],
    );
    expect(errKm).toBeLessThan(1e-9);

    // Magnitude preservation for ECEF rotation and scene normalization
    const rEci = Math.hypot(...state.positionKm);
    const rEcef = Math.hypot(...ecef);
    expect(Math.abs(rEci - rEcef)).toBeLessThan(1e-9);

    const scenePos = eciToSceneNormalized(state.positionKm);
    const rScene = Math.hypot(...scenePos);
    expect(Math.abs(rScene - rEci / EARTH_RADIUS_KM)).toBeLessThan(1e-12);
  });
});
