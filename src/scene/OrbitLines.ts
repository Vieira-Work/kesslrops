import * as THREE from 'three';
import type { Vec3 } from '../astro/sgp4';
import type { GroundTrackPoint } from '../workers/protocol';
import { segmentGroundTrack } from './sceneMath';

export class OrbitLines {
  public readonly group = new THREE.Group();

  private nominalLine: THREE.Line | null = null;
  private groundTrackGroup = new THREE.Group();
  private camLine: THREE.Line | null = null;
  private tcaMarker: THREE.Mesh;

  private nominalMaterial: THREE.LineBasicMaterial;
  private groundTrackMaterial: THREE.LineBasicMaterial;
  private camMaterial: THREE.LineDashedMaterial;
  private tcaGeometry: THREE.SphereGeometry;
  private tcaMaterial: THREE.MeshBasicMaterial;

  constructor() {
    this.nominalMaterial = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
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

    this.tcaGeometry = new THREE.SphereGeometry(0.022, 12, 10);
    this.tcaMaterial = new THREE.MeshBasicMaterial({ color: 0xf43f5e });
    this.tcaMarker = new THREE.Mesh(this.tcaGeometry, this.tcaMaterial);
    this.tcaMarker.visible = false;

    this.group.add(this.groundTrackGroup);
    this.group.add(this.tcaMarker);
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

  public setCamTrajectory(
    trajectoryScene: Float32Array | null,
    tcaPositionScene?: Vec3 | null,
  ): void {
    this.clearCamTrajectory();

    if (trajectoryScene && trajectoryScene.length >= 6) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(trajectoryScene, 3));
      this.camLine = new THREE.Line(geometry, this.camMaterial);
      this.camLine.computeLineDistances();
      this.group.add(this.camLine);
    }

    if (tcaPositionScene) {
      this.tcaMarker.position.set(
        tcaPositionScene[0],
        tcaPositionScene[1],
        tcaPositionScene[2],
      );
      this.tcaMarker.visible = true;
    } else {
      this.tcaMarker.visible = false;
    }
  }

  public clearNominalOrbit(): void {
    if (this.nominalLine) {
      this.group.remove(this.nominalLine);
      this.nominalLine.geometry.dispose();
      this.nominalLine = null;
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
    this.tcaMarker.visible = false;
  }

  public clearAll(): void {
    this.clearNominalOrbit();
    this.clearGroundTrack();
    this.clearCamTrajectory();
  }

  public dispose(): void {
    this.clearAll();
    this.nominalMaterial.dispose();
    this.groundTrackMaterial.dispose();
    this.camMaterial.dispose();
    this.tcaGeometry.dispose();
    this.tcaMaterial.dispose();
  }
}
