import * as THREE from 'three';
import type { Vec3 } from '../astro/sgp4';
import type { GroundTrackPoint } from '../workers/protocol';
import { segmentGroundTrack } from './sceneMath';

export class OrbitLines {
  public readonly group = new THREE.Group();

  private nominalLine: THREE.Line | null = null;
  private secondaryLine: THREE.Line | null = null;
  private groundTrackGroup = new THREE.Group();
  private camLine: THREE.Line | null = null;
  private tcaMarker: THREE.Mesh;
  private tcaPulseRing: THREE.Mesh;

  private nominalMaterial: THREE.LineBasicMaterial;
  private secondaryMaterial: THREE.LineBasicMaterial;
  private groundTrackMaterial: THREE.LineBasicMaterial;
  private camMaterial: THREE.LineDashedMaterial;
  private tcaGeometry: THREE.SphereGeometry;
  private tcaMaterial: THREE.MeshBasicMaterial;
  private tcaRingGeometry: THREE.RingGeometry;
  private tcaRingMaterial: THREE.MeshBasicMaterial;

  constructor() {
    this.nominalMaterial = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
    });
    this.secondaryMaterial = new THREE.LineBasicMaterial({
      color: 0xf43f5e,
      transparent: true,
      opacity: 0.72,
    });
    this.groundTrackMaterial = new THREE.LineBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.45,
    });
    this.camMaterial = new THREE.LineDashedMaterial({
      color: 0x10b981,
      dashSize: 0.04,
      gapSize: 0.025,
      transparent: true,
      opacity: 0.95,
    });

    this.tcaGeometry = new THREE.SphereGeometry(0.016, 12, 10);
    this.tcaMaterial = new THREE.MeshBasicMaterial({ color: 0xf43f5e });
    this.tcaMarker = new THREE.Mesh(this.tcaGeometry, this.tcaMaterial);
    this.tcaMarker.visible = false;

    this.tcaRingGeometry = new THREE.RingGeometry(0.024, 0.032, 24);
    this.tcaRingMaterial = new THREE.MeshBasicMaterial({
      color: 0xfb7185,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
    });
    this.tcaPulseRing = new THREE.Mesh(this.tcaRingGeometry, this.tcaRingMaterial);
    this.tcaPulseRing.visible = false;
    this.tcaPulseRing.renderOrder = 11;

    this.group.add(this.groundTrackGroup);
    this.group.add(this.tcaMarker);
    this.group.add(this.tcaPulseRing);
  }

  public setNominalOrbit(orbitScene: Float32Array): void {
    this.clearNominalOrbit();

    const validCoords: number[] = [];
    for (let i = 0; i + 2 < orbitScene.length; i += 3) {
      const x = orbitScene[i]!;
      const y = orbitScene[i + 1]!;
      const z = orbitScene[i + 2]!;
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        validCoords.push(x, y, z);
      }
    }
    if (validCoords.length < 6) {
      return;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(validCoords, 3));
    this.nominalLine = new THREE.Line(geometry, this.nominalMaterial);
    this.group.add(this.nominalLine);
  }

  public setGroundTrack(points: readonly GroundTrackPoint[]): void {
    this.clearGroundTrack();
    const segments = segmentGroundTrack(points, 1.004);
    for (const segment of segments) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(segment, 3));
      const line = new THREE.Line(geometry, this.groundTrackMaterial);
      this.groundTrackGroup.add(line);
    }
  }

  public setSecondaryOrbit(orbitScene: Float32Array | null): void {
    this.clearSecondaryOrbit();
    if (!orbitScene) {
      return;
    }

    const validCoords: number[] = [];
    for (let i = 0; i + 2 < orbitScene.length; i += 3) {
      const x = orbitScene[i]!;
      const y = orbitScene[i + 1]!;
      const z = orbitScene[i + 2]!;
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        validCoords.push(x, y, z);
      }
    }
    if (validCoords.length < 6) {
      return;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(validCoords, 3));
    this.secondaryLine = new THREE.Line(geometry, this.secondaryMaterial);
    this.group.add(this.secondaryLine);
  }

  public setTcaMarker(tcaPositionScene: Vec3 | null): void {
    if (tcaPositionScene) {
      this.tcaMarker.position.set(
        tcaPositionScene[0],
        tcaPositionScene[1],
        tcaPositionScene[2],
      );
      this.tcaPulseRing.position.copy(this.tcaMarker.position);
      this.tcaMarker.visible = true;
      this.tcaPulseRing.visible = true;
    } else {
      this.tcaMarker.visible = false;
      this.tcaPulseRing.visible = false;
    }
  }

  public updatePulse(timeSec: number, camera: THREE.Camera): void {
    if (!this.tcaPulseRing.visible) {
      return;
    }
    const phase = (timeSec * 1.4) % 1;
    const scale = 1 + phase * 1.6;
    this.tcaPulseRing.scale.setScalar(scale);
    this.tcaRingMaterial.opacity = (1 - phase) * 0.85;
    this.tcaPulseRing.quaternion.copy(camera.quaternion);
  }

  public setCamTrajectory(
    trajectoryScene: Float32Array | null,
    tcaPositionScene?: Vec3 | null,
  ): void {
    this.clearCamTrajectory();

    if (trajectoryScene && trajectoryScene.length >= 6) {
      const validCoords: number[] = [];
      for (let i = 0; i + 2 < trajectoryScene.length; i += 3) {
        const x = trajectoryScene[i]!;
        const y = trajectoryScene[i + 1]!;
        const z = trajectoryScene[i + 2]!;
        if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
          validCoords.push(x, y, z);
        }
      }
      if (validCoords.length >= 6) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(validCoords, 3));
        this.camLine = new THREE.Line(geometry, this.camMaterial);
        this.camLine.computeLineDistances();
        this.group.add(this.camLine);
      }
    }

    if (tcaPositionScene !== undefined) {
      this.setTcaMarker(tcaPositionScene);
    }
  }

  public clearNominalOrbit(): void {
    if (this.nominalLine) {
      this.group.remove(this.nominalLine);
      this.nominalLine.geometry.dispose();
      this.nominalLine = null;
    }
  }

  public clearSecondaryOrbit(): void {
    if (this.secondaryLine) {
      this.group.remove(this.secondaryLine);
      this.secondaryLine.geometry.dispose();
      this.secondaryLine = null;
    }
  }

  public clearGroundTrack(): void {
    while (this.groundTrackGroup.children.length > 0) {
      const child = this.groundTrackGroup.children[0] as THREE.Line;
      this.groundTrackGroup.remove(child);
      child.geometry.dispose();
    }
  }

  public clearCamTrajectory(): void {
    if (this.camLine) {
      this.group.remove(this.camLine);
      this.camLine.geometry.dispose();
      this.camLine = null;
    }
  }

  public clearAll(): void {
    this.clearNominalOrbit();
    this.clearSecondaryOrbit();
    this.clearGroundTrack();
    this.clearCamTrajectory();
    this.setTcaMarker(null);
  }

  public dispose(): void {
    this.clearAll();
    this.nominalMaterial.dispose();
    this.secondaryMaterial.dispose();
    this.groundTrackMaterial.dispose();
    this.camMaterial.dispose();
    this.tcaGeometry.dispose();
    this.tcaMaterial.dispose();
    this.tcaRingGeometry.dispose();
    this.tcaRingMaterial.dispose();
  }
}
