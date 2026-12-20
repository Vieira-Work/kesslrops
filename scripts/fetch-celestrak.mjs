#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CELESTRAK_BASE_URL = 'https://celestrak.org/NORAD/elements/gp.php';
const ISS_NORAD_ID = 25544;
const MIN_TOTAL_OBJECTS = 1000;
const MAX_TOTAL_OBJECTS = 1500;
const TARGET_TOTAL_OBJECTS = 1250;

const PRIORITY_GROUPS = [
  { name: 'stations', limit: 200 },
  { name: 'visual', limit: 300 },
  { name: 'cosmos-1408-debris', limit: 500 },
];

const FILL_GROUP = 'starlink';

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
];

function toFiniteNumber(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : Number.NaN;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  }
  return Number.NaN;
}

function isValidOmmRecord(record) {
  if (!record || typeof record !== 'object') {
    return false;
  }
  if (typeof record.OBJECT_NAME !== 'string' || record.OBJECT_NAME.trim() === '') {
    return false;
  }
  if (typeof record.OBJECT_ID !== 'string') {
    return false;
  }
  if (typeof record.EPOCH !== 'string' || Number.isNaN(Date.parse(record.EPOCH))) {
    return false;
  }

  for (const field of REQUIRED_NUMERIC_FIELDS) {
    if (!Number.isFinite(toFiniteNumber(record[field]))) {
      return false;
    }
  }

  const noradId = toFiniteNumber(record.NORAD_CAT_ID);
  const meanMotion = toFiniteNumber(record.MEAN_MOTION);
  const eccentricity = toFiniteNumber(record.ECCENTRICITY);
  if (!Number.isInteger(noradId) || noradId <= 0) {
    return false;
  }
  if (meanMotion <= 0 || eccentricity < 0 || eccentricity >= 1) {
    return false;
  }

  if (
    record.EPHEMERIS_TYPE !== undefined &&
    record.EPHEMERIS_TYPE !== 0 &&
    record.EPHEMERIS_TYPE !== '0'
  ) {
    return false;
  }

  return true;
}

function normalizeOmmRecord(record, group) {
  const normalized = {
    OBJECT_NAME: record.OBJECT_NAME.trim(),
    OBJECT_ID: record.OBJECT_ID.trim(),
    EPOCH: record.EPOCH.trim(),
    MEAN_MOTION: toFiniteNumber(record.MEAN_MOTION),
    ECCENTRICITY: toFiniteNumber(record.ECCENTRICITY),
    INCLINATION: toFiniteNumber(record.INCLINATION),
    RA_OF_ASC_NODE: toFiniteNumber(record.RA_OF_ASC_NODE),
    ARG_OF_PERICENTER: toFiniteNumber(record.ARG_OF_PERICENTER),
    MEAN_ANOMALY: toFiniteNumber(record.MEAN_ANOMALY),
    EPHEMERIS_TYPE: 0,
    CLASSIFICATION_TYPE: record.CLASSIFICATION_TYPE === 'C' ? 'C' : 'U',
    NORAD_CAT_ID: Math.trunc(toFiniteNumber(record.NORAD_CAT_ID)),
    ELEMENT_SET_NO: Math.trunc(toFiniteNumber(record.ELEMENT_SET_NO)),
    REV_AT_EPOCH: Number.isFinite(toFiniteNumber(record.REV_AT_EPOCH))
      ? Math.trunc(toFiniteNumber(record.REV_AT_EPOCH))
      : 0,
    BSTAR: toFiniteNumber(record.BSTAR),
    MEAN_MOTION_DOT: toFiniteNumber(record.MEAN_MOTION_DOT),
    MEAN_MOTION_DDOT: toFiniteNumber(record.MEAN_MOTION_DDOT),
    CATALOG_GROUP: group,
  };

  return normalized;
}

function deterministicSample(records, targetCount) {
  if (targetCount <= 0 || records.length === 0) {
    return [];
  }
  const sorted = [...records].sort((a, b) => a.NORAD_CAT_ID - b.NORAD_CAT_ID);
  if (sorted.length <= targetCount) {
    return sorted;
  }
  const sampled = [];
  for (let i = 0; i < targetCount; i += 1) {
    const idx = Math.floor((i * sorted.length) / targetCount);
    sampled.push(sorted[idx]);
  }
  return sampled;
}

async function fetchGroup(group) {
  const url = `${CELESTRAK_BASE_URL}?GROUP=${encodeURIComponent(group)}&FORMAT=json`;
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'KesslrOps/0.1 (+https://github.com/kesslrops)',
    },
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw new Error(`CelesTrak request failed for group "${group}": HTTP ${response.status}`);
  }

  const payload = await response.json();
  if (!Array.isArray(payload)) {
    throw new Error(`Unexpected CelesTrak payload for group "${group}": expected array`);
  }

  return payload;
}

async function main() {
  const seenNoradIds = new Set();
  const objects = [];
  const groupCounts = {};

  for (const { name, limit } of PRIORITY_GROUPS) {
    const rawRecords = await fetchGroup(name);
    const validForGroup = [];
    for (const raw of rawRecords) {
      if (!isValidOmmRecord(raw)) {
        continue;
      }
      const normalized = normalizeOmmRecord(raw, name);
      if (seenNoradIds.has(normalized.NORAD_CAT_ID)) {
        continue;
      }
      seenNoradIds.add(normalized.NORAD_CAT_ID);
      validForGroup.push(normalized);
    }

    const selected =
      validForGroup.length > limit
        ? deterministicSample(
            validForGroup.filter((r) => r.NORAD_CAT_ID !== ISS_NORAD_ID),
            limit - (validForGroup.some((r) => r.NORAD_CAT_ID === ISS_NORAD_ID) ? 1 : 0),
          )
        : validForGroup;

    if (
      validForGroup.length > limit &&
      validForGroup.some((r) => r.NORAD_CAT_ID === ISS_NORAD_ID)
    ) {
      const iss = validForGroup.find((r) => r.NORAD_CAT_ID === ISS_NORAD_ID);
      selected.unshift(iss);
    }

    objects.push(...selected);
    groupCounts[name] = selected.length;
  }

  const remainingSlots = Math.max(0, TARGET_TOTAL_OBJECTS - objects.length);
  const starlinkRaw = await fetchGroup(FILL_GROUP);
  const starlinkPool = [];
  for (const raw of starlinkRaw) {
    if (!isValidOmmRecord(raw)) {
      continue;
    }
    const normalized = normalizeOmmRecord(raw, FILL_GROUP);
    if (seenNoradIds.has(normalized.NORAD_CAT_ID)) {
      continue;
    }
    seenNoradIds.add(normalized.NORAD_CAT_ID);
    starlinkPool.push(normalized);
  }

  const starlinkSample = deterministicSample(starlinkPool, remainingSlots);
  objects.push(...starlinkSample);
  groupCounts[FILL_GROUP] = starlinkSample.length;

  const hasIss = objects.some((obj) => obj.NORAD_CAT_ID === ISS_NORAD_ID);
  if (!hasIss) {
    throw new Error(`Required reference object ISS (NORAD ${ISS_NORAD_ID}) missing from snapshot`);
  }

  if (objects.length < MIN_TOTAL_OBJECTS || objects.length > MAX_TOTAL_OBJECTS) {
    throw new Error(
      `Snapshot size ${objects.length} outside expected range [${MIN_TOTAL_OBJECTS}, ${MAX_TOTAL_OBJECTS}]`,
    );
  }

  const snapshot = {
    fetchedAt: new Date().toISOString(),
    source: `${CELESTRAK_BASE_URL}?GROUP=<group>&FORMAT=json`,
    totalCount: objects.length,
    groupCounts,
    objects,
  };

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const outPath = path.resolve(scriptDir, '..', 'public', 'data', 'gp-snapshot.json');
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');

  console.log(
    `Wrote ${snapshot.totalCount} objects to ${outPath} (${JSON.stringify(snapshot.groupCounts)})`,
  );
}

main().catch((error) => {
  console.error('[fetch-celestrak] Failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
