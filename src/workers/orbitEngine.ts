import type { SatRec } from 'satellite.js';
import {
  generateBreakupCloud,
  propagateBreakupCloud,
  type BreakupCloud,
} from '../astro/breakup';
import {
  evaluateTrajectoryConjunction,
  screenConjunctions,
  type ConjunctionObject,
} from '../astro/conjunction';
import {
  computeGmst,
  eciToGeodeticCoords,
} from '../astro/coordinates';
import { simulateDeorbitBurn } from '../astro/deorbit';
import {
  propagateRk4J2,
  propagateRk4J2ToEpoch,
  sampleTrajectoryAtEpoch,
  type TrajectorySample,
} from '../astro/rk4J2';
import { applyDeltaVRtn } from '../astro/rtn';
import {
  computeRadialBoundsFromOmm,
  computeRadialBoundsFromState,
  createSatRecFromOmm,
  EARTH_RADIUS_KM,
  epochMsToJday,
  propagateSgp4,
  propagateSgp4AtJday,
  propagateSgp4AtJdayInto,
  type EciState,
  type RadialBoundsKm,
} from '../astro/sgp4';
import type { OmmRecord } from '../data/catalogLoader';
import type {
  EngineDispatchResult,
  GroundTrackPoint,
  SyntheticObjectInput,
  WorkerRequest,
} from './protocol';

interface CatalogEntry {
  id: string;
  name: string;
  satrec: SatRec;
  radialBoundsKm: RadialBoundsKm;
  periodMinutes: number;
}

interface SyntheticEntry {
  id: string;
  name: string;
  referenceEpochMs: number;
  stateAtReference: EciState;
  radialBoundsKm: RadialBoundsKm;
  periodMinutes: number;
  samples: TrajectorySample[];
  startEpochMs: number;
  endEpochMs: number;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function writeEciAsSceneEcef(
  out: Float32Array,
  offset: number,
  px: number,
  py: number,
  pz: number,
  cosGmst: number,
  sinGmst: number,
): void {
  // ECI -> ECEF rotation around Z by GMST
  const ecfX = px * cosGmst + py * sinGmst;
  const ecfY = -px * sinGmst + py * cosGmst;
  const ecfZ = pz;
  // Right-handed Z-up ECEF -> right-handed Y-up scene normalized to Earth radius = 1
  out[offset] = ecfX / EARTH_RADIUS_KM;
  out[offset + 1] = ecfZ / EARTH_RADIUS_KM;
  out[offset + 2] = -ecfY / EARTH_RADIUS_KM;
}

function buildSyntheticEntry(input: SyntheticObjectInput): SyntheticEntry {
  const spanHours = input.cacheSpanHours ?? 24;
  const spanSeconds = spanHours * 3600;
  const stepSeconds = 30;
  const startEpochMs = input.referenceEpochMs - spanSeconds * 1000;
  const endEpochMs = input.referenceEpochMs + spanSeconds * 1000;

  const stateAtStart = propagateRk4J2ToEpoch(
    input.stateAtReference,
    input.referenceEpochMs,
    startEpochMs,
    stepSeconds,
  );
  const samples = propagateRk4J2(stateAtStart, startEpochMs, {
    durationSeconds: spanSeconds * 2,
    stepSeconds,
  });

  const bounds = computeRadialBoundsFromState(input.stateAtReference);
  const periodMinutes =
    (2 * Math.PI * Math.sqrt((bounds.semiMajorAxisKm ** 3) / 398600.4418)) / 60;

  return {
    id: input.id,
    name: input.name,
    referenceEpochMs: input.referenceEpochMs,
    stateAtReference: input.stateAtReference,
    radialBoundsKm: bounds,
    periodMinutes: Number.isFinite(periodMinutes) && periodMinutes > 0 ? periodMinutes : 95,
    samples,
    startEpochMs,
    endEpochMs,
  };
}

function propagateSynthetic(entry: SyntheticEntry, epochMs: number): EciState | null {
  if (epochMs >= entry.startEpochMs && epochMs <= entry.endEpochMs) {
    return sampleTrajectoryAtEpoch(entry.samples, epochMs);
  }
  return propagateRk4J2ToEpoch(entry.stateAtReference, entry.referenceEpochMs, epochMs, 30);
}

function eciToSceneTuple(
  px: number,
  py: number,
  pz: number,
  cosGmst: number,
  sinGmst: number,
): [number, number, number] {
  const ecfX = px * cosGmst + py * sinGmst;
  const ecfY = -px * sinGmst + py * cosGmst;
  return [
    ecfX / EARTH_RADIUS_KM,
    pz / EARTH_RADIUS_KM,
    -ecfY / EARTH_RADIUS_KM,
  ];
}

export class OrbitEngine {
  private catalog: CatalogEntry[] = [];
  private synthetics: SyntheticEntry[] = [];
  private catalogById = new Map<string, CatalogEntry>();
  private syntheticById = new Map<string, SyntheticEntry>();
  private breakupCloud: BreakupCloud | null = null;

  public handleRequest(request: WorkerRequest): EngineDispatchResult {
    try {
      switch (request.type) {
        case 'INIT_CATALOG':
          return this.initCatalog(request.requestId, request.objects, request.syntheticObjects);
        case 'SET_SYNTHETIC_OBJECTS':
          return this.setSyntheticObjects(request.requestId, request.syntheticObjects);
        case 'PROPAGATE_SNAPSHOT':
          return this.propagateSnapshot(request.requestId, request.epochMs);
        case 'RUN_STCA':
          return this.runStca(request);
        case 'SIMULATE_CAM':
          return this.simulateCam(request);
        case 'GET_ORBIT_PATH':
          return this.getOrbitPath(request);
        case 'SIMULATE_BREAKUP':
          return this.simulateBreakup(request);
        case 'CLEAR_BREAKUP':
          return this.clearBreakup(request.requestId);
        case 'SIMULATE_DEORBIT':
          return this.simulateDeorbit(request);
      }
    } catch (error) {
      return {
        response: {
          type: 'WORKER_ERROR',
          requestId: request.requestId,
          message: error instanceof Error ? error.message : String(error),
        },
        transferables: [],
      };
    }
  }

  private initCatalog(
    requestId: number,
    objects: OmmRecord[],
    syntheticObjects?: SyntheticObjectInput[],
  ): EngineDispatchResult {
    const tStart = nowMs();
    this.catalog = [];
    this.catalogById.clear();
    this.breakupCloud = null;

    for (const omm of objects) {
      const id = String(omm.NORAD_CAT_ID);
      if (this.catalogById.has(id)) {
        continue;
      }
      const satrec = createSatRecFromOmm(omm);
      if (satrec.error !== 0) {
        continue;
      }
      const radialBoundsKm = computeRadialBoundsFromOmm(omm);
      const meanMotion = Number(omm.MEAN_MOTION);
      const periodMinutes = meanMotion > 0 ? 1440 / meanMotion : 95;
      const entry: CatalogEntry = {
        id,
        name: omm.OBJECT_NAME,
        satrec,
        radialBoundsKm,
        periodMinutes,
      };
      this.catalog.push(entry);
      this.catalogById.set(id, entry);
    }

    if (syntheticObjects) {
      this.applySynthetics(syntheticObjects);
    }

    return {
      response: {
        type: 'CATALOG_READY',
        requestId,
        catalogCount: this.catalog.length,
        syntheticCount: this.synthetics.length,
        totalCount: this.catalog.length + this.synthetics.length,
        computeMs: nowMs() - tStart,
      },
      transferables: [],
    };
  }

  private applySynthetics(syntheticObjects: SyntheticObjectInput[]): void {
    this.synthetics = [];
    this.syntheticById.clear();
    for (const input of syntheticObjects) {
      const entry = buildSyntheticEntry(input);
      this.synthetics.push(entry);
      this.syntheticById.set(entry.id, entry);
    }
  }

  private setSyntheticObjects(
    requestId: number,
    syntheticObjects: SyntheticObjectInput[],
  ): EngineDispatchResult {
    const tStart = nowMs();
    this.applySynthetics(syntheticObjects);
    return {
      response: {
        type: 'CATALOG_READY',
        requestId,
        catalogCount: this.catalog.length,
        syntheticCount: this.synthetics.length,
        totalCount: this.catalog.length + this.synthetics.length,
        computeMs: nowMs() - tStart,
      },
      transferables: [],
    };
  }

  private propagateSnapshot(requestId: number, epochMs: number): EngineDispatchResult {
    const tStart = nowMs();
    const totalCount = this.catalog.length + this.synthetics.length;
    const positions = new Float32Array(totalCount * 3);
    positions.fill(Number.NaN);

    const jd = epochMsToJday(epochMs);
    const gmst = computeGmst(epochMs);
    const cosGmst = Math.cos(gmst);
    const sinGmst = Math.sin(gmst);

    let cursor = 0;
    for (let i = 0; i < this.catalog.length; i += 1) {
      const state = propagateSgp4AtJday(this.catalog[i]!.satrec, jd);
      if (state) {
        writeEciAsSceneEcef(
          positions,
          cursor,
          state.positionKm[0],
          state.positionKm[1],
          state.positionKm[2],
          cosGmst,
          sinGmst,
        );
      }
      cursor += 3;
    }

    for (let i = 0; i < this.synthetics.length; i += 1) {
      const state = propagateSynthetic(this.synthetics[i]!, epochMs);
      if (state) {
        writeEciAsSceneEcef(
          positions,
          cursor,
          state.positionKm[0],
          state.positionKm[1],
          state.positionKm[2],
          cosGmst,
          sinGmst,
        );
      }
      cursor += 3;
    }

    const transferables: Transferable[] = [positions.buffer];
    let debrisPositions: Float32Array | undefined;
    let debrisCount = 0;

    if (this.breakupCloud !== null) {
      debrisPositions = propagateBreakupCloud(this.breakupCloud, epochMs);
      debrisCount = this.breakupCloud.fragmentCount;
      transferables.push(debrisPositions.buffer);
    }

    return {
      response: {
        type: 'POSITIONS_BUFFER',
        requestId,
        epochMs,
        positions,
        count: totalCount,
        debrisPositions,
        debrisCount,
        computeMs: nowMs() - tStart,
      },
      transferables,
    };
  }

  private propagateObjectById(objectId: string, epochMs: number): EciState | null {
    const cat = this.catalogById.get(objectId);
    if (cat) {
      return propagateSgp4(cat.satrec, epochMs);
    }
    const syn = this.syntheticById.get(objectId);
    if (syn) {
      return propagateSynthetic(syn, epochMs);
    }
    return null;
  }

  private runStca(request: Extract<WorkerRequest, { type: 'RUN_STCA' }>): EngineDispatchResult {
    const tStart = nowMs();

    // Cache epochMs -> jday conversion across all objects within each time step
    let cachedEpochMs = Number.NaN;
    let cachedJd = Number.NaN;
    const getJd = (epochMs: number): number => {
      if (epochMs !== cachedEpochMs) {
        cachedEpochMs = epochMs;
        cachedJd = epochMsToJday(epochMs);
      }
      return cachedJd;
    };

    const allObjects: ConjunctionObject[] = [];
    for (let i = 0; i < this.catalog.length; i += 1) {
      const entry = this.catalog[i]!;
      allObjects.push({
        id: entry.id,
        name: entry.name,
        radialBoundsKm: entry.radialBoundsKm,
        propagateAt: (tMs) => propagateSgp4AtJday(entry.satrec, getJd(tMs)),
        propagateAtInto: (tMs, posX, posY, posZ, velX, velY, velZ, index) =>
          propagateSgp4AtJdayInto(entry.satrec, getJd(tMs), posX, posY, posZ, velX, velY, velZ, index),
      });
    }
    for (let i = 0; i < this.synthetics.length; i += 1) {
      const entry = this.synthetics[i]!;
      allObjects.push({
        id: entry.id,
        name: entry.name,
        radialBoundsKm: entry.radialBoundsKm,
        propagateAt: (tMs) => propagateSynthetic(entry, tMs),
      });
    }

    const defaultStepSeconds = request.mode === 'all-on-all' ? 180 : 30;
    const result = screenConjunctions(allObjects, {
      startEpochMs: request.epochMs,
      horizonHours: request.horizonHours ?? 24,
      stepSeconds: request.stepSeconds ?? defaultStepSeconds,
      mode: request.mode,
      targetId: request.targetId,
      thresholdsKm: request.thresholdsKm,
      maxAlerts: request.maxAlerts,
    });

    return {
      response: {
        type: 'STCA_RESULT',
        requestId: request.requestId,
        alerts: result.alerts,
        candidatePairsAfterApogeePerigee: result.candidatePairsAfterApogeePerigee,
        spatialHashChecks: result.spatialHashChecks,
        goldenSectionRefinements: result.goldenSectionRefinements,
        computeMs: nowMs() - tStart,
      },
      transferables: [],
    };
  }

  private simulateCam(
    request: Extract<WorkerRequest, { type: 'SIMULATE_CAM' }>,
  ): EngineDispatchResult {
    const tStart = nowMs();
    const initialState = this.propagateObjectById(request.targetId, request.burnEpochMs);
    if (!initialState) {
      throw new Error(`Target object "${request.targetId}" unavailable at burn epoch`);
    }

    const secondaryCat = this.catalogById.get(request.secondaryId);
    const secondarySyn = this.syntheticById.get(request.secondaryId);
    if (!secondaryCat && !secondarySyn) {
      throw new Error(`Secondary object "${request.secondaryId}" not found in engine`);
    }

    const secondaryPropagator = (tMs: number): EciState | null => {
      if (secondaryCat) {
        return propagateSgp4(secondaryCat.satrec, tMs);
      }
      return propagateSynthetic(secondarySyn!, tMs);
    };

    const burnedState = applyDeltaVRtn(initialState, request.dvRtnMps);
    const horizonHours = request.horizonHours ?? 24;
    const stepSeconds = request.stepSeconds ?? 30;
    const samples = propagateRk4J2(burnedState, request.burnEpochMs, {
      durationSeconds: horizonHours * 3600,
      stepSeconds,
    });

    const evaluation = evaluateTrajectoryConjunction(
      samples,
      secondaryPropagator,
      request.thresholdsKm,
    );
    if (!evaluation) {
      throw new Error('Could not evaluate post-CAM conjunction against secondary object');
    }

    const trajectoryScene = new Float32Array(samples.length * 3);
    for (let i = 0; i < samples.length; i += 1) {
      const s = samples[i]!;
      const gmst = computeGmst(s.epochMs);
      writeEciAsSceneEcef(
        trajectoryScene,
        i * 3,
        s.state.positionKm[0],
        s.state.positionKm[1],
        s.state.positionKm[2],
        Math.cos(gmst),
        Math.sin(gmst),
      );
    }

    return {
      response: {
        type: 'CAM_RESULT',
        requestId: request.requestId,
        targetId: request.targetId,
        secondaryId: request.secondaryId,
        trajectoryScene,
        sampleCount: samples.length,
        newMissDistanceKm: evaluation.missDistanceKm,
        newTcaMs: evaluation.tcaMs,
        newRelativeSpeedKmS: evaluation.relativeSpeedKmS,
        newSeverity: evaluation.severity,
        computeMs: nowMs() - tStart,
      },
      transferables: [trajectoryScene.buffer],
    };
  }

  private getOrbitPath(
    request: Extract<WorkerRequest, { type: 'GET_ORBIT_PATH' }>,
  ): EngineDispatchResult {
    const tStart = nowMs();
    const cat = this.catalogById.get(request.objectId);
    const syn = this.syntheticById.get(request.objectId);
    if (!cat && !syn) {
      throw new Error(`Object "${request.objectId}" not found in engine`);
    }

    const defaultDurationMin = Math.min(Math.max(cat?.periodMinutes ?? syn!.periodMinutes, 60), 1440);
    const durationMinutes = request.durationMinutes ?? defaultDurationMin;
    const stepSeconds = request.stepSeconds ?? 30;
    const totalSteps = Math.max(2, Math.ceil((durationMinutes * 60) / stepSeconds));

    const orbitScene = new Float32Array((totalSteps + 1) * 3);
    orbitScene.fill(Number.NaN);
    const groundTrack: GroundTrackPoint[] = [];

    for (let i = 0; i <= totalSteps; i += 1) {
      const tMs = request.epochMs + i * stepSeconds * 1000;
      const state = cat ? propagateSgp4(cat.satrec, tMs) : propagateSynthetic(syn!, tMs);
      if (!state) {
        continue;
      }
      const gmst = computeGmst(tMs);
      writeEciAsSceneEcef(
        orbitScene,
        i * 3,
        state.positionKm[0],
        state.positionKm[1],
        state.positionKm[2],
        Math.cos(gmst),
        Math.sin(gmst),
      );

      const geo = eciToGeodeticCoords(state.positionKm, tMs);
      groundTrack.push({
        epochMs: tMs,
        latDeg: geo.latDeg,
        lonDeg: geo.lonDeg,
        altKm: geo.altKm,
      });
    }

    return {
      response: {
        type: 'ORBIT_PATH_RESULT',
        requestId: request.requestId,
        objectId: request.objectId,
        orbitScene,
        groundTrack,
        computeMs: nowMs() - tStart,
      },
      transferables: [orbitScene.buffer],
    };
  }

  private simulateBreakup(
    request: Extract<WorkerRequest, { type: 'SIMULATE_BREAKUP' }>,
  ): EngineDispatchResult {
    const tStart = nowMs();
    const impactState = this.propagateObjectById(request.targetId, request.impactEpochMs);
    if (!impactState) {
      throw new Error(`Target object "${request.targetId}" unavailable at impact epoch`);
    }

    const cloud = generateBreakupCloud(impactState, request.impactEpochMs, {
      fragmentCount: request.fragmentCount,
      seed: request.seed,
      relativeSpeedKmS: request.relativeSpeedKmS,
    });
    this.breakupCloud = cloud;

    const gmst = computeGmst(request.impactEpochMs);
    const impactScenePosition = eciToSceneTuple(
      impactState.positionKm[0],
      impactState.positionKm[1],
      impactState.positionKm[2],
      Math.cos(gmst),
      Math.sin(gmst),
    );

    const decayedCount = cloud.decayedImmediateCount;
    const activeCount = cloud.fragmentCount - decayedCount;

    return {
      response: {
        type: 'BREAKUP_RESULT',
        requestId: request.requestId,
        activeCount,
        decayedCount,
        impactEpochMs: cloud.impactEpochMs,
        impactScenePosition,
        computeMs: nowMs() - tStart,
      },
      transferables: [],
    };
  }

  private clearBreakup(requestId: number): EngineDispatchResult {
    this.breakupCloud = null;
    return {
      response: {
        type: 'BREAKUP_CLEARED',
        requestId,
      },
      transferables: [],
    };
  }

  private simulateDeorbit(
    request: Extract<WorkerRequest, { type: 'SIMULATE_DEORBIT' }>,
  ): EngineDispatchResult {
    const tStart = nowMs();
    const initialState = this.propagateObjectById(request.targetId, request.burnEpochMs);
    if (!initialState) {
      throw new Error(`Target object "${request.targetId}" unavailable at burn epoch`);
    }

    const sim = simulateDeorbitBurn(initialState, request.burnEpochMs, {
      targetPerigeeAltKm: request.targetPerigeeAltKm,
    });

    const sampleCount = sim.trajectorySamples.length;
    const trajectoryScene = new Float32Array(sampleCount * 3);
    const groundTrack: Array<{ latDeg: number; lonDeg: number }> = [];

    for (let i = 0; i < sampleCount; i += 1) {
      const sample = sim.trajectorySamples[i]!;
      const gmst = computeGmst(sample.epochMs);
      writeEciAsSceneEcef(
        trajectoryScene,
        i * 3,
        sample.state.positionKm[0],
        sample.state.positionKm[1],
        sample.state.positionKm[2],
        Math.cos(gmst),
        Math.sin(gmst),
      );

      const geo = eciToGeodeticCoords(sample.state.positionKm, sample.epochMs);
      groundTrack.push({
        latDeg: geo.latDeg,
        lonDeg: geo.lonDeg,
      });
    }

    let reentryScenePosition: [number, number, number] | null = null;
    if (sim.reentered && sampleCount > 0) {
      const lastOffset = (sampleCount - 1) * 3;
      reentryScenePosition = [
        trajectoryScene[lastOffset]!,
        trajectoryScene[lastOffset + 1]!,
        trajectoryScene[lastOffset + 2]!,
      ];
    }

    return {
      response: {
        type: 'DEORBIT_RESULT',
        requestId: request.requestId,
        targetId: request.targetId,
        dvRetrogradeMps: sim.dvRetrogradeMps,
        targetPerigeeAltKm: sim.targetPerigeeAltKm,
        timeToReentrySec: sim.timeToReentrySec,
        reentryEpochMs: sim.reentryEpochMs,
        reentryLatDeg: sim.reentryLatDeg,
        reentryLonDeg: sim.reentryLonDeg,
        reentryAltKm: sim.reentryAltKm,
        reentryScenePosition,
        distanceToPointNemoKm: sim.distanceToPointNemoKm,
        reentered: sim.reentered,
        warning: sim.warning,
        trajectoryScene,
        groundTrack,
        computeMs: nowMs() - tStart,
      },
      transferables: [trajectoryScene.buffer],
    };
  }
}
