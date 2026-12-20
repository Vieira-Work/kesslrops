import { computeGmst } from '../astro/coordinates';
import { epochMsToJday, type Vec3 } from '../astro/sgp4';
import type { OrbitRegime } from '../data/catalogLoader';

const DEG_TO_RAD = Math.PI / 180;

/**
 * Computes the unit Sun direction vector in right-handed Y-up ECEF scene coordinates
 * for the given UTC epoch (used for the dynamic day/night terminator shader).
 */
export function computeSunDirectionScene(epochMs: number): Vec3 {
  const jd = epochMsToJday(epochMs);
  const n = jd - 2451545.0;

  // Mean longitude and mean anomaly of the Sun (degrees)
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * DEG_TO_RAD;

  // Ecliptic longitude and obliquity (radians)
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG_TO_RAD;
  const obliquity = (23.439 - 0.0000004 * n) * DEG_TO_RAD;

  // Unit vector in ECI
  const eciX = Math.cos(lambda);
  const eciY = Math.cos(obliquity) * Math.sin(lambda);
  const eciZ = Math.sin(obliquity) * Math.sin(lambda);

  // Rotate ECI -> ECEF around Z by GMST
  const gmst = computeGmst(epochMs);
  const cosG = Math.cos(gmst);
  const sinG = Math.sin(gmst);
  const ecfX = eciX * cosG + eciY * sinG;
  const ecfY = -eciX * sinG + eciY * cosG;
  const ecfZ = eciZ;

  // Map right-handed Z-up ECEF -> right-handed Y-up scene: (x, z, -y)
  const len = Math.hypot(ecfX, ecfZ, -ecfY) || 1;
  return [ecfX / len, ecfZ / len, -ecfY / len];
}

/**
 * Maps geodetic (latDeg, lonDeg) onto the normalized Y-up scene sphere.
 */
export function geodeticToSceneSurface(
  latDeg: number,
  lonDeg: number,
  radius: number = 1.004,
): Vec3 {
  const lat = latDeg * DEG_TO_RAD;
  const lon = lonDeg * DEG_TO_RAD;
  const cosLat = Math.cos(lat);
  return [
    radius * cosLat * Math.cos(lon),
    radius * Math.sin(lat),
    -radius * cosLat * Math.sin(lon),
  ];
}

/**
 * Converts geodetic ground-track samples into 3D scene line segments,
 * splitting cleanly across antimeridian (+/-180 deg longitude) crossings.
 */
export function segmentGroundTrack(
  points: readonly { latDeg: number; lonDeg: number }[],
  radius: number = 1.004,
): Float32Array[] {
  if (points.length < 2) {
    return [];
  }

  const segments: Vec3[][] = [];
  let current: Vec3[] = [];

  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i]!;
    if (i > 0) {
      const prev = points[i - 1]!;
      if (Math.abs(pt.lonDeg - prev.lonDeg) > 180) {
        if (current.length >= 2) {
          segments.push(current);
        }
        current = [];
      }
    }
    current.push(geodeticToSceneSurface(pt.latDeg, pt.lonDeg, radius));
  }

  if (current.length >= 2) {
    segments.push(current);
  }

  return segments.map((seg) => {
    const arr = new Float32Array(seg.length * 3);
    for (let i = 0; i < seg.length; i += 1) {
      const v = seg[i]!;
      arr[i * 3] = v[0];
      arr[i * 3 + 1] = v[1];
      arr[i * 3 + 2] = v[2];
    }
    return arr;
  });
}

export function orbitRegimeToColorHex(regime: OrbitRegime, isAlert: boolean = false): number {
  if (isAlert) {
    return 0xef4444;
  }
  switch (regime) {
    case 'LEO':
      return 0x38bdf8;
    case 'MEO':
      return 0xa78bfa;
    case 'GEO':
      return 0xf59e0b;
    case 'HEO':
      return 0xf472b6;
  }
}
