import type { StcaThresholdsKm } from '../astro/conjunction';
import type { Vec3 } from '../astro/sgp4';
import type { OmmRecord } from '../data/catalogLoader';
import type {
  SyntheticObjectInput,
  WorkerRequest,
  WorkerResponse,
} from './protocol';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type RequestPayload = DistributiveOmit<WorkerRequest, 'requestId'>;

interface PendingRequest {
  resolve: (value: WorkerResponse) => void;
  reject: (reason: Error) => void;
}

export class OrbitWorkerClient {
  private worker: Worker;
  private nextRequestId = 1;
  private pending = new Map<number, PendingRequest>();
  private disposed = false;

  constructor(worker?: Worker) {
    this.worker =
      worker ??
      new Worker(new URL('./orbit.worker.ts', import.meta.url), {
        type: 'module',
      });

    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const response = event.data;
      const entry = this.pending.get(response.requestId);
      if (!entry) {
        return;
      }
      this.pending.delete(response.requestId);

      if (response.type === 'WORKER_ERROR') {
        entry.reject(new Error(response.message));
      } else {
        entry.resolve(response);
      }
    };

    this.worker.onerror = (event: ErrorEvent) => {
      const error = new Error(event.message || 'Orbit worker runtime error');
      for (const entry of this.pending.values()) {
        entry.reject(error);
      }
      this.pending.clear();
    };
  }

  private send<TResponse extends WorkerResponse>(
    payload: RequestPayload,
  ): Promise<TResponse> {
    if (this.disposed) {
      return Promise.reject(new Error('OrbitWorkerClient has been disposed'));
    }

    const requestId = this.nextRequestId;
    this.nextRequestId += 1;

    return new Promise<TResponse>((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: resolve as (value: WorkerResponse) => void,
        reject,
      });
      this.worker.postMessage({ ...payload, requestId } as WorkerRequest);
    });
  }

  public initCatalog(
    objects: OmmRecord[],
    syntheticObjects?: SyntheticObjectInput[],
  ): Promise<Extract<WorkerResponse, { type: 'CATALOG_READY' }>> {
    return this.send({ type: 'INIT_CATALOG', objects, syntheticObjects });
  }

  public setSyntheticObjects(
    syntheticObjects: SyntheticObjectInput[],
  ): Promise<Extract<WorkerResponse, { type: 'CATALOG_READY' }>> {
    return this.send({ type: 'SET_SYNTHETIC_OBJECTS', syntheticObjects });
  }

  public propagateSnapshot(
    epochMs: number,
  ): Promise<Extract<WorkerResponse, { type: 'POSITIONS_BUFFER' }>> {
    return this.send({ type: 'PROPAGATE_SNAPSHOT', epochMs });
  }

  public runStca(params: {
    epochMs: number;
    horizonHours?: number;
    stepSeconds?: number;
    mode: 'all-on-all' | 'target';
    targetId?: string;
    thresholdsKm?: StcaThresholdsKm;
    maxAlerts?: number;
  }): Promise<Extract<WorkerResponse, { type: 'STCA_RESULT' }>> {
    return this.send({ type: 'RUN_STCA', ...params });
  }

  public simulateCam(params: {
    targetId: string;
    secondaryId: string;
    burnEpochMs: number;
    dvRtnMps: Vec3;
    horizonHours?: number;
    stepSeconds?: number;
    thresholdsKm?: StcaThresholdsKm;
  }): Promise<Extract<WorkerResponse, { type: 'CAM_RESULT' }>> {
    return this.send({ type: 'SIMULATE_CAM', ...params });
  }

  public getOrbitPath(params: {
    objectId: string;
    epochMs: number;
    durationMinutes?: number;
    stepSeconds?: number;
  }): Promise<Extract<WorkerResponse, { type: 'ORBIT_PATH_RESULT' }>> {
    return this.send({ type: 'GET_ORBIT_PATH', ...params });
  }

  public simulateBreakup(params: {
    targetId: string;
    impactEpochMs: number;
    fragmentCount?: number;
    seed?: number;
    relativeSpeedKmS?: number;
  }): Promise<Extract<WorkerResponse, { type: 'BREAKUP_RESULT' }>> {
    return this.send({ type: 'SIMULATE_BREAKUP', ...params });
  }

  public clearBreakup(): Promise<Extract<WorkerResponse, { type: 'BREAKUP_CLEARED' }>> {
    return this.send({ type: 'CLEAR_BREAKUP' });
  }

  public simulateDeorbit(params: {
    targetId: string;
    burnEpochMs: number;
    targetPerigeeAltKm?: number;
  }): Promise<Extract<WorkerResponse, { type: 'DEORBIT_RESULT' }>> {
    return this.send({ type: 'SIMULATE_DEORBIT', ...params });
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    const error = new Error('OrbitWorkerClient disposed');
    for (const entry of this.pending.values()) {
      entry.reject(error);
    }
    this.pending.clear();
    this.worker.terminate();
  }
}
