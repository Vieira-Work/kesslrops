import { describe, expect, it } from 'vitest';
import {
  computeSunDirectionScene,
  geodeticToMap2dUv,
  geodeticToSceneSurface,
  map2dUvToGeodetic,
  orbitRegimeToColorHex,
  sceneToGeodeticApprox,
  sceneToMap2dUv,
  segmentGeodeticTrack2D,
  segmentGroundTrack,
  segmentSceneTrack2D,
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

  it('roundtrips geodetic <-> scene <-> map2d (u, v) accurately across hemispheres', () => {
    const samples = [
      { latDeg: 0, lonDeg: 0 }, // Greenwich
      { latDeg: -23.55, lonDeg: -46.63 }, // Sao Paulo (South America)
      { latDeg: 48.85, lonDeg: 2.35 }, // Paris (Europe)
      { latDeg: 35.68, lonDeg: 139.69 }, // Tokyo (East Asia)
      { latDeg: -33.86, lonDeg: 151.21 }, // Sydney (Australia)
      { latDeg: 51.6, lonDeg: -175.0 }, // High-inclination near antimeridian
    ];

    for (const s of samples) {
      const scenePos = geodeticToSceneSurface(s.latDeg, s.lonDeg, 1.07);
      const backGeo = sceneToGeodeticApprox(scenePos);
      expect(backGeo.latDeg).toBeCloseTo(s.latDeg, 6);
      expect(backGeo.lonDeg).toBeCloseTo(s.lonDeg, 6);

      const [u, v] = sceneToMap2dUv(scenePos);
      const [uDirect, vDirect] = geodeticToMap2dUv(s.latDeg, s.lonDeg);
      expect(u).toBeCloseTo(uDirect, 6);
      expect(v).toBeCloseTo(vDirect, 6);

      const geoFromUv = map2dUvToGeodetic(u, v);
      expect(geoFromUv.latDeg).toBeCloseTo(s.latDeg, 6);
      expect(geoFromUv.lonDeg).toBeCloseTo(s.lonDeg, 6);
    }

    // Verify South America is left of Greenwich (u < 0.5, v > 0.5) and Europe is right/north
    const [uSp, vSp] = geodeticToMap2dUv(-23.55, -46.63);
    expect(uSp).toBeLessThan(0.5);
    expect(vSp).toBeGreaterThan(0.5);
    const [uParis, vParis] = geodeticToMap2dUv(48.85, 2.35);
    expect(uParis).toBeGreaterThan(0.5);
    expect(vParis).toBeLessThan(0.5);
  });

  it('splits 2D scene and geodetic tracks cleanly at the +/-180 deg antimeridian', () => {
    const geoPoints = [
      { latDeg: 15, lonDeg: 170 },
      { latDeg: 18, lonDeg: 177 },
      { latDeg: 21, lonDeg: -177 }, // crosses +180 -> -180
      { latDeg: 24, lonDeg: -170 },
      { latDeg: 27, lonDeg: -162 },
    ];

    const geoSegs = segmentGeodeticTrack2D(geoPoints);
    expect(geoSegs).toHaveLength(2);
    expect(geoSegs[0]!.length).toBe(2 * 2);
    expect(geoSegs[1]!.length).toBe(3 * 2);

    const sceneCoords = new Float32Array(geoPoints.length * 3);
    geoPoints.forEach((pt, idx) => {
      const [x, y, z] = geodeticToSceneSurface(pt.latDeg, pt.lonDeg, 1.07);
      sceneCoords[idx * 3] = x;
      sceneCoords[idx * 3 + 1] = y;
      sceneCoords[idx * 3 + 2] = z;
    });

    const sceneSegs = segmentSceneTrack2D(sceneCoords);
    expect(sceneSegs).toHaveLength(2);
    expect(sceneSegs[0]!.length).toBe(2 * 2);
    expect(sceneSegs[1]!.length).toBe(3 * 2);
    // Ensure no segment jumps more than 0.5 in u
    for (const seg of sceneSegs) {
      for (let i = 2; i < seg.length; i += 2) {
        expect(Math.abs(seg[i]! - seg[i - 2]!)).toBeLessThan(0.5);
      }
    }
  });
});
