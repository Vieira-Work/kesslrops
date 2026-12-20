/// <reference lib="webworker" />
import { OrbitEngine } from './orbitEngine';
import type { WorkerRequest } from './protocol';

const engine = new OrbitEngine();

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const { response, transferables } = engine.handleRequest(event.data);
  self.postMessage(response, transferables);
};
