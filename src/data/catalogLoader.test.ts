import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { json2satrec } from 'satellite.js';
import { describe, expect, it, vi } from 'vitest';
import {
  classifyOrbitRegime,
  getCatalogSnapshotUrl,
  loadCatalogSnapshot,
  parseCatalogSnapshot,
} from './catalogLoader';

const SAMPLE_ISS_OMM = {
  OBJECT_NAME: 'ISS (ZARYA)',
  OBJECT_ID: '1998-067A',
  EPOCH: '2026-12-19T12:00:00.000000',
  MEAN_MOTION: 15.50123456,
  ECCENTRICITY: 0.0005123,
  INCLINATION: 51.6416,
  RA_OF_ASC_NODE: 120.45,
  ARG_OF_PERICENTER: 85.12,
  MEAN_ANOMALY: 274.98,
  EPHEMERIS_TYPE: 0,
  CLASSIFICATION_TYPE: 'U',
  NORAD_CAT_ID: 25544,
  ELEMENT_SET_NO: 999,
  REV_AT_EPOCH: 48000,
  BSTAR: 0.0001234,
  MEAN_MOTION_DOT: 0.000089,
  MEAN_MOTION_DDOT: 0,
  CATALOG_GROUP: 'stations',
};

describe('classifyOrbitRegime', () => {
  it('classifies LEO, MEO, GEO and HEO orbits accurately', () => {
    expect(classifyOrbitRegime(15.5, 0.0005)).toBe('LEO'); // ISS (~415 km)
    expect(classifyOrbitRegime(15.06, 0.0001)).toBe('LEO'); // Starlink (~550 km)
    expect(classifyOrbitRegime(2.0056, 0.01)).toBe('MEO'); // GPS (~20,200 km)
    expect(classifyOrbitRegime(1.704, 0.0003)).toBe('MEO'); // Galileo (~23,222 km)
    expect(classifyOrbitRegime(1.0027, 0.0002)).toBe('GEO'); // Geostationary (~35,786 km)
    expect(classifyOrbitRegime(2.0, 0.72)).toBe('HEO'); // Molniya
    expect(classifyOrbitRegime(2.28, 0.73)).toBe('HEO'); // GTO
  });
});

describe('parseCatalogSnapshot', () => {
  it('deduplicates by NORAD_CAT_ID and filters invalid OMM entries', () => {
    const snapshot = parseCatalogSnapshot({
      fetchedAt: '2026-12-19T12:00:00.000Z',
      source: 'test',
      objects: [
        SAMPLE_ISS_OMM,
        { ...SAMPLE_ISS_OMM, OBJECT_NAME: 'ISS DUPLICATE' },
        { OBJECT_NAME: 'BROKEN', NORAD_CAT_ID: 99999 }, // missing fields
        { ...SAMPLE_ISS_OMM, NORAD_CAT_ID: 40001, MEAN_MOTION: -1 }, // invalid mean motion
        {
          ...SAMPLE_ISS_OMM,
          OBJECT_NAME: 'GPS BIIR-2',
          NORAD_CAT_ID: 24876,
          MEAN_MOTION: 2.0056,
          ECCENTRICITY: 0.005,
          CATALOG_GROUP: 'visual',
        },
      ],
    });

    expect(snapshot.totalCount).toBe(2);
    expect(snapshot.objects.map((o) => o.noradId)).toEqual([25544, 24876]);
    expect(snapshot.objects[0]?.name).toBe('ISS (ZARYA)');
    expect(snapshot.objects[0]?.orbitRegime).toBe('LEO');
    expect(snapshot.objects[1]?.orbitRegime).toBe('MEO');
    expect(snapshot.groupCounts).toEqual({ stations: 1, visual: 1 });
  });

  it('throws on malformed snapshot root', () => {
    expect(() => parseCatalogSnapshot(null)).toThrow(/expected JSON object/i);
    expect(() => parseCatalogSnapshot({ objects: 'nope' })).toThrow(/missing "objects" array/i);
  });
});

describe('loadCatalogSnapshot', () => {
  it('resolves BASE_URL for GitHub Pages and parses response', async () => {
    expect(getCatalogSnapshotUrl('/kesslrops/')).toBe('/kesslrops/data/gp-snapshot.json');
    expect(getCatalogSnapshotUrl('/kesslrops')).toBe('/kesslrops/data/gp-snapshot.json');

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        fetchedAt: '2026-12-19T12:00:00.000Z',
        source: 'mock',
        objects: [SAMPLE_ISS_OMM],
      }),
    });

    const result = await loadCatalogSnapshot(mockFetch as unknown as typeof fetch, '/kesslrops/');
    expect(mockFetch).toHaveBeenCalledWith('/kesslrops/data/gp-snapshot.json', {
      headers: { Accept: 'application/json' },
    });
    expect(result.totalCount).toBe(1);
    expect(result.objects[0]?.noradId).toBe(25544);
  });
});

describe('public/data/gp-snapshot.json integrity', () => {
  it('contains ISS 25544, 1000-1500 unique valid OMM objects compatible with satellite.js', async () => {
    const snapshotPath = path.resolve(process.cwd(), 'public', 'data', 'gp-snapshot.json');
    const rawText = await readFile(snapshotPath, 'utf8');
    const rawJson: unknown = JSON.parse(rawText);
    const parsed = parseCatalogSnapshot(rawJson);

    expect(parsed.totalCount).toBeGreaterThanOrEqual(1000);
    expect(parsed.totalCount).toBeLessThanOrEqual(1500);
    expect(parsed.objects.length).toBe(parsed.totalCount);

    const rawObjectsCount = (rawJson as { objects: unknown[] }).objects.length;
    expect(parsed.totalCount).toBe(rawObjectsCount);

    const iss = parsed.objects.find((obj) => obj.noradId === 25544);
    expect(iss).toBeDefined();
    expect(iss?.orbitRegime).toBe('LEO');

    const satrec = json2satrec(iss!.omm);
    expect(satrec.error).toBe(0);
    expect(satrec.satnum).toBe('25544');
  });
});
