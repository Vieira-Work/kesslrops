import { useState } from 'react';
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

export function App() {
  const [activeFilter, setActiveFilter] = useState<OrbitRegimeFilter>('ALL');
  const [conflictArmed, setConflictArmed] = useState(false);
  const [selectedAlert, setSelectedAlert] = useState<PreviewConjunctionItem>(
    SHELL_PREVIEW_ALERTS[0],
  );
  const [isPlaying, setIsPlaying] = useState(true);
  const [timeWarp, setTimeWarp] = useState<TimeWarpFactor>(10);
  const [progressHours, setProgressHours] = useState(6.75);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#070B14] text-slate-100">
      {/* 3D Globe Viewport Container (Three.js mounts here in T5) */}
      <main
        id="globe-viewport"
        aria-label="3D orbital globe viewport"
        className="absolute inset-0 flex items-center justify-center bg-[radial-gradient(circle_at_center,_rgba(14,165,233,0.12)_0%,_rgba(7,11,20,0.96)_58%,_#070B14_100%)]"
      >
        <div className="pointer-events-none relative flex h-[440px] w-[440px] items-center justify-center">
          <div className="absolute inset-0 rounded-full border border-cyan-400/15" />
          <div className="absolute inset-8 rounded-full border border-dashed border-cyan-400/20" />
          <div className="absolute inset-20 rounded-full border border-sky-400/25 bg-slate-950/60 shadow-[0_0_80px_rgba(14,165,233,0.18)]" />
          <div className="absolute h-px w-[520px] bg-gradient-to-r from-transparent via-cyan-400/20 to-transparent" />
          <div className="absolute h-[520px] w-px bg-gradient-to-b from-transparent via-cyan-400/20 to-transparent" />
          <div className="relative z-10 text-center">
            <p className="font-mono-tabular text-[11px] tracking-[0.22em] text-cyan-300/80 uppercase">
              3D Globe Viewport · {activeFilter}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {conflictArmed
                ? 'Conflict Scenario armed — synthetic conjunction activates in T6'
                : 'Three.js orbital canvas mounts here in T5'}
            </p>
          </div>
        </div>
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
          <InspectorPanel selectedAlert={selectedAlert} />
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
