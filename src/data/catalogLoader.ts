import type { OMMJsonObject } from 'satellite.js';

export type OrbitRegime = 'LEO' | 'MEO' | 'GEO' | 'HEO';

export type CatalogGroup = 'stations' | 'visual' | 'cosmos-1408-debris' | 'starlink' | (string & {});

export interface OmmRecord extends OMMJsonObject {
  OBJECT_NAME: string;
  OBJECT_ID: string;
  EPOCH: string;
  MEAN_MOTION: number;
  ECCENTRICITY: number;
  INCLINATION: number;
  RA_OF_ASC_NODE: number;
  ARG_OF_PERICENTER: number;
  MEAN_ANOMALY: number;
  EPHEMERIS_TYPE?: 0 | '0';
  CLASSIFICATION_TYPE?: 'U' | 'C';
  NORAD_CAT_ID: number;
  ELEMENT_SET_NO: number;
  REV_AT_EPOCH?: number;
  BSTAR: number;
  MEAN_MOTION_DOT: number;
  MEAN_MOTION_DDOT: number;
  CATALOG_GROUP?: CatalogGroup;
}

export interface CatalogObject {
  noradId: number;
  name: string;
  objectId: string;
  epoch: string;
  group: CatalogGroup;
  orbitRegime: OrbitRegime;
  meanMotionRevPerDay: number;
  eccentricity: number;
  inclinationDeg: number;
  periodMinutes: number;
  semiMajorAxisKm: number;
  apogeeKm: number;
  perigeeKm: number;
  omm: OmmRecord;
}

export interface CatalogSnapshot {
  fetchedAt: string;
  source: string;
  totalCount: number;
  groupCounts: Record<string, number>;
  objects: CatalogObject[];
}

const EARTH_MU_KM3_S2 = 398600.4418;
const EARTH_RADIUS_KM = 6378.137;
const SECONDS_PER_DAY = 86400;
const MINUTES_PER_DAY = 1440;
const LEO_ALTITUDE_LIMIT_KM = 2000;
const GEO_MIN_MEAN_MOTION = 0.9;
const GEO_MAX_MEAN_MOTION = 1.1;
const HEO_ECCENTRICITY_THRESHOLD = 0.25;

const REQUIRED_NUMERIC_FIELDS = [
  'NORAD_CAT_ID',
  'MEAN_MOTION',
  'ECCENTRICITY',
  'INCLINATION',
  'RA_OF_ASC_NODE',
  'ARG_OF_PERICENTER',
  'MEAN_ANOMALY',
  'ELEMENT_SET_NO',
  'BSTAR',
  'MEAN_MOTION_DOT',
  'MEAN_MOTION_DDOT',
] as const;

function toFiniteNumber(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : Number.NaN;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  }
  return Number.NaN;
}

export function computeSemiMajorAxisKm(meanMotionRevPerDay: number): number {
  const meanMotionRadPerSec = (meanMotionRevPerDay * 2 * Math.PI) / SECONDS_PER_DAY;
  return Math.cbrt(EARTH_MU_KM3_S2 / (meanMotionRadPerSec * meanMotionRadPerSec));
}

export function classifyOrbitRegime(meanMotionRevPerDay: number, eccentricity: number): OrbitRegime {
  if (eccentricity >= HEO_ECCENTRICITY_THRESHOLD) {
    return 'HEO';
  }
  if (meanMotionRevPerDay >= GEO_MIN_MEAN_MOTION && meanMotionRevPerDay <= GEO_MAX_MEAN_MOTION) {
    return 'GEO';
  }
  const semiMajorAxisKm = computeSemiMajorAxisKm(meanMotionRevPerDay);
  const meanAltitudeKm = semiMajorAxisKm - EARTH_RADIUS_KM;
  if (meanAltitudeKm < LEO_ALTITUDE_LIMIT_KM) {
    return 'LEO';
  }
  if (meanMotionRevPerDay < GEO_MIN_MEAN_MOTION) {
    return 'HEO';
  }
  return 'MEO';
}

export function isValidRawOmmRecord(raw: unknown): raw is Record<string, unknown> {
  if (!raw || typeof raw !== 'object') {
    return false;
  }
  const rec = raw as Record<string, unknown>;
  if (typeof rec.OBJECT_NAME !== 'string' || rec.OBJECT_NAME.trim() === '') {
    return false;
  }
  if (typeof rec.OBJECT_ID !== 'string') {
    return false;
  }
  if (typeof rec.EPOCH !== 'string' || Number.isNaN(Date.parse(rec.EPOCH))) {
    return false;
  }

  for (const field of REQUIRED_NUMERIC_FIELDS) {
    if (!Number.isFinite(toFiniteNumber(rec[field]))) {
      return false;
    }
  }

  const noradId = toFiniteNumber(rec.NORAD_CAT_ID);
  const meanMotion = toFiniteNumber(rec.MEAN_MOTION);
  const eccentricity = toFiniteNumber(rec.ECCENTRICITY);
  if (!Number.isInteger(noradId) || noradId <= 0) {
    return false;
  }
  if (meanMotion <= 0 || eccentricity < 0 || eccentricity >= 1) {
    return false;
  }

  if (
    rec.EPHEMERIS_TYPE !== undefined &&
    rec.EPHEMERIS_TYPE !== 0 &&
    rec.EPHEMERIS_TYPE !== '0'
  ) {
    return false;
  }

  return true;
}

export function normalizeOmmRecord(raw: Record<string, unknown>): OmmRecord {
  const revAtEpoch = toFiniteNumber(raw.REV_AT_EPOCH);
  const group =
    typeof raw.CATALOG_GROUP === 'string' && raw.CATALOG_GROUP.trim() !== ''
      ? raw.CATALOG_GROUP.trim()
      : 'unknown';

  return {
    OBJECT_NAME: String(raw.OBJECT_NAME).trim(),
    OBJECT_ID: String(raw.OBJECT_ID).trim(),
    EPOCH: String(raw.EPOCH).trim(),
    MEAN_MOTION: toFiniteNumber(raw.MEAN_MOTION),
    ECCENTRICITY: toFiniteNumber(raw.ECCENTRICITY),
    INCLINATION: toFiniteNumber(raw.INCLINATION),
    RA_OF_ASC_NODE: toFiniteNumber(raw.RA_OF_ASC_NODE),
    ARG_OF_PERICENTER: toFiniteNumber(raw.ARG_OF_PERICENTER),
    MEAN_ANOMALY: toFiniteNumber(raw.MEAN_ANOMALY),
    EPHEMERIS_TYPE: 0,
    CLASSIFICATION_TYPE: raw.CLASSIFICATION_TYPE === 'C' ? 'C' : 'U',
    NORAD_CAT_ID: Math.trunc(toFiniteNumber(raw.NORAD_CAT_ID)),
    ELEMENT_SET_NO: Math.trunc(toFiniteNumber(raw.ELEMENT_SET_NO)),
    REV_AT_EPOCH: Number.isFinite(revAtEpoch) ? Math.trunc(revAtEpoch) : 0,
    BSTAR: toFiniteNumber(raw.BSTAR),
    MEAN_MOTION_DOT: toFiniteNumber(raw.MEAN_MOTION_DOT),
    MEAN_MOTION_DDOT: toFiniteNumber(raw.MEAN_MOTION_DDOT),
    CATALOG_GROUP: group,
  };
}

export function parseCatalogSnapshot(raw: unknown): CatalogSnapshot {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid catalog snapshot: expected JSON object');
  }
  const doc = raw as Record<string, unknown>;
  if (!Array.isArray(doc.objects)) {
    throw new Error('Invalid catalog snapshot: missing "objects" array');
  }

  const fetchedAt =
    typeof doc.fetchedAt === 'string' && !Number.isNaN(Date.parse(doc.fetchedAt))
      ? doc.fetchedAt
      : new Date(0).toISOString();
  const source = typeof doc.source === 'string' ? doc.source : 'local-snapshot';

  const seenNoradIds = new Set<number>();
  const objects: CatalogObject[] = [];
  const groupCounts: Record<string, number> = {};

  for (const item of doc.objects) {
    if (!isValidRawOmmRecord(item)) {
      continue;
    }
    const omm = normalizeOmmRecord(item);
    if (seenNoradIds.has(omm.NORAD_CAT_ID)) {
      continue;
    }
    seenNoradIds.add(omm.NORAD_CAT_ID);

    const semiMajorAxisKm = computeSemiMajorAxisKm(omm.MEAN_MOTION);
    const apogeeKm = semiMajorAxisKm * (1 + omm.ECCENTRICITY) - EARTH_RADIUS_KM;
    const perigeeKm = semiMajorAxisKm * (1 - omm.ECCENTRICITY) - EARTH_RADIUS_KM;
    const periodMinutes = MINUTES_PER_DAY / omm.MEAN_MOTION;
    const orbitRegime = classifyOrbitRegime(omm.MEAN_MOTION, omm.ECCENTRICITY);
    const group = omm.CATALOG_GROUP ?? 'unknown';

    groupCounts[group] = (groupCounts[group] ?? 0) + 1;

    objects.push({
      noradId: omm.NORAD_CAT_ID,
      name: omm.OBJECT_NAME,
      objectId: omm.OBJECT_ID,
      epoch: omm.EPOCH,
      group,
      orbitRegime,
      meanMotionRevPerDay: omm.MEAN_MOTION,
      eccentricity: omm.ECCENTRICITY,
      inclinationDeg: omm.INCLINATION,
      periodMinutes,
      semiMajorAxisKm,
      apogeeKm,
      perigeeKm,
      omm,
    });
  }

  return {
    fetchedAt,
    source,
    totalCount: objects.length,
    groupCounts,
    objects,
  };
}

export function getCatalogSnapshotUrl(baseUrl: string = import.meta.env.BASE_URL ?? '/'): string {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return `${normalizedBase}data/gp-snapshot.json`;
}

export async function loadCatalogSnapshot(
  fetchImpl: typeof fetch = fetch,
  baseUrl?: string,
): Promise<CatalogSnapshot> {
  const url = getCatalogSnapshotUrl(baseUrl);
  const response = await fetchImpl(url, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Failed to load catalog snapshot from ${url}: HTTP ${response.status}`);
  }
  const payload: unknown = await response.json();
  return parseCatalogSnapshot(payload);
}
