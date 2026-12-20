import {
  ORBIT_REGIME_FILTERS,
  formatUtcClock,
  type OrbitRegimeFilter,
  type TimeWarpFactor,
} from '../state/shellConstants';

export type ViewProjectionMode = '3D' | '2D';

interface TopBarProps {
  activeFilter: OrbitRegimeFilter;
  onFilterChange: (filter: OrbitRegimeFilter) => void;
  viewMode: ViewProjectionMode;
  onViewModeChange: (mode: ViewProjectionMode) => void;
  conflictArmed: boolean;
  onConflictScenarioClick: () => void;
  simEpochMs: number;
  isPlaying: boolean;
  timeWarp: TimeWarpFactor;
}

export function TopBar({
  activeFilter,
  onFilterChange,
  viewMode,
  onViewModeChange,
  conflictArmed,
  onConflictScenarioClick,
  simEpochMs,
  isPlaying,
  timeWarp,
}: TopBarProps) {
  const utcText = formatUtcClock(new Date(simEpochMs));
  const modeLabel = !isPlaying
    ? 'PAUSED'
    : timeWarp === 1
      ? 'LIVE'
      : `SIM ${timeWarp}x`;

  const badgeTone = !isPlaying
    ? 'border-slate-500/40 bg-slate-900/60 text-slate-300'
    : timeWarp === 1
      ? 'border-emerald-500/30 bg-emerald-950/40 text-emerald-300'
      : 'border-sky-500/35 bg-sky-950/40 text-sky-300';

  const dotTone = !isPlaying
    ? 'bg-slate-400'
    : timeWarp === 1
      ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
      : 'bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.9)]';

  return (
    <header className="hud-panel pointer-events-auto flex max-w-full flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 sm:gap-3 sm:px-4 sm:py-2.5">
      <div className="flex flex-wrap items-center gap-2 sm:gap-4">
        <div className="flex items-center gap-2.5">
          <svg
            aria-hidden="true"
            className="h-7 w-7 text-cyan-400"
            viewBox="0 0 32 32"
            fill="none"
          >
            <circle
              cx="16"
              cy="16"
              r="12"
              stroke="currentColor"
              strokeOpacity="0.35"
              strokeWidth="1.5"
            />
            <ellipse
              cx="16"
              cy="16"
              rx="13.5"
              ry="5.5"
              transform="rotate(-24 16 16)"
              stroke="currentColor"
              strokeWidth="1.75"
            />
            <circle cx="16" cy="16" r="2.75" fill="currentColor" />
            <circle cx="25.5" cy="11.5" r="2" fill="#38bdf8" />
          </svg>
          <span className="text-lg font-semibold tracking-tight text-slate-50">
            KesslrOps
          </span>
        </div>

        <nav
          aria-label="Orbit regime filters"
          className="flex items-center gap-1 rounded-lg border border-slate-700/60 bg-slate-950/60 p-1"
        >
          {ORBIT_REGIME_FILTERS.map((regime) => {
            const isActive = activeFilter === regime;
            return (
              <button
                key={regime}
                type="button"
                onClick={() => onFilterChange(regime)}
                aria-pressed={isActive}
                className={`rounded-md px-3 py-1 text-xs font-semibold tracking-wider transition ${
                  isActive
                    ? 'bg-sky-500 text-slate-950 shadow-[0_0_12px_rgba(56,189,248,0.45)]'
                    : 'text-slate-300 hover:bg-slate-800/80 hover:text-slate-100'
                }`}
              >
                {regime}
              </button>
            );
          })}
        </nav>

        <div
          role="group"
          aria-label="Projection mode"
          className="flex items-center gap-1 rounded-lg border border-slate-700/60 bg-slate-950/60 p-1"
        >
          {(['3D', '2D'] as const).map((mode) => {
            const isActive = viewMode === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => onViewModeChange(mode)}
                aria-pressed={isActive}
                className={`font-mono-tabular rounded-md px-2.5 py-1 text-xs font-semibold tracking-wider transition ${
                  isActive
                    ? 'bg-cyan-400 text-slate-950 shadow-[0_0_12px_rgba(34,211,238,0.45)]'
                    : 'text-slate-300 hover:bg-slate-800/80 hover:text-slate-100'
                }`}
              >
                {mode}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <div
          data-testid="utc-clock"
          className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium ${badgeTone}`}
        >
          <span className={`h-2 w-2 rounded-full ${dotTone}`} />
          <span className="font-mono-tabular tracking-wide">
            {modeLabel} · UTC {utcText}
          </span>
        </div>

        <button
          type="button"
          onClick={onConflictScenarioClick}
          aria-pressed={conflictArmed}
          className={`rounded-lg border px-3.5 py-1.5 text-xs font-semibold tracking-wide transition ${
            conflictArmed
              ? 'border-rose-400 bg-rose-500/25 text-rose-200 shadow-[0_0_14px_rgba(244,63,94,0.4)]'
              : 'border-amber-500/60 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
          }`}
        >
          {conflictArmed ? 'Conflict Active' : 'Conflict Scenario'}
        </button>
      </div>
    </header>
  );
}
