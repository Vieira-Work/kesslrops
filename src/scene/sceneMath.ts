import { computeGmst } from '../astro/coordinates';
import { epochMsToJday, type Vec3 } from '../astro/sgp4';
import type { OrbitRegime } from '../data/catalogLoader';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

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
 * Exact inverse of `geodeticToSceneSurface` (spherical projection for normalized Y-up ECEF scene coords).
 */
export function sceneToGeodeticApprox(pos: Vec3): { latDeg: number; lonDeg: number } {
  const [x, y, z] = pos;
  const r = Math.hypot(x, y, z);
  if (r < 1e-12) {
    return { latDeg: 0, lonDeg: 0 };
  }
  const latDeg = Math.asin(Math.max(-1, Math.min(1, y / r))) * RAD_TO_DEG;
  const lonDeg = Math.atan2(-z, x) * RAD_TO_DEG;
  return { latDeg, lonDeg };
}

/**
 * Maps geodetic (latDeg in [-90, 90], lonDeg in [-180, 180]) to 2D equirectangular UV in [0, 1]^2.
 * u = 0 at -180 deg, u = 0.5 at 0 deg (Greenwich), u = 1 at +180 deg.
 * v = 0 at +90 deg (North Pole), v = 0.5 at 0 deg (Equator), v = 1 at -90 deg (South Pole).
 */
export function geodeticToMap2dUv(latDeg: number, lonDeg: number): [number, number] {
  const u = (lonDeg + 180) / 360;
  const v = (90 - latDeg) / 180;
  return [u, v];
}

export function map2dUvToGeodetic(u: number, v: number): { latDeg: number; lonDeg: number } {
  return {
    latDeg: 90 - v * 180,
    lonDeg: u * 360 - 180,
  };
}

export function sceneToMap2dUv(pos: Vec3): [number, number] {
  const { latDeg, lonDeg } = sceneToGeodeticApprox(pos);
  return geodeticToMap2dUv(latDeg, lonDeg);
}

/**
 * Projects a 3D scene-coordinate track (`[x, y, z, ...]`) onto 2D equirectangular UV segments
 * (`[u, v, ...]`), splitting cleanly across antimeridian (+/-180 deg) crossings and NaN gaps.
 */
export function segmentSceneTrack2D(sceneCoords: Float32Array): Float32Array[] {
  if (sceneCoords.length < 6) {
    return [];
  }

  const segments: number[][] = [];
  let current: number[] = [];
  let prevU = Number.NaN;

  for (let i = 0; i + 2 < sceneCoords.length; i += 3) {
    const x = sceneCoords[i]!;
    const y = sceneCoords[i + 1]!;
    const z = sceneCoords[i + 2]!;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      if (current.length >= 4) {
        segments.push(current);
      }
      current = [];
      prevU = Number.NaN;
      continue;
    }

    const [u, v] = sceneToMap2dUv([x, y, z]);
    if (Number.isFinite(prevU) && Math.abs(u - prevU) > 0.5) {
      if (current.length >= 4) {
        segments.push(current);
      }
      current = [];
    }
    current.push(u, v);
    prevU = u;
  }

  if (current.length >= 4) {
    segments.push(current);
  }

  return segments.map((seg) => Float32Array.from(seg));
}

/**
 * Converts geodetic ground-track points into 2D equirectangular UV segments,
 * splitting cleanly across antimeridian (+/-180 deg) crossings.
 */
export function segmentGeodeticTrack2D(
  points: readonly { latDeg: number; lonDeg: number }[],
): Float32Array[] {
  if (points.length < 2) {
    return [];
  }

  const segments: number[][] = [];
  let current: number[] = [];

  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i]!;
    if (i > 0) {
      const prev = points[i - 1]!;
      if (Math.abs(pt.lonDeg - prev.lonDeg) > 180) {
        if (current.length >= 4) {
          segments.push(current);
        }
        current = [];
      }
    }
    const [u, v] = geodeticToMap2dUv(pt.latDeg, pt.lonDeg);
    current.push(u, v);
  }

  if (current.length >= 4) {
    segments.push(current);
  }

  return segments.map((seg) => Float32Array.from(seg));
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

export function orbitRegimeToCssColor(regime: OrbitRegime, isAlert: boolean = false): string {
  const hex = orbitRegimeToColorHex(regime, isAlert);
  return `#${hex.toString(16).padStart(6, '0')}`;
}
