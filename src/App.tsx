import { useEffect, useRef, useState } from 'react';
import {
  loadCatalogSnapshot,
  type CatalogObject,
} from './data/catalogLoader';
import { GlobeScene } from './scene/GlobeScene';
import {
  SHELL_PREVIEW_ALERTS,
  type OrbitRegimeFilter,
  type PreviewConjunctionItem,
  type TimeWarpFactor,
} from './state/shellConstants';
import { AlertStrip } from './ui/AlertStrip';
import { InspectorPanel } from './ui/InspectorPanel';
import { TimelineBar } from './ui/TimelineBar';
import { TopBar } from './ui/TopBar';
import { OrbitWorkerClient } from './workers/orbitClient';

const ISS_NORAD_ID = 25544;

export function App() {
  const [activeFilter, setActiveFilter] = useState<OrbitRegimeFilter>('ALL');
  const [conflictArmed, setConflictArmed] = useState(false);
  const [selectedAlert, setSelectedAlert] = useState<PreviewConjunctionItem>(
    SHELL_PREVIEW_ALERTS[0],
  );
  const [isPlaying, setIsPlaying] = useState(true);
  const [timeWarp, setTimeWarp] = useState<TimeWarpFactor>(10);
  const [progressHours, setProgressHours] = useState(6.75);

  const [catalogObjects, setCatalogObjects] = useState<CatalogObject[]>([]);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<GlobeScene | null>(null);
  const workerRef = useRef<OrbitWorkerClient | null>(null);
  const simEpochRef = useRef<number>(Date.now());

  const selectedObject =
    selectedIndex !== null ? (catalogObjects[selectedIndex] ?? null) : null;

  // Initialize Three.js GlobeScene, Web Worker, and real CelesTrak snapshot
  useEffect(() => {
    const container = viewportRef.current;
    if (!container) {
      return undefined;
    }

    let cancelled = false;
    const globe = new GlobeScene({
      container,
      onSelectIndex: (idx) => {
        setSelectedIndex(idx);
      },
    });
    sceneRef.current = globe;

    if (!globe.isWebGLAvailable()) {
      setWebglUnavailable(true);
    }

    const client = new OrbitWorkerClient();
    workerRef.current = client;

    let intervalId: number | null = null;
    let inFlight = false;

    const propagateTick = async () => {
      if (cancelled || inFlight) {
        return;
      }
      inFlight = true;
      try {
        const epochMs = Date.now();
        simEpochRef.current = epochMs;
        globe.setEpochMs(epochMs);
        const res = await client.propagateSnapshot(epochMs);
        if (!cancelled) {
          globe.updatePositions(res.positions);
        }
      } catch {
        // Ignore transient worker errors on teardown
      } finally {
        inFlight = false;
      }
    };

    void (async () => {
      try {
        const snapshot = await loadCatalogSnapshot();
        if (cancelled) {
          return;
        }
        setCatalogObjects(snapshot.objects);

        globe.setCatalogMetadata(
          snapshot.objects.map((obj) => ({
            id: String(obj.noradId),
            name: obj.name,
            orbitRegime: obj.orbitRegime,
          })),
        );

        await client.initCatalog(snapshot.objects.map((obj) => obj.omm));
        if (cancelled) {
          return;
        }

        // Pre-select ISS (25544) on load
        const issIdx = snapshot.objects.findIndex((obj) => obj.noradId === ISS_NORAD_ID);
        if (issIdx >= 0) {
          setSelectedIndex(issIdx);
        }

        await propagateTick();
        if (!cancelled) {
          intervalId = window.setInterval(() => {
            void propagateTick();
          }, 1000);
        }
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
      if (intervalId !== null) {
        window.clearInterval(intervalId);
      }
      client.dispose();
      workerRef.current = null;
      globe.dispose();
      sceneRef.current = null;
    };
  }, []);

  // Sync TopBar orbit filter to SatelliteCloud
  useEffect(() => {
    sceneRef.current?.setOrbitFilter(activeFilter);
  }, [activeFilter]);

  // Sync selected satellite highlight, 3D orbit line, and ground track
  useEffect(() => {
    const globe = sceneRef.current;
    const client = workerRef.current;
    if (!globe) {
      return undefined;
    }

    globe.setSelectedIndex(selectedIndex);

    if (selectedIndex === null || !selectedObject || !client) {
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
          onConflictScenarioClick={() => setConflictArmed((prev) => !prev)}
        />

        <div className="flex min-h-0 flex-1 items-start justify-between gap-4 overflow-y-auto py-1">
          <AlertStrip
            selectedId={selectedAlert.id}
            onSelect={setSelectedAlert}
          />
          <InspectorPanel
            selectedAlert={selectedAlert}
            selectedObject={selectedObject}
          />
        </div>

        <TimelineBar
          isPlaying={isPlaying}
          onTogglePlay={() => setIsPlaying((prev) => !prev)}
          timeWarp={timeWarp}
          onTimeWarpChange={setTimeWarp}
          progressHours={progressHours}
          onProgressChange={setProgressHours}
        />
      </div>
    </div>
  );
}

export default App;
