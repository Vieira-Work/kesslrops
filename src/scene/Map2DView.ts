import { POINT_NEMO } from '../astro/deorbit';
import type { Vec3 } from '../astro/sgp4';
import type { OrbitRegimeFilter } from '../state/shellConstants';
import type { GroundTrackPoint } from '../workers/protocol';
import type { SatelliteCloudItemMeta } from './SatelliteCloud';
import {
  computeSunDirectionScene,
  geodeticToMap2dUv,
  geodeticToSceneSurface,
  orbitRegimeToCssColor,
  sceneToMap2dUv,
  segmentGeodeticTrack2D,
  segmentSceneTrack2D,
} from './sceneMath';

export interface Map2DViewOptions {
  container: HTMLElement;
  baseUrl?: string;
  onSelectIndex?: (index: number | null) => void;
}

interface MapRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const NIGHT_MASK_W = 180;
const NIGHT_MASK_H = 90;

export class Map2DView {
  private container: HTMLElement;
  private onSelectIndex?: (index: number | null) => void;

  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private visible = false;
  private disposed = false;

  private width = 1;
  private height = 1;
  private dpr = 1;
  private mapRect: MapRect = { x: 0, y: 0, w: 1, h: 1 };

  private earthImg: HTMLImageElement | null = null;
  private earthLoaded = false;

  private nightCanvas: HTMLCanvasElement;
  private nightCtx: CanvasRenderingContext2D | null;
  private lastTerminatorEpochMs = Number.NaN;
  private epochMs = Date.now();

  private items: SatelliteCloudItemMeta[] = [];
  private latestPositions: Float32Array | null = null;
  private activeFilter: OrbitRegimeFilter = 'ALL';
  private searchQuery = '';
  private selectedIndex: number | null = null;

  private nominalSegments: Float32Array[] = [];
  private secondarySegments: Float32Array[] = [];
  private camSegments: Float32Array[] = [];
  private deorbitSegments: Float32Array[] = [];
  private tcaUv: [number, number] | null = null;
  private reentryUv: [number, number] | null = null;
  private readonly pointNemoUv: [number, number] = geodeticToMap2dUv(
    POINT_NEMO.latDeg,
    POINT_NEMO.lonDeg,
  );
  private debrisPositions: Float32Array | null = null;
  private debrisCount = 0;

  private pointerDownPos: { x: number; y: number } | null = null;

  constructor(options: Map2DViewOptions) {
    this.container = options.container;
    this.onSelectIndex = options.onSelectIndex;

    this.canvas = document.createElement('canvas');
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.display = 'block';
    this.canvas.style.cursor = 'crosshair';
    this.canvas.setAttribute('aria-label', '2D equirectangular orbital map');
    this.container.appendChild(this.canvas);

    this.ctx = this.canvas.getContext('2d');

    this.nightCanvas = document.createElement('canvas');
    this.nightCanvas.width = NIGHT_MASK_W;
    this.nightCanvas.height = NIGHT_MASK_H;
    this.nightCtx = this.nightCanvas.getContext('2d');

    this.loadLocalEarthTexture(options.baseUrl ?? import.meta.env.BASE_URL ?? '/');
    this.updateSize();
    this.bindEvents();
  }

  private loadLocalEarthTexture(baseUrl: string): void {
    const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const img = new Image();
    img.onload = () => {
      if (this.disposed) {
        return;
      }
      this.earthLoaded = true;
    };
    img.src = `${normalizedBase}textures/earth-tactical.png`;
    this.earthImg = img;
  }

  private updateSize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);

    // Center a crisp 2:1 equirectangular map frame inside the viewport
    const padX = w >= 1024 ? 16 : 8;
    const padY = w >= 1024 ? 68 : 112;
    const availW = Math.max(120, w - padX * 2);
    const availH = Math.max(60, h - padY * 2);

    let mapW = availW;
    let mapH = mapW / 2;
    if (mapH > availH) {
      mapH = availH;
      mapW = mapH * 2;
    }

    this.mapRect = {
      x: (w - mapW) / 2,
      y: (h - mapH) / 2,
      w: mapW,
      h: mapH,
    };
  }

  private bindEvents(): void {
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (!this.disposed) {
          this.updateSize();
        }
      });
      this.resizeObserver.observe(this.container);
    }
  }

  private handlePointerDown = (event: PointerEvent): void => {
    this.pointerDownPos = { x: event.clientX, y: event.clientY };
  };

  private handlePointerUp = (event: PointerEvent): void => {
    if (!this.pointerDownPos) {
      return;
    }
    const dx = event.clientX - this.pointerDownPos.x;
    const dy = event.clientY - this.pointerDownPos.y;
    this.pointerDownPos = null;
    if (Math.hypot(dx, dy) > 6) {
      return;
    }

    const rect = this.canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const picked = this.pick(px, py);
    if (picked !== null) {
      this.onSelectIndex?.(picked);
    }
  };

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

  private isSelectedVisible(): boolean {
    return this.selectedIndex !== null && this.isItemVisible(this.selectedIndex);
  }

  private pick(px: number, py: number, maxRadiusPx: number = 14): number | null {
    if (!this.latestPositions) {
      return null;
    }
    const pos = this.latestPositions;
    const count = Math.min(this.items.length, Math.floor(pos.length / 3));
    const maxSq = maxRadiusPx * maxRadiusPx;
    const { x: mx, y: my, w: mw, h: mh } = this.mapRect;

    let bestIndex: number | null = null;
    let bestDistSq = Number.POSITIVE_INFINITY;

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
      const [u, v] = sceneToMap2dUv([x, y, z]);
      const sx = mx + u * mw;
      const sy = my + v * mh;
      const dSq = (sx - px) * (sx - px) + (sy - py) * (sy - py);
      if (dSq <= maxSq && dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIndex = i;
      }
    }

    return bestIndex;
  }

  private updateNightMaskIfNeeded(): void {
    if (!this.nightCtx) {
      return;
    }
    if (
      Number.isFinite(this.lastTerminatorEpochMs) &&
      Math.abs(this.epochMs - this.lastTerminatorEpochMs) < 60_000
    ) {
      return;
    }
    this.lastTerminatorEpochMs = this.epochMs;

    const [sx, sy, sz] = computeSunDirectionScene(this.epochMs);
    const imgData = this.nightCtx.createImageData(NIGHT_MASK_W, NIGHT_MASK_H);
    const data = imgData.data;

    for (let row = 0; row < NIGHT_MASK_H; row += 1) {
      const latDeg = 90 - ((row + 0.5) / NIGHT_MASK_H) * 180;
      for (let col = 0; col < NIGHT_MASK_W; col += 1) {
        const lonDeg = ((col + 0.5) / NIGHT_MASK_W) * 360 - 180;
        const [nx, ny, nz] = geodeticToSceneSurface(latDeg, lonDeg, 1);
        const ndl = nx * sx + ny * sy + nz * sz;

        // Smooth day/night transition matching the 3D globe shader (continuous RGB + alpha blend)
        const t = Math.max(0, Math.min(1, (ndl + 0.14) / 0.36));
        const dayFactor = t * t * (3 - 2 * t);
        const nightWeight = (1 - dayFactor) * 0.58;
        const twilightWeight = Math.exp(-((ndl * 6.5) ** 2)) * 0.16;
        const totalAlpha = Math.min(0.7, nightWeight + twilightWeight);
        const twMix = totalAlpha > 1e-4 ? twilightWeight / totalAlpha : 0;

        const idx = (row * NIGHT_MASK_W + col) * 4;
        data[idx] = Math.round(4 * (1 - twMix) + 36 * twMix);
        data[idx + 1] = Math.round(10 * (1 - twMix) + 108 * twMix);
        data[idx + 2] = Math.round(22 * (1 - twMix) + 152 * twMix);
        data[idx + 3] = Math.round(totalAlpha * 255);
      }
    }

    this.nightCtx.putImageData(imgData, 0, 0);
  }

  private drawTrackSegments(
    ctx: CanvasRenderingContext2D,
    segments: readonly Float32Array[],
    strokeStyle: string,
    lineWidth: number,
    dash: number[] = [],
  ): void {
    if (segments.length === 0) {
      return;
    }
    const { x: mx, y: my, w: mw, h: mh } = this.mapRect;
    ctx.save();
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.setLineDash(dash);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    for (const seg of segments) {
      if (seg.length < 4) {
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(mx + seg[0]! * mw, my + seg[1]! * mh);
      for (let i = 2; i + 1 < seg.length; i += 2) {
        ctx.lineTo(mx + seg[i]! * mw, my + seg[i + 1]! * mh);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  private renderFrame = (): void => {
    if (this.disposed || !this.visible) {
      this.rafId = null;
      return;
    }
    this.rafId = window.requestAnimationFrame(this.renderFrame);

    const ctx = this.ctx;
    if (!ctx) {
      return;
    }

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Space backdrop
    ctx.fillStyle = '#070B14';
    ctx.fillRect(0, 0, this.width, this.height);

    const { x: mx, y: my, w: mw, h: mh } = this.mapRect;

    // Map base fill + Earth tactical texture
    ctx.save();
    ctx.beginPath();
    ctx.rect(mx, my, mw, mh);
    ctx.clip();

    ctx.fillStyle = '#081324';
    ctx.fillRect(mx, my, mw, mh);

    if (this.earthLoaded && this.earthImg) {
      ctx.drawImage(this.earthImg, mx, my, mw, mh);
    }

    // Dynamic solar terminator night overlay
    this.updateNightMaskIfNeeded();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.nightCanvas, mx, my, mw, mh);

    // Subtle lat/lon tactical graticule
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.12)';
    ctx.lineWidth = 1;
    for (let lon = -150; lon <= 150; lon += 30) {
      const gx = mx + ((lon + 180) / 360) * mw;
      ctx.beginPath();
      ctx.moveTo(gx, my);
      ctx.lineTo(gx, my + mh);
      ctx.stroke();
    }
    for (let lat = -60; lat <= 60; lat += 30) {
      const gy = my + ((90 - lat) / 180) * mh;
      ctx.beginPath();
      ctx.moveTo(mx, gy);
      ctx.lineTo(mx + mw, gy);
      ctx.stroke();
    }

    // Highlighted Equator and Prime Meridian
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
    ctx.beginPath();
    ctx.moveTo(mx, my + mh * 0.5);
    ctx.lineTo(mx + mw, my + mh * 0.5);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.18)';
    ctx.beginPath();
    ctx.moveTo(mx + mw * 0.5, my);
    ctx.lineTo(mx + mw * 0.5, my + mh);
    ctx.stroke();

    // Subtle coordinate ticks
    ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('EQ 0°', mx + 6, my + mh * 0.5 - 4);
    ctx.fillText('60°N', mx + 6, my + (30 / 180) * mh - 4);
    ctx.fillText('60°S', mx + 6, my + (150 / 180) * mh - 4);
    ctx.fillText('0°', mx + mw * 0.5 + 4, my + mh - 6);

    // Ground tracks (only when selected object passes current filter)
    if (this.isSelectedVisible()) {
      this.drawTrackSegments(ctx, this.nominalSegments, 'rgba(56, 189, 248, 0.85)', 1.6);
      this.drawTrackSegments(ctx, this.secondarySegments, 'rgba(244, 63, 94, 0.78)', 1.5);
      this.drawTrackSegments(ctx, this.camSegments, 'rgba(16, 185, 129, 0.95)', 2.0, [6, 4]);
    }

    // Deorbit trajectory and Point Nemo reference marker (only when selected object passes current filter)
    const deorbitActive =
      this.isSelectedVisible() &&
      (this.deorbitSegments.length > 0 || this.reentryUv !== null);
    if (deorbitActive) {
      this.drawTrackSegments(ctx, this.deorbitSegments, 'rgba(249, 115, 22, 0.95)', 2.0, [5, 3]);

      const nx = mx + this.pointNemoUv[0] * mw;
      const ny = my + this.pointNemoUv[1] * mh;
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(nx, ny, 5.5, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.arc(nx, ny, 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(125, 211, 252, 0.85)';
      ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText('POINT NEMO', nx + 8, ny + 3);
      ctx.restore();
    }

    // Satellites from Transferable Float32Array
    if (this.latestPositions) {
      const pos = this.latestPositions;
      const count = Math.min(this.items.length, Math.floor(pos.length / 3));
      let selectedPt: [number, number] | null = null;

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
        const [u, v] = sceneToMap2dUv([x, y, z]);
        const sx = mx + u * mw;
        const sy = my + v * mh;

        if (i === this.selectedIndex) {
          selectedPt = [sx, sy];
          continue;
        }

        const item = this.items[i]!;
        ctx.fillStyle = orbitRegimeToCssColor(item.orbitRegime, item.isAlert);
        const radius = item.isAlert ? 3.2 : 1.8;
        ctx.beginPath();
        ctx.arc(sx, sy, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw selected satellite on top with tactical reticle
      if (selectedPt) {
        const [sx, sy] = selectedPt;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(56, 189, 248, 0.95)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, 8.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Breakup debris fragments from Transferable Float32Array
    if (this.debrisPositions && this.debrisCount > 0) {
      const dPos = this.debrisPositions;
      const dLimit = Math.min(this.debrisCount, Math.floor(dPos.length / 3));
      ctx.fillStyle = 'rgba(251, 146, 60, 0.9)';
      for (let i = 0; i < dLimit; i += 1) {
        const dx = dPos[i * 3]!;
        const dy = dPos[i * 3 + 1]!;
        const dz = dPos[i * 3 + 2]!;
        if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) {
          continue;
        }
        const [u, v] = sceneToMap2dUv([dx, dy, dz]);
        ctx.beginPath();
        ctx.arc(mx + u * mw, my + v * mh, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Pulsing reentry interface marker
    if (this.reentryUv && this.isSelectedVisible()) {
      const rx = mx + this.reentryUv[0] * mw;
      const ry = my + this.reentryUv[1] * mh;
      const phase = (performance.now() * 0.0014) % 1;

      ctx.strokeStyle = `rgba(251, 146, 60, ${(1 - phase) * 0.9})`;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(rx, ry, 5 + phase * 11, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(rx, ry, 3.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Pulsing TCA marker
    if (this.tcaUv && this.isSelectedVisible()) {
      const tx = mx + this.tcaUv[0] * mw;
      const ty = my + this.tcaUv[1] * mh;
      const phase = ((performance.now() * 0.0014) % 1);

      ctx.strokeStyle = `rgba(251, 113, 133, ${(1 - phase) * 0.9})`;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(tx, ty, 5 + phase * 12, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#f43f5e';
      ctx.beginPath();
      ctx.arc(tx, ty, 3.8, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();

    // Subtle tactical border around the 2:1 map projection
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(mx + 0.5, my + 0.5, mw - 1, mh - 1);

    ctx.restore();
  };

  public setVisible(visible: boolean): void {
    if (this.visible === visible) {
      return;
    }
    this.visible = visible;
    if (visible) {
      this.updateSize();
      if (this.rafId === null && !this.disposed) {
        this.rafId = window.requestAnimationFrame(this.renderFrame);
      }
    } else if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public setEpochMs(epochMs: number): void {
    this.epochMs = epochMs;
  }

  public setCatalogMetadata(items: SatelliteCloudItemMeta[]): void {
    this.items = items;
  }

  public updatePositions(positions: Float32Array): void {
    this.latestPositions = positions;
  }

  public updateDebrisPositions(positions: Float32Array | null, count: number): void {
    if (!positions || count <= 0) {
      this.clearDebris();
      return;
    }
    this.debrisPositions = positions;
    this.debrisCount = count;
  }

  public clearDebris(): void {
    this.debrisPositions = null;
    this.debrisCount = 0;
  }

  public setOrbitFilter(filter: OrbitRegimeFilter, searchQuery: string = ''): void {
    this.activeFilter = filter;
    this.searchQuery = searchQuery.trim().toLowerCase();
  }

  public setSelectedIndex(index: number | null): void {
    this.selectedIndex = index;
  }

  public setOrbitPath(
    orbitScene: Float32Array,
    groundTrack: readonly GroundTrackPoint[],
  ): void {
    this.nominalSegments =
      groundTrack.length >= 2
        ? segmentGeodeticTrack2D(groundTrack)
        : segmentSceneTrack2D(orbitScene);
  }

  public setSecondaryOrbit(orbitScene: Float32Array | null): void {
    this.secondarySegments = orbitScene ? segmentSceneTrack2D(orbitScene) : [];
  }

  public setTcaMarker(tcaPositionScene: Vec3 | null): void {
    this.tcaUv = tcaPositionScene ? sceneToMap2dUv(tcaPositionScene) : null;
  }

  public setCamTrajectory(trajectoryScene: Float32Array | null): void {
    this.camSegments = trajectoryScene ? segmentSceneTrack2D(trajectoryScene) : [];
  }

  public setDeorbitTrajectory(
    trajectoryScene: Float32Array | null,
    reentryScenePosition: [number, number, number] | null,
  ): void {
    this.deorbitSegments = trajectoryScene ? segmentSceneTrack2D(trajectoryScene) : [];
    this.reentryUv =
      reentryScenePosition &&
      Number.isFinite(reentryScenePosition[0]) &&
      Number.isFinite(reentryScenePosition[1]) &&
      Number.isFinite(reentryScenePosition[2])
        ? sceneToMap2dUv(reentryScenePosition)
        : null;
  }

  public clearDeorbitTrajectory(): void {
    this.deorbitSegments = [];
    this.reentryUv = null;
  }

  public clearOrbitPath(): void {
    this.nominalSegments = [];
    this.secondarySegments = [];
    this.camSegments = [];
    this.clearDeorbitTrajectory();
    this.tcaUv = null;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.visible = false;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    if (this.canvas.parentNode === this.container) {
      this.container.removeChild(this.canvas);
    }
  }
}
