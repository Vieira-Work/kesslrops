import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCatalogSnapshot } from '../data/catalogLoader';
import {
  computeRadialBoundsFromOmm,
  computeRadialBoundsFromSatRec,
  computeRadialBoundsFromState,
  createSatRecFromOmm,
  EARTH_RADIUS_KM,
  propagateSgp4,
} from './sgp4';

async function loadIssFromSnapshot() {
  const snapshotPath = path.resolve(process.cwd(), 'public', 'data', 'gp-snapshot.json');
  const raw: unknown = JSON.parse(await readFile(snapshotPath, 'utf8'));
  const snapshot = parseCatalogSnapshot(raw);
  const iss = snapshot.objects.find((obj) => obj.noradId === 25544);
  if (!iss) {
    throw new Error('ISS (25544) not found in snapshot');
  }
  return { snapshot, iss };
}

describe('sgp4', () => {
  it('propagates ISS (25544) from snapshot with realistic LEO altitude and speed', async () => {
    const { snapshot, iss } = await loadIssFromSnapshot();
    const satrec = createSatRecFromOmm(iss.omm);
    const epochMs = Date.parse(snapshot.fetchedAt);

    const state = propagateSgp4(satrec, epochMs);
    expect(state).not.toBeNull();

    const radiusKm = Math.hypot(...state!.positionKm);
    const altitudeKm = radiusKm - EARTH_RADIUS_KM;
    const speedKmS = Math.hypot(...state!.velocityKmS);

    expect(altitudeKm).toBeGreaterThan(380);
    expect(altitudeKm).toBeLessThan(450);
    expect(speedKmS).toBeGreaterThan(7.5);
    expect(speedKmS).toBeLessThan(7.8);

    const boundsOmm = computeRadialBoundsFromOmm(iss.omm);
    const boundsSatRec = computeRadialBoundsFromSatRec(satrec);
    const boundsState = computeRadialBoundsFromState(state!);

    expect(Math.abs(boundsOmm.semiMajorAxisKm - boundsSatRec.semiMajorAxisKm)).toBeLessThan(5);
    expect(Math.abs(boundsOmm.perigeeRadiusKm - boundsState.perigeeRadiusKm)).toBeLessThan(30);
    expect(boundsOmm.perigeeRadiusKm).toBeLessThanOrEqual(boundsOmm.apogeeRadiusKm);
  });

  it('returns null on invalid epoch', async () => {
    const { iss } = await loadIssFromSnapshot();
    const satrec = createSatRecFromOmm(iss.omm);
    expect(propagateSgp4(satrec, Number.NaN)).toBeNull();
  });
});
