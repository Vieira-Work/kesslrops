import * as THREE from 'three';

const DEFAULT_MAX_CAPACITY = 400;
const DEBRIS_RADIUS = 0.0042;
const DEBRIS_COLOR_HEX = 0xfb923c;

export class DebrisCloud {
  public readonly group = new THREE.Group();

  private readonly maxCapacity: number;
  private readonly geometry: THREE.SphereGeometry;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly mesh: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();

  constructor(maxCapacity: number = DEFAULT_MAX_CAPACITY) {
    this.maxCapacity = Math.max(1, maxCapacity);
    this.geometry = new THREE.SphereGeometry(DEBRIS_RADIUS, 6, 5);
    this.material = new THREE.MeshBasicMaterial({ color: DEBRIS_COLOR_HEX });

    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, this.maxCapacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.visible = false;

    this.dummy.position.set(0, 0, 0);
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.maxCapacity; i += 1) {
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;

    this.group.add(this.mesh);
  }

  public updatePositions(positions: Float32Array | null, count: number): void {
    if (!positions || count <= 0) {
      this.clear();
      return;
    }

    const limit = Math.min(this.maxCapacity, count, Math.floor(positions.length / 3));
    if (limit <= 0) {
      this.clear();
      return;
    }

    for (let i = 0; i < limit; i += 1) {
      const x = positions[i * 3]!;
      const y = positions[i * 3 + 1]!;
      const z = positions[i * 3 + 2]!;

      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        this.dummy.position.set(x, y, z);
        this.dummy.scale.setScalar(1);
      } else {
        this.dummy.position.set(0, 0, 0);
        this.dummy.scale.setScalar(0);
      }
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }

    this.mesh.count = limit;
    this.mesh.visible = true;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  public clear(): void {
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  public dispose(): void {
    this.group.remove(this.mesh);
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
