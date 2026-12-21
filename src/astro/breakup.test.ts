import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCatalogSnapshot } from '../data/catalogLoader';
import {
  generateBreakupCloud,
  propagateBreakupCloud,
  propagateBreakupCloudEci,
} from './breakup';
import { createSatRecFromOmm, propagateSgp4 } from './sgp4';

async function getIssStateFromSnapshot() {
  const snapshotPath = path.resolve(process.cwd(), 'public', 'data', 'gp-snapshot.json');
  const snapshot = parseCatalogSnapshot(JSON.parse(await readFile(snapshotPath, 'utf8')));
  const iss = snapshot.objects.find((o) => o.noradId === 25544)!;
  const satrec = createSatRecFromOmm(iss.omm);
  const t0 = Date.parse(snapshot.fetchedAt);
  const state = propagateSgp4(satrec, t0)!;
  return { state, t0 };
}

function computeCloudRmsSpreadKm(eciBuf: Float64Array): { activeCount: number; rmsKm: number } {
  const count = Math.floor(eciBuf.length / 3);
  let cx = 0;
  let cy = 0;
  let cz = 0;
  let active = 0;

  for (let i = 0; i < count; i += 1) {
    const x = eciBuf[i * 3]!;
    const y = eciBuf[i * 3 + 1]!;
    const z = eciBuf[i * 3 + 2]!;
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
      cx += x;
      cy += y;
      cz += z;
      active += 1;
    }
  }
  if (active === 0) {
    return { activeCount: 0, rmsKm: 0 };
  }
  cx /= active;
  cy /= active;
  cz /= active;

  let sumSq = 0;
  for (let i = 0; i < count; i += 1) {
    const x = eciBuf[i * 3]!;
    const y = eciBuf[i * 3 + 1]!;
    const z = eciBuf[i * 3 + 2]!;
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
      const dx = x - cx;
      const dy = y - cy;
      const dz = z - cz;
      sumSq += dx * dx + dy * dy + dz * dz;
    }
  }
  return { activeCount: active, rmsKm: Math.sqrt(sumSq / active) };
}

describe('breakup (Kessler debris cloud model)', () => {
  it('is strictly deterministic for a given seed and varies with different seeds', async () => {
    const { state, t0 } = await getIssStateFromSnapshot();
    const cloudA = generateBreakupCloud(state, t0, { fragmentCount: 250, seed: 4242 });
    const cloudB = generateBreakupCloud(state, t0, { fragmentCount: 250, seed: 4242 });
    const cloudC = generateBreakupCloud(state, t0, { fragmentCount: 250, seed: 9999 });

    expect(cloudA.fragments).toHaveLength(250);
    expect(cloudA.fragments[0]).toEqual(cloudB.fragments[0]);
    expect(cloudA.fragments[123]).toEqual(cloudB.fragments[123]);
    expect(cloudA.fragments[0]!.ejDeltaVMps).not.toBe(cloudC.fragments[0]!.ejDeltaVMps);

    const posA = propagateBreakupCloud(cloudA, t0 + 30 * 60 * 1000);
    const posB = propagateBreakupCloud(cloudB, t0 + 30 * 60 * 1000);
    expect(posA).toEqual(posB);
  });

  it('returns NaN before impact and expands realistically over 6 hours from ISS orbit', async () => {
    const { state, t0 } = await getIssStateFromSnapshot();
    const cloud = generateBreakupCloud(state, t0, {
      fragmentCount: 250,
      seed: 1337,
      relativeSpeedKmS: 7.8,
    });

    // Before impact -> all NaN
    const preImpact = propagateBreakupCloud(cloud, t0 - 10_000);
    for (let i = 0; i < preImpact.length; i += 1) {
      expect(Number.isNaN(preImpact[i]!)).toBe(true);
    }

    // At impact -> active fragments coincide tightly at impact point
    const atImpact = computeCloudRmsSpreadKm(propagateBreakupCloudEci(cloud, t0));
    expect(atImpact.activeCount).toBeGreaterThan(150);
    expect(atImpact.rmsKm).toBeLessThan(1e-3);

    // Over the first orbits and 6h, debris cloud disperses significantly along the orbital ring
    const t10m = computeCloudRmsSpreadKm(propagateBreakupCloudEci(cloud, t0 + 10 * 60 * 1000));
    const t30m = computeCloudRmsSpreadKm(propagateBreakupCloudEci(cloud, t0 + 30 * 60 * 1000));
    const t6h = computeCloudRmsSpreadKm(propagateBreakupCloudEci(cloud, t0 + 6 * 3600 * 1000));

    expect(t10m.rmsKm).toBeGreaterThan(10);
    expect(t30m.rmsKm).toBeGreaterThan(t10m.rmsKm);
    expect(t6h.rmsKm).toBeGreaterThan(t30m.rmsKm);
    expect(t6h.rmsKm).toBeGreaterThan(1000);
  });

  it('propagates 300 fragments into scene coordinates in under 5 ms', async () => {
    const { state, t0 } = await getIssStateFromSnapshot();
    const cloud = generateBreakupCloud(state, t0, { fragmentCount: 300, seed: 777 });

    // Warm-up JIT
    propagateBreakupCloud(cloud, t0 + 60_000);

    const tStart = performance.now();
    const out = propagateBreakupCloud(cloud, t0 + 90 * 60 * 1000);
    const elapsedMs = performance.now() - tStart;

    expect(out).toBeInstanceOf(Float32Array);
    expect(out.length).toBe(300 * 3);
    expect(elapsedMs).toBeLessThan(5);
  });
});
