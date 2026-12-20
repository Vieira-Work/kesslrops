import { useCallback, useEffect, useRef, useState } from 'react';
import type { ConjunctionAlert } from './astro/conjunction';
import { ecefToSceneNormalized, eciToEcef } from './astro/coordinates';
import type { Vec3 } from './astro/sgp4';
import {
  loadCatalogSnapshot,
  type CatalogObject,
} from './data/catalogLoader';
import {
  CONFLICT_DEBRIS_ID,
  CONFLICT_DEBRIS_NAME,
  CONFLICT_PRIMARY_ID,
  CONFLICT_PRIMARY_NORAD_ID,
  createConflictScenario,
} from './data/conflictScenario';
import { GlobeScene } from './scene/GlobeScene';
import type { SatelliteCloudItemMeta } from './scene/SatelliteCloud';
import {
  getAlertKey,
  type OrbitRegimeFilter,
  type TimeWarpFactor,
} from './state/shellConstants';
import { AlertStrip } from './ui/AlertStrip';
import {
  InspectorPanel,
  type BurnTimingOption,
  type CamSimulationSummary,
} from './ui/InspectorPanel';
import { TimelineBar } from './ui/TimelineBar';
import { TopBar } from './ui/TopBar';
import { OrbitWorkerClient } from './workers/orbitClient';

const HORIZON_HOURS = 24;
const HORIZON_MS = HORIZON_HOURS * 3600 * 1000;
const DEFAULT_CAM_DV_RTN: Vec3 = [0, 3.5, 0];

function computeBurnEpochMs(
  alert: ConjunctionAlert,
  timing: BurnTimingOption,
  simEpochMs: number,
  baseEpochMs: number,
): number {
  if (timing === 't-30m') {
    return alert.tcaMs - 30 * 60 * 1000;
  }
  if (timing === 't-15m') {
    return alert.tcaMs - 15 * 60 * 1000;
  }
  // 'now': use live simEpochMs if still at least 1 minute before TCA, otherwise fall back to T-45m/baseEpoch
  if (simEpochMs < alert.tcaMs - 60 * 1000) {
    return simEpochMs;
  }
  return Math.max(baseEpochMs, alert.tcaMs - 45 * 60 * 1000);
}

function buildCloudMetadata(
  objects: readonly CatalogObject[],
  includeConflictDebris: boolean,
): SatelliteCloudItemMeta[] {
  const list: SatelliteCloudItemMeta[] = objects.map((obj) => ({
    id: String(obj.noradId),
    name: obj.name,
    orbitRegime: obj.orbitRegime,
  }));
  if (includeConflictDebris) {
    list.push({
      id: CONFLICT_DEBRIS_ID,
      name: CONFLICT_DEBRIS_NAME,
      orbitRegime: 'LEO',
      isAlert: true,
    });
  }
  return list;
}

export function App() {
  const [activeFilter, setActiveFilter] = useState<OrbitRegimeFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [conflictArmed, setConflictArmed] = useState(false);

  const [isPlaying, setIsPlaying] = useState(true);
  const [timeWarp, setTimeWarp] = useState<TimeWarpFactor>(1);
  const [baseEpochMs, setBaseEpochMs] = useState<number>(() => Date.now());
  const [simEpochMs, setSimEpochMs] = useState<number>(() => baseEpochMs);

  const [catalogObjects, setCatalogObjects] = useState<CatalogObject[]>([]);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [alerts, setAlerts] = useState<ConjunctionAlert[]>([]);
  const [selectedAlert, setSelectedAlert] = useState<ConjunctionAlert | null>(null);
  const [stcaLoading, setStcaLoading] = useState(false);
  const [stcaComputeMs, setStcaComputeMs] = useState<number | null>(null);

  const [dvRtnMps, setDvRtnMps] = useState<Vec3>(DEFAULT_CAM_DV_RTN);
  const [burnTiming, setBurnTiming] = useState<BurnTimingOption>('now');
  const [camActive, setCamActive] = useState(false);
  const [camLoading, setCamLoading] = useState(false);
  const [camResult, setCamResult] = useState<CamSimulationSummary | null>(null);
  const [camError, setCamError] = useState<string | null>(null);

  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<GlobeScene | null>(null);
  const workerRef = useRef<OrbitWorkerClient | null>(null);
  const catalogReadyRef = useRef(false);
  const catalogObjectsRef = useRef<CatalogObject[]>([]);
  const simEpochRef = useRef<number>(simEpochMs);
  const baseEpochRef = useRef<number>(baseEpochMs);
  const isPlayingRef = useRef<boolean>(isPlaying);
  const timeWarpRef = useRef<TimeWarpFactor>(timeWarp);
  const stcaRunSeqRef = useRef<number>(0);
  const camRunSeqRef = useRef<number>(0);
  const skipNextCamDebounceRef = useRef<boolean>(false);

  isPlayingRef.current = isPlaying;
  timeWarpRef.current = timeWarp;
  baseEpochRef.current = baseEpochMs;
  catalogObjectsRef.current = catalogObjects;

  const progressHours = Math.min(
    HORIZON_HOURS,
    Math.max(0, (simEpochMs - baseEpochMs) / (3600 * 1000)),
  );

  const selectedObject =
    selectedIndex !== null ? (catalogObjects[selectedIndex] ?? null) : null;

  const runStcaScreening = useCallback(
    async (
      epochMs: number,
      mode: 'all-on-all' | 'target',
      targetId?: string,
      autoSelectTopAlert: boolean = false,
    ) => {
      const client = workerRef.current;
      if (!client || !catalogReadyRef.current) {
        return;
      }
      const seq = stcaRunSeqRef.current + 1;
      stcaRunSeqRef.current = seq;
      setStcaLoading(true);

      try {
        const res = await client.runStca({
          epochMs,
          horizonHours: HORIZON_HOURS,
          mode,
          targetId,
          thresholdsKm: { red: 5, amber: 25 },
          maxAlerts: 40,
        });
        if (stcaRunSeqRef.current !== seq) {
          return;
        }
        setAlerts(res.alerts);
        setStcaComputeMs(res.computeMs);

        if (autoSelectTopAlert && res.alerts.length > 0) {
          const top =
            res.alerts.find((a) => a.secondaryId === CONFLICT_DEBRIS_ID) ??
            res.alerts[0]!;
          setSelectedAlert(top);
          const primaryIdx = catalogObjectsRef.current.findIndex(
            (o) => String(o.noradId) === top.primaryId,
          );
          if (primaryIdx >= 0) {
            setSelectedIndex(primaryIdx);
          }
        }
      } catch {
        // Ignore if worker disposed
      } finally {
        if (stcaRunSeqRef.current === seq) {
          setStcaLoading(false);
        }
      }
    },
    [],
  );

  // Initialize Three.js GlobeScene, Web Worker, real snapshot, and time-warp propagation loop
  useEffect(() => {
    const container = viewportRef.current;
    if (!container) {
      return undefined;
    }

    let cancelled = false;
    const globe = new GlobeScene({
      container,
      onSelectIndex: (idx) => {
        if (idx !== null && idx < catalogObjectsRef.current.length) {
          setSelectedIndex(idx);
        }
      },
    });
    sceneRef.current = globe;

    if (!globe.isWebGLAvailable()) {
      setWebglUnavailable(true);
    }

    const client = new OrbitWorkerClient();
    workerRef.current = client;

    let rafId: number | null = null;
    let lastFrameMs = performance.now();
    let lastUiSyncMs = lastFrameMs;
    let lastPropagatedEpochMs = Number.NaN;
    let inFlight = false;

    const dispatchPropagate = (epochMs: number) => {
      if (cancelled || inFlight || !catalogReadyRef.current) {
        return;
      }
      inFlight = true;
      lastPropagatedEpochMs = epochMs;
      globe.setEpochMs(epochMs);
      void client
        .propagateSnapshot(epochMs)
        .then((res) => {
          if (!cancelled) {
            globe.updatePositions(res.positions);
          }
        })
        .catch(() => {
          // Ignore transient errors on teardown
        })
        .finally(() => {
          inFlight = false;
        });
    };

    const tick = (nowPerf: number) => {
      if (cancelled) {
        return;
      }
      const deltaRealMs = Math.min(100, Math.max(0, nowPerf - lastFrameMs));
      lastFrameMs = nowPerf;

      if (isPlayingRef.current) {
        const nextEpoch = simEpochRef.current + deltaRealMs * timeWarpRef.current;
        const maxEpoch = baseEpochRef.current + HORIZON_MS;
        simEpochRef.current = nextEpoch > maxEpoch ? baseEpochRef.current : nextEpoch;
      }

      if (
        catalogReadyRef.current &&
        !inFlight &&
        (Number.isNaN(lastPropagatedEpochMs) ||
          Math.abs(simEpochRef.current - lastPropagatedEpochMs) >= 150)
      ) {
        dispatchPropagate(simEpochRef.current);
      }

      // Sync React HUD clock/scrubber at ~10 Hz
      if (nowPerf - lastUiSyncMs >= 100) {
        lastUiSyncMs = nowPerf;
        setSimEpochMs(simEpochRef.current);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    void (async () => {
      try {
        const snapshot = await loadCatalogSnapshot();
        if (cancelled) {
          return;
        }
        setCatalogObjects(snapshot.objects);
        catalogObjectsRef.current = snapshot.objects;

        globe.setCatalogMetadata(buildCloudMetadata(snapshot.objects, false));

        await client.initCatalog(snapshot.objects.map((obj) => obj.omm));
        if (cancelled) {
          return;
        }

        catalogReadyRef.current = true;

        const issIdx = snapshot.objects.findIndex(
          (obj) => obj.noradId === CONFLICT_PRIMARY_NORAD_ID,
        );
        if (issIdx >= 0) {
          setSelectedIndex(issIdx);
        }

        dispatchPropagate(simEpochRef.current);
        void runStcaScreening(baseEpochRef.current, 'all-on-all', undefined, false);
      } catch (error) {
        if (!cancelled) {
          setCatalogError(
            error instanceof Error ? error.message : 'Failed to load orbital catalog',
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      catalogReadyRef.current = false;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      client.dispose();
      workerRef.current = null;
      globe.dispose();
      sceneRef.current = null;
    };
  }, [runStcaScreening]);

  // Sync TopBar orbit filter + AlertStrip search query to SatelliteCloud & OrbitLines
  useEffect(() => {
    sceneRef.current?.setOrbitFilter(activeFilter, searchQuery);
  }, [activeFilter, searchQuery]);

  // Sync selected satellite highlight, 3D orbit line, and ground track
  useEffect(() => {
    const globe = sceneRef.current;
    const client = workerRef.current;
    if (!globe) {
      return undefined;
    }

    globe.setSelectedIndex(selectedIndex);

    if (selectedIndex === null || !selectedObject || !client || !catalogReadyRef.current) {
      globe.clearOrbitPath();
      return undefined;
    }

    let cancelled = false;
    void (async () => {
      try {
        const orbit = await client.getOrbitPath({
          objectId: String(selectedObject.noradId),
          epochMs: simEpochRef.current,
          durationMinutes: Math.min(Math.max(selectedObject.periodMinutes, 90), 360),
          stepSeconds: 45,
        });
        if (!cancelled) {
          globe.setOrbitPath(orbit.orbitScene, orbit.groundTrack);
        }
      } catch {
        // Ignore if selection changed or worker disposed
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedIndex, selectedObject]);

  // Sync selected conjunction alert secondary orbit + pulsing TCA marker
  useEffect(() => {
    const globe = sceneRef.current;
    const client = workerRef.current;
    if (!globe) {
      return undefined;
    }

    if (!selectedAlert || !client || !catalogReadyRef.current) {
      globe.setSecondaryOrbit(null);
      globe.setTcaMarker(null);
      return undefined;
    }

    const tcaEcef = eciToEcef(selectedAlert.primaryPositionKm, selectedAlert.tcaMs);
    globe.setTcaMarker(ecefToSceneNormalized(tcaEcef));

    let cancelled = false;
    void (async () => {
      try {
        const secOrbit = await client.getOrbitPath({
          objectId: selectedAlert.secondaryId,
          epochMs: simEpochRef.current,
          durationMinutes: 100,
          stepSeconds: 45,
        });
        if (!cancelled) {
          globe.setSecondaryOrbit(secOrbit.orbitScene);
        }
      } catch {
        if (!cancelled) {
          globe.setSecondaryOrbit(null);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedAlert]);

  const clearCamState = useCallback((resetInputs: boolean = false) => {
    camRunSeqRef.current += 1;
    setCamActive(false);
    setCamLoading(false);
    setCamResult(null);
    setCamError(null);
    if (resetInputs) {
      setDvRtnMps(DEFAULT_CAM_DV_RTN);
      setBurnTiming('now');
    }
    sceneRef.current?.setCamTrajectory(null);
  }, []);

  const executeCamSimulation = useCallback(
    async (
      alert: ConjunctionAlert,
      dv: Vec3,
      timing: BurnTimingOption,
    ) => {
      const client = workerRef.current;
      const globe = sceneRef.current;
      if (!client || !globe || !catalogReadyRef.current) {
        return;
      }

      const seq = camRunSeqRef.current + 1;
      camRunSeqRef.current = seq;
      setCamLoading(true);
      setCamError(null);

      try {
        const burnEpochMs = computeBurnEpochMs(
          alert,
          timing,
          simEpochRef.current,
          baseEpochRef.current,
        );
        const leadHours = Math.max(0.25, (alert.tcaMs - burnEpochMs) / 3_600_000);
        const horizonHours = Math.max(1.8, Math.min(24, leadHours + 1.0));

        const res = await client.simulateCam({
          targetId: alert.primaryId,
          secondaryId: alert.secondaryId,
          burnEpochMs,
          dvRtnMps: dv,
          horizonHours,
          stepSeconds: 15,
          thresholdsKm: { red: 5, amber: 25 },
        });
        if (camRunSeqRef.current !== seq) {
          return;
        }
        setCamResult({
          newMissDistanceKm: res.newMissDistanceKm,
          newTcaMs: res.newTcaMs,
          newSeverity: res.newSeverity,
          computeMs: res.computeMs,
        });
        globe.setCamTrajectory(res.trajectoryScene);
      } catch (error) {
        if (camRunSeqRef.current === seq) {
          setCamError(
            error instanceof Error ? error.message : 'CAM simulation failed',
          );
          globe.setCamTrajectory(null);
        }
      } finally {
        if (camRunSeqRef.current === seq) {
          setCamLoading(false);
        }
      }
    },
    [],
  );

  // Live debounced recalculation when CAM is already active and user drags RTN sliders or changes burn timing
  useEffect(() => {
    if (!camActive || !selectedAlert) {
      return undefined;
    }
    if (skipNextCamDebounceRef.current) {
      skipNextCamDebounceRef.current = false;
      return undefined;
    }
    const timer = window.setTimeout(() => {
      void executeCamSimulation(selectedAlert, dvRtnMps, burnTiming);
    }, 120);
    return () => {
      window.clearTimeout(timer);
    };
  }, [camActive, selectedAlert, dvRtnMps, burnTiming, executeCamSimulation]);

  const handleSimulateCam = useCallback(() => {
    if (!selectedAlert) {
      return;
    }
    skipNextCamDebounceRef.current = !camActive;
    setCamActive(true);
    void executeCamSimulation(selectedAlert, dvRtnMps, burnTiming);
  }, [camActive, selectedAlert, dvRtnMps, burnTiming, executeCamSimulation]);

  const handleResetCam = useCallback(() => {
    clearCamState(true);
  }, [clearCamState]);

  const handleProgressChange = useCallback((hours: number) => {
    const clamped = Math.min(HORIZON_HOURS, Math.max(0, hours));
    const nextEpoch = baseEpochRef.current + clamped * 3600 * 1000;
    simEpochRef.current = nextEpoch;
    setSimEpochMs(nextEpoch);
  }, []);

  const handleSelectAlert = useCallback(
    (alert: ConjunctionAlert) => {
      clearCamState(false);
      setSelectedAlert(alert);
      const primaryIdx = catalogObjectsRef.current.findIndex(
        (obj) => String(obj.noradId) === alert.primaryId,
      );
      if (primaryIdx >= 0) {
        setSelectedIndex(primaryIdx);
      }
    },
    [clearCamState],
  );

  const handleConflictScenarioToggle = useCallback(async () => {
    const client = workerRef.current;
    const globe = sceneRef.current;
    if (!client || !globe || !catalogReadyRef.current) {
      return;
    }

    if (conflictArmed) {
      clearCamState(true);
      setConflictArmed(false);
      setSelectedAlert(null);
      globe.setSecondaryOrbit(null);
      globe.setTcaMarker(null);
      globe.setCatalogMetadata(buildCloudMetadata(catalogObjectsRef.current, false));
      await client.setSyntheticObjects([]);
      await runStcaScreening(baseEpochRef.current, 'all-on-all', undefined, false);
      return;
    }

    const iss = catalogObjectsRef.current.find(
      (obj) => obj.noradId === CONFLICT_PRIMARY_NORAD_ID,
    );
    if (!iss) {
      return;
    }

    clearCamState(true);
    const t0 = Date.now();
    baseEpochRef.current = t0;
    simEpochRef.current = t0;
    setBaseEpochMs(t0);
    setSimEpochMs(t0);
    setIsPlaying(true);
    setActiveFilter('ALL');
    setSearchQuery('');

    const scenario = createConflictScenario(iss.omm, t0);
    globe.setCatalogMetadata(buildCloudMetadata(catalogObjectsRef.current, true));
    await client.setSyntheticObjects([scenario.syntheticObject]);
    setConflictArmed(true);

    // Propagate immediately so the red synthetic debris appears on the globe right away
    const snap = await client.propagateSnapshot(t0);
    globe.setEpochMs(t0);
    globe.updatePositions(snap.positions);

    await runStcaScreening(t0, 'target', CONFLICT_PRIMARY_ID, true);
  }, [clearCamState, conflictArmed, runStcaScreening]);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#070B14] text-slate-100">
      {/* 3D Globe Viewport Canvas */}
      <main
        id="globe-viewport"
        aria-label="3D orbital globe viewport"
        className="absolute inset-0 bg-[#070B14]"
      >
        <div ref={viewportRef} className="h-full w-full" />

        {webglUnavailable && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#070B14]/90 p-6 text-center">
            <div className="hud-panel max-w-md rounded-2xl p-5">
              <p className="font-mono-tabular text-xs font-semibold tracking-[0.18em] text-amber-300 uppercase">
                WebGL Unavailable
              </p>
              <p className="mt-2 text-xs text-slate-300">
                3D orbital rendering requires WebGL. Catalog telemetry and HUD panels remain active.
              </p>
            </div>
          </div>
        )}

        {catalogError && (
          <div className="pointer-events-none absolute bottom-20 left-1/2 -translate-x-1/2 rounded-lg border border-rose-500/40 bg-rose-950/80 px-3 py-1.5 text-xs text-rose-200">
            {catalogError}
          </div>
        )}
      </main>

      {/* Translucent ATC HUD Overlay */}
      <div className="pointer-events-none relative z-10 flex h-full flex-col justify-between gap-3 p-4">
        <TopBar
          activeFilter={activeFilter}
          onFilterChange={setActiveFilter}
          conflictArmed={conflictArmed}
          onConflictScenarioClick={() => void handleConflictScenarioToggle()}
          simEpochMs={simEpochMs}
          isPlaying={isPlaying}
          timeWarp={timeWarp}
        />

        <div className="flex min-h-0 flex-1 items-start justify-between gap-4 overflow-hidden py-1">
          <AlertStrip
            alerts={alerts}
            selectedAlertKey={selectedAlert ? getAlertKey(selectedAlert) : null}
            simEpochMs={simEpochMs}
            stcaLoading={stcaLoading}
            stcaComputeMs={stcaComputeMs}
            searchQuery={searchQuery}
            prioritySecondaryId={conflictArmed ? CONFLICT_DEBRIS_ID : undefined}
            camOverride={
              selectedAlert && camResult
                ? {
                    alertKey: getAlertKey(selectedAlert),
                    newMissDistanceKm: camResult.newMissDistanceKm,
                    newSeverity: camResult.newSeverity,
                  }
                : null
            }
            onSearchChange={setSearchQuery}
            onSelectAlert={handleSelectAlert}
          />
          <InspectorPanel
            selectedAlert={selectedAlert}
            selectedObject={selectedObject}
            dvRtnMps={dvRtnMps}
            burnTiming={burnTiming}
            camActive={camActive}
            camLoading={camLoading}
            camResult={camResult}
            camError={camError}
            onChangeDv={setDvRtnMps}
            onChangeBurnTiming={setBurnTiming}
            onSimulateCam={handleSimulateCam}
            onResetCam={handleResetCam}
          />
        </div>

        <TimelineBar
          isPlaying={isPlaying}
          onTogglePlay={() => setIsPlaying((prev) => !prev)}
          timeWarp={timeWarp}
          onTimeWarpChange={setTimeWarp}
          progressHours={progressHours}
          onProgressChange={handleProgressChange}
          baseEpochMs={baseEpochMs}
          alerts={alerts}
        />
      </div>
    </div>
  );
}

export default App;
