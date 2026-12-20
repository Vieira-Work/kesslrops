import { describe, expect, it } from 'vitest';
import {
  computeSunDirectionScene,
  geodeticToSceneSurface,
  orbitRegimeToColorHex,
  segmentGroundTrack,
} from './sceneMath';

describe('sceneMath', () => {
  it('computes a unit Sun direction vector in scene coordinates and reflects Earth rotation', () => {
    const tNoon = Date.UTC(2026, 2, 20, 12, 0, 0); // March equinox ~12:00 UTC (Sun over Greenwich)
    const sunNoon = computeSunDirectionScene(tNoon);
    expect(Math.hypot(...sunNoon)).toBeCloseTo(1, 6);
    // At 12:00 UTC on equinox, subsolar point is near (lat 0, lon 0) -> scene (+1, 0, 0)
    expect(sunNoon[0]).toBeGreaterThan(0.95);
    expect(Math.abs(sunNoon[1])).toBeLessThan(0.05);

    // 12 hours later, Sun is on the opposite side of Earth (-X)
    const sunMidnight = computeSunDirectionScene(tNoon + 12 * 3600 * 1000);
    expect(sunMidnight[0]).toBeLessThan(-0.95);
  });

  it('maps geodetic coordinates onto normalized Y-up sphere consistently', () => {
    const greenwich = geodeticToSceneSurface(0, 0, 1);
    expect(greenwich[0]).toBeCloseTo(1, 10);
    expect(greenwich[1]).toBeCloseTo(0, 10);
    expect(greenwich[2]).toBeCloseTo(0, 10);

    const northPole = geodeticToSceneSurface(90, 0, 1);
    expect(northPole[0]).toBeCloseTo(0, 10);
    expect(northPole[1]).toBeCloseTo(1, 10);
    expect(northPole[2]).toBeCloseTo(0, 10);

    const east90 = geodeticToSceneSurface(0, 90, 1);
    expect(east90[0]).toBeCloseTo(0, 10);
    expect(east90[1]).toBeCloseTo(0, 10);
    expect(east90[2]).toBeCloseTo(-1, 10);
  });

  it('splits ground track cleanly across antimeridian (+/-180 deg) crossings', () => {
    const points = [
      { latDeg: 20, lonDeg: 170 },
      { latDeg: 22, lonDeg: 178 },
      { latDeg: 24, lonDeg: -176 }, // crosses +180 -> -180
      { latDeg: 26, lonDeg: -168 },
      { latDeg: 28, lonDeg: -160 },
    ];

    const segments = segmentGroundTrack(points, 1.004);
    expect(segments).toHaveLength(2);
    expect(segments[0]!.length).toBe(2 * 3);
    expect(segments[1]!.length).toBe(3 * 3);
  });

  it('assigns distinct tactical colors by orbit regime and alert status', () => {
    expect(orbitRegimeToColorHex('LEO')).not.toBe(orbitRegimeToColorHex('GEO'));
    expect(orbitRegimeToColorHex('MEO')).not.toBe(orbitRegimeToColorHex('LEO'));
    expect(orbitRegimeToColorHex('LEO', true)).toBe(0xef4444);
  });
});
