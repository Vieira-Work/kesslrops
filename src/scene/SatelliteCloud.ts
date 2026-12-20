import * as THREE from 'three';
import type { OrbitRegime } from '../data/catalogLoader';
import type { OrbitRegimeFilter } from '../state/shellConstants';
import { orbitRegimeToColorHex } from './sceneMath';

export interface SatelliteCloudItemMeta {
  id: string;
  name: string;
  orbitRegime: OrbitRegime;
  isAlert?: boolean;
}

const BASE_SCALE = 1;
const SELECTED_SCALE = 2.4;
const HIDDEN_SCALE = 0;
const EARTH_OCCLUSION_RADIUS_SQ = 0.995 * 0.995;

export class SatelliteCloud {
  public readonly group = new THREE.Group();
  private mesh: THREE.InstancedMesh | null = null;
  private geometry: THREE.SphereGeometry;
  private material: THREE.MeshBasicMaterial;
  private reticle: THREE.Mesh;
  private reticleGeometry: THREE.RingGeometry;
  private reticleMaterial: THREE.MeshBasicMaterial;

  private items: SatelliteCloudItemMeta[] = [];
  private latestPositions: Float32Array | null = null;
  private activeFilter: OrbitRegimeFilter = 'ALL';
  private searchQuery = '';
  private selectedIndex: number | null = null;

  private readonly dummy = new THREE.Object3D();
  private readonly tempColor = new THREE.Color();
  private readonly tempVec = new THREE.Vector3();

  constructor() {
    this.geometry = new THREE.SphereGeometry(0.0058, 8, 6);
    this.material = new THREE.MeshBasicMaterial({ color: 0xffffff });

    this.reticleGeometry = new THREE.RingGeometry(0.015, 0.021, 24);
    this.reticleMaterial = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    this.reticle = new THREE.Mesh(this.reticleGeometry, this.reticleMaterial);
    this.reticle.visible = false;
    this.reticle.renderOrder = 10;
    this.group.add(this.reticle);
  }

  public setMetadata(items: SatelliteCloudItemMeta[]): void {
    this.items = items;
    if (this.mesh) {
      this.group.remove(this.mesh);
      this.mesh.dispose();
      this.mesh = null;
    }

    const capacity = Math.max(1, items.length);
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!;
      this.tempColor.setHex(orbitRegimeToColorHex(item.orbitRegime, item.isAlert));
      this.mesh.setColorAt(i, this.tempColor);
      this.dummy.position.set(0, 0, 0);
      this.dummy.scale.setScalar(HIDDEN_SCALE);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }

    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.mesh);

    if (this.latestPositions) {
      this.applyMatrices();
    }
  }

  public updatePositions(positions: Float32Array): void {
    this.latestPositions = positions;
    this.applyMatrices();
  }

  public setFilter(filter: OrbitRegimeFilter, searchQuery: string = ''): void {
    this.activeFilter = filter;
    this.searchQuery = searchQuery.trim().toLowerCase();
    this.applyMatrices();
  }

  public setSelectedIndex(index: number | null): void {
    this.selectedIndex = index;
    this.applyColors();
    this.applyMatrices();
  }

  public isSelectedVisible(): boolean {
    if (this.selectedIndex === null) {
      return false;
    }
    return this.isItemVisible(this.selectedIndex);
  }

  public updateReticleOrientation(camera: THREE.Camera): void {
    if (this.reticle.visible) {
      this.reticle.quaternion.copy(camera.quaternion);
    }
  }

  private isItemVisible(index: number): boolean {
    const item = this.items[index];
    if (!item) {
      return false;
    }
    if (this.activeFilter !== 'ALL' && item.orbitRegime !== this.activeFilter) {
      return false;
    }
    if (
      this.searchQuery !== '' &&
      !item.name.toLowerCase().includes(this.searchQuery) &&
      !item.id.toLowerCase().includes(this.searchQuery)
    ) {
      return false;
    }
    return true;
  }

  private applyColors(): void {
    if (!this.mesh) {
      return;
    }
    for (let i = 0; i < this.items.length; i += 1) {
      const item = this.items[i]!;
      if (i === this.selectedIndex) {
        this.tempColor.setHex(0xffffff);
      } else {
        this.tempColor.setHex(orbitRegimeToColorHex(item.orbitRegime, item.isAlert));
      }
      this.mesh.setColorAt(i, this.tempColor);
    }
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  private applyMatrices(): void {
    if (!this.mesh || !this.latestPositions) {
      return;
    }

    const pos = this.latestPositions;
    const count = Math.min(this.items.length, Math.floor(pos.length / 3));
    let reticlePlaced = false;

    for (let i = 0; i < count; i += 1) {
      const x = pos[i * 3]!;
      const y = pos[i * 3 + 1]!;
      const z = pos[i * 3 + 2]!;
      const visible =
        Number.isFinite(x) &&
        Number.isFinite(y) &&
        Number.isFinite(z) &&
        this.isItemVisible(i);

      if (!visible) {
        this.dummy.position.set(0, 0, 0);
        this.dummy.scale.setScalar(HIDDEN_SCALE);
      } else {
        this.dummy.position.set(x, y, z);
        const isSelected = i === this.selectedIndex;
        this.dummy.scale.setScalar(isSelected ? SELECTED_SCALE : BASE_SCALE);
        if (isSelected) {
          this.reticle.position.set(x, y, z);
          reticlePlaced = true;
        }
      }

      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }

    this.reticle.visible = reticlePlaced;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Screen-space proximity pick (in NDC [-1, 1]) over visible satellites.
   * Rejects satellites occluded behind the Earth sphere.
   */
  public pick(
    ndcX: number,
    ndcY: number,
    camera: THREE.Camera,
    maxNdcDistance: number = 0.045,
  ): number | null {
    if (!this.latestPositions) {
      return null;
    }

    const pos = this.latestPositions;
    const count = Math.min(this.items.length, Math.floor(pos.length / 3));
    const maxDistSq = maxNdcDistance * maxNdcDistance;

    const camX = camera.position.x;
    const camY = camera.position.y;
    const camZ = camera.position.z;

    let bestIndex: number | null = null;
    let bestScore = Number.POSITIVE_INFINITY;

    for (let i = 0; i < count; i += 1) {
      if (!this.isItemVisible(i)) {
        continue;
      }
      const x = pos[i * 3]!;
      const y = pos[i * 3 + 1]!;
      const z = pos[i * 3 + 2]!;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        continue;
      }

      // Earth sphere occlusion check: segment from camera C to satellite P
      const dirX = x - camX;
      const dirY = y - camY;
      const dirZ = z - camZ;
      const dirLenSq = dirX * dirX + dirY * dirY + dirZ * dirZ;
      if (dirLenSq > 1e-12) {
        const t = -(camX * dirX + camY * dirY + camZ * dirZ) / dirLenSq;
        if (t > 0 && t < 1) {
          const cx = camX + t * dirX;
          const cy = camY + t * dirY;
          const cz = camZ + t * dirZ;
          if (cx * cx + cy * cy + cz * cz < EARTH_OCCLUSION_RADIUS_SQ) {
            continue;
          }
        }
      }

      this.tempVec.set(x, y, z).project(camera);
      // Skip points behind camera or outside clip frustum
      if (this.tempVec.z < -1 || this.tempVec.z > 1) {
        continue;
      }

      const dx = this.tempVec.x - ndcX;
      const dy = this.tempVec.y - ndcY;
      const distSq = dx * dx + dy * dy;
      if (distSq <= maxDistSq) {
        // Favor closer in screen space, tie-break by closer to camera
        const score = distSq + (this.tempVec.z + 1) * 1e-4;
        if (score < bestScore) {
          bestScore = score;
          bestIndex = i;
        }
      }
    }

    return bestIndex;
  }

  public getVisibleCount(): number {
    let count = 0;
    for (let i = 0; i < this.items.length; i += 1) {
      if (this.isItemVisible(i)) {
        count += 1;
      }
    }
    return count;
  }

  public dispose(): void {
    if (this.mesh) {
      this.group.remove(this.mesh);
      this.mesh.dispose();
      this.mesh = null;
    }
    this.geometry.dispose();
    this.material.dispose();
    this.reticleGeometry.dispose();
    this.reticleMaterial.dispose();
  }
}
