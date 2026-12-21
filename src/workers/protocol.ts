import type {
  AlertSeverity,
  ConjunctionAlert,
  StcaThresholdsKm,
} from '../astro/conjunction';
import type { EciState, Vec3 } from '../astro/sgp4';
import type { OmmRecord } from '../data/catalogLoader';

export interface SyntheticObjectInput {
  id: string;
  name: string;
  referenceEpochMs: number;
  stateAtReference: EciState;
  /** Optional pre-propagation cache span around referenceEpochMs (default: +/- 24h) */
  cacheSpanHours?: number;
}

export interface GroundTrackPoint {
  epochMs: number;
  latDeg: number;
  lonDeg: number;
  altKm: number;
}

export type WorkerRequest =
  | {
      type: 'INIT_CATALOG';
      requestId: number;
      objects: OmmRecord[];
      syntheticObjects?: SyntheticObjectInput[];
    }
  | {
      type: 'SET_SYNTHETIC_OBJECTS';
      requestId: number;
      syntheticObjects: SyntheticObjectInput[];
    }
  | {
      type: 'PROPAGATE_SNAPSHOT';
      requestId: number;
      epochMs: number;
    }
  | {
      type: 'RUN_STCA';
      requestId: number;
      epochMs: number;
      horizonHours?: number;
      stepSeconds?: number;
      mode: 'all-on-all' | 'target';
      targetId?: string;
      thresholdsKm?: StcaThresholdsKm;
      maxAlerts?: number;
    }
  | {
      type: 'SIMULATE_CAM';
      requestId: number;
      targetId: string;
      secondaryId: string;
      burnEpochMs: number;
      dvRtnMps: Vec3;
      horizonHours?: number;
      stepSeconds?: number;
      thresholdsKm?: StcaThresholdsKm;
    }
  | {
      type: 'GET_ORBIT_PATH';
      requestId: number;
      objectId: string;
      epochMs: number;
      durationMinutes?: number;
      stepSeconds?: number;
    }
  | {
      type: 'SIMULATE_BREAKUP';
      requestId: number;
      targetId: string;
      impactEpochMs: number;
      fragmentCount?: number;
      seed?: number;
      relativeSpeedKmS?: number;
    }
  | {
      type: 'CLEAR_BREAKUP';
      requestId: number;
    }
  | {
      type: 'SIMULATE_DEORBIT';
      requestId: number;
      targetId: string;
      burnEpochMs: number;
      targetPerigeeAltKm?: number;
    };

export type WorkerResponse =
  | {
      type: 'CATALOG_READY';
      requestId: number;
      catalogCount: number;
      syntheticCount: number;
      totalCount: number;
      computeMs: number;
    }
  | {
      type: 'POSITIONS_BUFFER';
      requestId: number;
      epochMs: number;
      positions: Float32Array;
      count: number;
      debrisPositions?: Float32Array;
      debrisCount: number;
      computeMs: number;
    }
  | {
      type: 'STCA_RESULT';
      requestId: number;
      alerts: ConjunctionAlert[];
      candidatePairsAfterApogeePerigee: number;
      spatialHashChecks: number;
      goldenSectionRefinements: number;
      computeMs: number;
    }
  | {
      type: 'CAM_RESULT';
      requestId: number;
      targetId: string;
      secondaryId: string;
      trajectoryScene: Float32Array;
      sampleCount: number;
      newMissDistanceKm: number;
      newTcaMs: number;
      newRelativeSpeedKmS: number;
      newSeverity: AlertSeverity;
      computeMs: number;
    }
  | {
      type: 'ORBIT_PATH_RESULT';
      requestId: number;
      objectId: string;
      orbitScene: Float32Array;
      groundTrack: GroundTrackPoint[];
      computeMs: number;
    }
  | {
      type: 'BREAKUP_RESULT';
      requestId: number;
      activeCount: number;
      decayedCount: number;
      impactEpochMs: number;
      impactScenePosition: [number, number, number];
      computeMs: number;
    }
  | {
      type: 'BREAKUP_CLEARED';
      requestId: number;
    }
  | {
      type: 'DEORBIT_RESULT';
      requestId: number;
      targetId: string;
      dvRetrogradeMps: number;
      targetPerigeeAltKm: number;
      timeToReentrySec: number;
      reentryEpochMs: number;
      reentryLatDeg: number;
      reentryLonDeg: number;
      reentryAltKm: number;
      reentryScenePosition: [number, number, number] | null;
      distanceToPointNemoKm: number;
      reentered: boolean;
      warning?: string;
      trajectoryScene: Float32Array;
      groundTrack: Array<{ latDeg: number; lonDeg: number }>;
      computeMs: number;
    }
  | {
      type: 'WORKER_ERROR';
      requestId: number;
      message: string;
    };

export interface EngineDispatchResult {
  response: WorkerResponse;
  transferables: Transferable[];
}
