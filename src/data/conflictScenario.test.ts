import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { OrbitEngine } from '../workers/orbitEngine';
import { parseCatalogSnapshot } from './catalogLoader';
import {
  CONFLICT_DEBRIS_ID,
  CONFLICT_LEAD_MINUTES,
  CONFLICT_PRIMARY_ID,
  CONFLICT_PRIMARY_NORAD_ID,
  createConflictScenario,
} from './conflictScenario';

describe('conflictScenario', () => {
  it('deterministically generates a critical (< 1 km, TCA ~45m) red conjunction across different dates', async () => {
    const snapshotPath = path.resolve(process.cwd(), 'public', 'data', 'gp-snapshot.json');
    const snapshot = parseCatalogSnapshot(JSON.parse(await readFile(snapshotPath, 'utf8')));
    const iss = snapshot.objects.find((o) => o.noradId === CONFLICT_PRIMARY_NORAD_ID)!;
    const baseSnapshotMs = Date.parse(snapshot.fetchedAt);

    const testDates = [
      baseSnapshotMs,
      baseSnapshotMs + 6 * 3600 * 1000,
      baseSnapshotMs + 3 * 24 * 3600 * 1000,
    ];

    const engine = new OrbitEngine();
    engine.handleRequest({
      type: 'INIT_CATALOG',
      requestId: 1,
      objects: [iss.omm],
    });

    for (let i = 0; i < testDates.length; i += 1) {
      const t0 = testDates[i]!;
      const scenario = createConflictScenario(iss.omm, t0);

      engine.handleRequest({
        type: 'SET_SYNTHETIC_OBJECTS',
        requestId: 10 + i * 2,
        syntheticObjects: [scenario.syntheticObject],
      });

      const stca = engine.handleRequest({
        type: 'RUN_STCA',
        requestId: 11 + i * 2,
        epochMs: t0,
        horizonHours: 2,
        mode: 'target',
        targetId: CONFLICT_PRIMARY_ID,
        thresholdsKm: { red: 5, amber: 25 },
      });

      expect(stca.response.type).toBe('STCA_RESULT');
      if (stca.response.type !== 'STCA_RESULT') {
        return;
      }

      const alert = stca.response.alerts.find((a) => a.secondaryId === CONFLICT_DEBRIS_ID);
      expect(alert).toBeDefined();
      expect(alert!.severity).toBe('red');
      expect(alert!.missDistanceKm).toBeLessThan(1.0);
      expect(alert!.missDistanceKm).toBeGreaterThan(0.5);

      const expectedTca = t0 + CONFLICT_LEAD_MINUTES * 60 * 1000;
      expect(Math.abs(alert!.tcaMs - expectedTca)).toBeLessThan(5_000);
    }
  });
});
