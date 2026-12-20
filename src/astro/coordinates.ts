import {
  degreesLat,
  degreesLong,
  ecfToEci,
  eciToEcf,
  eciToGeodetic,
  gstime,
} from 'satellite.js';
import { EARTH_RADIUS_KM, type Vec3 } from './sgp4';

export interface GeodeticCoords {
  latDeg: number;
  lonDeg: number;
  altKm: number;
}

export function computeGmst(epochMs: number): number {
  return gstime(new Date(epochMs));
}

export function eciToEcef(positionEciKm: Vec3, epochMs: number): Vec3 {
  const gmst = computeGmst(epochMs);
  const ecf = eciToEcf(
    { x: positionEciKm[0], y: positionEciKm[1], z: positionEciKm[2] },
    gmst,
  );
  return [ecf.x, ecf.y, ecf.z];
}

export function ecefToEci(positionEcefKm: Vec3, epochMs: number): Vec3 {
  const gmst = computeGmst(epochMs);
  const eci = ecfToEci(
    { x: positionEcefKm[0], y: positionEcefKm[1], z: positionEcefKm[2] },
    gmst,
  );
  return [eci.x, eci.y, eci.z];
}

export function eciToGeodeticCoords(positionEciKm: Vec3, epochMs: number): GeodeticCoords {
  const gmst = computeGmst(epochMs);
  const gd = eciToGeodetic(
    { x: positionEciKm[0], y: positionEciKm[1], z: positionEciKm[2] },
    gmst,
  );
  return {
    latDeg: degreesLat(gd.latitude),
    lonDeg: degreesLong(gd.longitude),
    altKm: gd.height,
  };
}

/**
 * Converts a right-handed Z-up Earth coordinate (ECI or ECEF, in km)
 * into right-handed Y-up scene coordinates normalized to Earth equatorial radius = 1.
 * Mapping: (x, y, z) -> (x / R_E, z / R_E, -y / R_E).
 */
export function earthKmToSceneNormalized(
  positionKm: Vec3,
  earthRadiusKm: number = EARTH_RADIUS_KM,
): Vec3 {
  return [
    positionKm[0] / earthRadiusKm,
    positionKm[2] / earthRadiusKm,
    -positionKm[1] / earthRadiusKm,
  ];
}

export function eciToSceneNormalized(
  positionEciKm: Vec3,
  earthRadiusKm: number = EARTH_RADIUS_KM,
): Vec3 {
  return earthKmToSceneNormalized(positionEciKm, earthRadiusKm);
}

export function ecefToSceneNormalized(
  positionEcefKm: Vec3,
  earthRadiusKm: number = EARTH_RADIUS_KM,
): Vec3 {
  return earthKmToSceneNormalized(positionEcefKm, earthRadiusKm);
}
