import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Vec3 } from '../astro/sgp4';
import type { OrbitRegimeFilter } from '../state/shellConstants';
import type { GroundTrackPoint } from '../workers/protocol';
import { DebrisCloud } from './DebrisCloud';
import { OrbitLines } from './OrbitLines';
import { SatelliteCloud, type SatelliteCloudItemMeta } from './SatelliteCloud';
import { computeSunDirectionScene } from './sceneMath';

export interface GlobeSceneOptions {
  container: HTMLElement;
  baseUrl?: string;
  onSelectIndex?: (index: number | null) => void;
}

const EARTH_VERTEX_SHADER = `
  varying vec2 vUv;
  varying vec3 vNormalWorld;
  varying vec3 vPosWorld;
  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vPosWorld = worldPos.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const EARTH_FRAGMENT_SHADER = `
  uniform sampler2D uMap;
  uniform float uHasMap;
  uniform vec3 uSunDir;
  varying vec2 vUv;
  varying vec3 vNormalWorld;
  varying vec3 vPosWorld;

  void main() {
    vec3 N = normalize(vNormalWorld);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(cameraPosition - vPosWorld);

    vec3 baseColor = uHasMap > 0.5
      ? texture2D(uMap, vUv).rgb
      : vec3(0.05, 0.12, 0.22);

    float ndl = dot(N, L);
    // Smooth day/night terminator band
    float dayFactor = smoothstep(-0.14, 0.22, ndl);
    // Subtle twilight glow along terminator
    float terminator = exp(-pow(ndl * 7.5, 2.0));

    vec3 nightColor = baseColor * 0.42 + vec3(0.01, 0.025, 0.05);
    vec3 dayColor = baseColor * (0.95 + 0.45 * max(ndl, 0.0)) + vec3(0.02, 0.05, 0.08);
    vec3 color = mix(nightColor, dayColor, dayFactor);
    color += vec3(0.14, 0.36, 0.52) * terminator * 0.22;

    // Subtle atmospheric rim light
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    color += vec3(0.18, 0.58, 0.92) * fresnel * 0.35;

    gl_FragColor = vec4(color, 1.0);
  }
`;

const ATMOSPHERE_VERTEX_SHADER = `
  varying vec3 vNormalWorld;
  varying vec3 vPosWorld;
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vPosWorld = worldPos.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const ATMOSPHERE_FRAGMENT_SHADER = `
  uniform vec3 uSunDir;
  varying vec3 vNormalWorld;
  varying vec3 vPosWorld;
  void main() {
    vec3 N = normalize(vNormalWorld);
    vec3 V = normalize(cameraPosition - vPosWorld);
    float rim = pow(clamp(0.65 - dot(N, V), 0.0, 1.0), 3.2);
    float sunBoost = 0.55 + 0.45 * smoothstep(-0.3, 0.4, dot(N, normalize(uSunDir)));
    vec3 glow = vec3(0.16, 0.62, 0.98) * rim * sunBoost * 0.85;
    gl_FragColor = vec4(glow, rim * 0.85);
  }
`;

export class GlobeScene {
  private container: HTMLElement;
  private onSelectIndex?: (index: number | null) => void;

  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private disposed = false;

  private earthGeometry: THREE.SphereGeometry;
  private earthMaterial: THREE.ShaderMaterial;
  private earthTexture: THREE.Texture | null = null;
  private atmosphereGeometry: THREE.SphereGeometry;
  private atmosphereMaterial: THREE.ShaderMaterial;
  private starGeometry: THREE.BufferGeometry;
  private starMaterial: THREE.PointsMaterial;
  private eqRingGeometry: THREE.BufferGeometry;
  private eqRingMaterial: THREE.LineBasicMaterial;

  private satelliteCloud: SatelliteCloud;
  private debrisCloud: DebrisCloud;
  private orbitLines: OrbitLines;

  private pointerDownPos: { x: number; y: number } | null = null;

  constructor(options: GlobeSceneOptions) {
    this.container = options.container;
    this.onSelectIndex = options.onSelectIndex;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x070b14);

    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 120);
    this.camera.position.set(1.15, 1.05, 2.75);

    const initialSun = computeSunDirectionScene(Date.now());
    const sunUniform = new THREE.Vector3(initialSun[0], initialSun[1], initialSun[2]);

    // Earth tactical globe
    this.earthGeometry = new THREE.SphereGeometry(1, 64, 48);
    this.earthMaterial = new THREE.ShaderMaterial({
      vertexShader: EARTH_VERTEX_SHADER,
      fragmentShader: EARTH_FRAGMENT_SHADER,
      uniforms: {
        uMap: { value: null },
        uHasMap: { value: 0 },
        uSunDir: { value: sunUniform.clone() },
      },
    });
    const earthMesh = new THREE.Mesh(this.earthGeometry, this.earthMaterial);
    this.scene.add(earthMesh);

    // Fresnel atmosphere halo
    this.atmosphereGeometry = new THREE.SphereGeometry(1.055, 48, 32);
    this.atmosphereMaterial = new THREE.ShaderMaterial({
      vertexShader: ATMOSPHERE_VERTEX_SHADER,
      fragmentShader: ATMOSPHERE_FRAGMENT_SHADER,
      uniforms: {
        uSunDir: { value: sunUniform.clone() },
      },
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    const atmosphereMesh = new THREE.Mesh(this.atmosphereGeometry, this.atmosphereMaterial);
    this.scene.add(atmosphereMesh);

    // Subtle equatorial radar reference ring
    const eqPts: number[] = [];
    for (let i = 0; i <= 128; i += 1) {
      const a = (i / 128) * Math.PI * 2;
      eqPts.push(Math.cos(a) * 1.003, 0, Math.sin(a) * 1.003);
    }
    this.eqRingGeometry = new THREE.BufferGeometry();
    this.eqRingGeometry.setAttribute('position', new THREE.Float32BufferAttribute(eqPts, 3));
    this.eqRingMaterial = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.16,
    });
    this.scene.add(new THREE.Line(this.eqRingGeometry, this.eqRingMaterial));

    // Subtle deterministic starfield
    const starPositions = new Float32Array(900 * 3);
    let seed = 1337;
    const nextRand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 900; i += 1) {
      const u = nextRand();
      const v = nextRand();
      const theta = u * 2 * Math.PI;
      const phi = Math.acos(2 * v - 1);
      const r = 36 + nextRand() * 22;
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.cos(phi);
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    this.starGeometry = new THREE.BufferGeometry();
    this.starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    this.starMaterial = new THREE.PointsMaterial({
      color: 0x94a3b8,
      size: 0.14,
      transparent: true,
      opacity: 0.55,
      sizeAttenuation: true,
    });
    this.scene.add(new THREE.Points(this.starGeometry, this.starMaterial));

    this.satelliteCloud = new SatelliteCloud();
    this.debrisCloud = new DebrisCloud();
    this.orbitLines = new OrbitLines();
    this.scene.add(this.satelliteCloud.group);
    this.scene.add(this.debrisCloud.group);
    this.scene.add(this.orbitLines.group);

    // Initialize WebGL renderer with graceful fallback
    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
      });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(width, height, false);
      this.renderer.domElement.style.width = '100%';
      this.renderer.domElement.style.height = '100%';
      this.renderer.domElement.style.display = 'block';
      this.container.appendChild(this.renderer.domElement);

      this.controls = new OrbitControls(this.camera, this.renderer.domElement);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.06;
      this.controls.enablePan = false;
      this.controls.minDistance = 1.38;
      this.controls.maxDistance = 11.5;

      this.loadLocalEarthTexture(options.baseUrl ?? import.meta.env.BASE_URL ?? '/');
      this.bindEvents();
      this.startLoop();
    } catch {
      this.renderer = null;
    }
  }

  public isWebGLAvailable(): boolean {
    return this.renderer !== null;
  }

  private loadLocalEarthTexture(baseUrl: string): void {
    const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const url = `${normalizedBase}textures/earth-tactical.png`;
    const loader = new THREE.TextureLoader();
    loader.load(
      url,
      (texture) => {
        if (this.disposed) {
          texture.dispose();
          return;
        }
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = 4;
        this.earthTexture = texture;
        this.earthMaterial.uniforms.uMap!.value = texture;
        this.earthMaterial.uniforms.uHasMap!.value = 1;
      },
      undefined,
      () => {
        // Fallback shader base color remains active if texture fails to load
      },
    );
  }

  private handlePointerDown = (event: PointerEvent): void => {
    this.pointerDownPos = { x: event.clientX, y: event.clientY };
  };

  private handlePointerUp = (event: PointerEvent): void => {
    if (!this.pointerDownPos || !this.renderer) {
      return;
    }
    const dx = event.clientX - this.pointerDownPos.x;
    const dy = event.clientY - this.pointerDownPos.y;
    this.pointerDownPos = null;
    if (Math.hypot(dx, dy) > 6) {
      return;
    }

    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }
    const ndcX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    const picked = this.satelliteCloud.pick(ndcX, ndcY, this.camera);
    if (picked !== null) {
      this.onSelectIndex?.(picked);
    }
  };

  private bindEvents(): void {
    if (!this.renderer) {
      return;
    }
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.handlePointerUp);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (!this.renderer || this.disposed) {
          return;
        }
        const w = Math.max(1, this.container.clientWidth);
        const h = Math.max(1, this.container.clientHeight);
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(w, h, false);
      });
      this.resizeObserver.observe(this.container);
    }
  }

  private startLoop(): void {
    const tick = () => {
      if (this.disposed || !this.renderer) {
        return;
      }
      this.rafId = window.requestAnimationFrame(tick);
      this.controls?.update();
      this.satelliteCloud.updateReticleOrientation(this.camera);
      this.orbitLines.updatePulse(performance.now() * 0.001, this.camera);
      this.renderer.render(this.scene, this.camera);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  public setEpochMs(epochMs: number): void {
    const [sx, sy, sz] = computeSunDirectionScene(epochMs);
    (this.earthMaterial.uniforms.uSunDir!.value as THREE.Vector3).set(sx, sy, sz);
    (this.atmosphereMaterial.uniforms.uSunDir!.value as THREE.Vector3).set(sx, sy, sz);
  }

  public setCatalogMetadata(items: SatelliteCloudItemMeta[]): void {
    this.satelliteCloud.setMetadata(items);
  }

  public updatePositions(positions: Float32Array): void {
    this.satelliteCloud.updatePositions(positions);
  }

  public updateDebrisPositions(positions: Float32Array | null, count: number): void {
    this.debrisCloud.updatePositions(positions, count);
  }

  public clearDebris(): void {
    this.debrisCloud.clear();
  }

  public setOrbitFilter(filter: OrbitRegimeFilter, searchQuery: string = ''): void {
    this.satelliteCloud.setFilter(filter, searchQuery);
    this.orbitLines.group.visible = this.satelliteCloud.isSelectedVisible();
  }

  public setSelectedIndex(index: number | null): void {
    this.satelliteCloud.setSelectedIndex(index);
    this.orbitLines.group.visible = this.satelliteCloud.isSelectedVisible();
  }

  public setOrbitPath(
    orbitScene: Float32Array,
    groundTrack: readonly GroundTrackPoint[],
  ): void {
    this.orbitLines.setNominalOrbit(orbitScene);
    this.orbitLines.setGroundTrack(groundTrack);
    this.orbitLines.group.visible = this.satelliteCloud.isSelectedVisible();
  }

  public setSecondaryOrbit(orbitScene: Float32Array | null): void {
    this.orbitLines.setSecondaryOrbit(orbitScene);
  }

  public setTcaMarker(tcaPositionScene: Vec3 | null): void {
    this.orbitLines.setTcaMarker(tcaPositionScene);
  }

  public setCamTrajectory(
    trajectoryScene: Float32Array | null,
    tcaPositionScene?: Vec3 | null,
  ): void {
    this.orbitLines.setCamTrajectory(trajectoryScene, tcaPositionScene);
  }

  public setDeorbitTrajectory(
    trajectoryScene: Float32Array | null,
    reentryScenePosition: [number, number, number] | null,
  ): void {
    this.orbitLines.setDeorbitTrajectory(trajectoryScene, reentryScenePosition);
  }

  public clearDeorbitTrajectory(): void {
    this.orbitLines.clearDeorbitTrajectory();
  }

  public clearOrbitPath(): void {
    this.orbitLines.clearAll();
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    if (this.renderer) {
      this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
      this.renderer.domElement.removeEventListener('pointerup', this.handlePointerUp);
    }

    this.controls?.dispose();
    this.controls = null;

    this.satelliteCloud.dispose();
    this.debrisCloud.dispose();
    this.orbitLines.dispose();

    this.earthGeometry.dispose();
    this.earthMaterial.dispose();
    this.earthTexture?.dispose();
    this.atmosphereGeometry.dispose();
    this.atmosphereMaterial.dispose();
    this.starGeometry.dispose();
    this.starMaterial.dispose();
    this.eqRingGeometry.dispose();
    this.eqRingMaterial.dispose();

    if (this.renderer) {
      this.renderer.dispose();
      if (this.renderer.domElement.parentNode === this.container) {
        this.container.removeChild(this.renderer.domElement);
      }
      this.renderer = null;
    }
  }
}
