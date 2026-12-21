import type { AlertSeverity, ConjunctionAlert } from '../astro/conjunction';
import type { Vec3 } from '../astro/sgp4';
import type { CatalogObject } from '../data/catalogLoader';

export type BurnTimingOption = 'now' | 't-30m' | 't-15m';
export type InspectorTab = 'cam' | 'deorbit';

export interface CamSimulationSummary {
  newMissDistanceKm: number;
  newTcaMs: number;
  newSeverity: AlertSeverity;
  computeMs: number;
}

export interface DeorbitSimulationSummary {
  dvRetrogradeMps: number;
  targetPerigeeAltKm: number;
  timeToReentrySec: number;
  reentryEpochMs: number;
  reentryLatDeg: number;
  reentryLonDeg: number;
  reentryAltKm: number;
  distanceToPointNemoKm: number;
  reentered: boolean;
  warning?: string;
  computeMs: number;
}

interface InspectorPanelProps {
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  selectedAlert?: ConjunctionAlert | null;
  selectedObject?: CatalogObject | null;
  dvRtnMps: Vec3;
  burnTiming: BurnTimingOption;
  camActive: boolean;
  camLoading: boolean;
  camResult: CamSimulationSummary | null;
  camError?: string | null;
  deorbitLoading: boolean;
  deorbitResult: DeorbitSimulationSummary | null;
  deorbitError?: string | null;
  onChangeDv: (next: Vec3) => void;
  onChangeBurnTiming: (timing: BurnTimingOption) => void;
  onSimulateCam: () => void;
  onResetCam: () => void;
  onCalculateDeorbit: () => void;
  onClearDeorbit: () => void;
}

const BURN_TIMING_OPTIONS: readonly { id: BurnTimingOption; label: string }[] = [
  { id: 'now', label: 'Now' },
  { id: 't-30m', label: 'T-30m' },
  { id: 't-15m', label: 'T-15m' },
];

const SEVERITY_BADGE: Record<AlertSeverity, { label: string; badge: string; text: string }> = {
  red: {
    label: 'CRITICAL',
    badge: 'border-rose-500/40 bg-rose-500/20 text-rose-300',
    text: 'text-rose-400',
  },
  amber: {
    label: 'WARNING',
    badge: 'border-amber-500/40 bg-amber-500/20 text-amber-300',
    text: 'text-amber-300',
  },
  green: {
    label: 'CLEAR',
    badge: 'border-emerald-500/40 bg-emerald-500/20 text-emerald-300',
    text: 'text-emerald-400',
  },
};

function formatKm(km: number): string {
  return `${km < 10 ? km.toFixed(2) : km.toFixed(1)} km`;
}

function formatDelta(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(2)} m/s`;
}

function formatLatLon(latDeg: number, lonDeg: number): string {
  const latHem = latDeg >= 0 ? 'N' : 'S';
  const lonHem = lonDeg >= 0 ? 'E' : 'W';
  return `${Math.abs(latDeg).toFixed(1)}°${latHem}, ${Math.abs(lonDeg).toFixed(1)}°${lonHem}`;
}

export function InspectorPanel({
  activeTab,
  onTabChange,
  selectedAlert,
  selectedObject,
  dvRtnMps,
  burnTiming,
  camActive,
  camLoading,
  camResult,
  camError,
  deorbitLoading,
  deorbitResult,
  deorbitError,
  onChangeDv,
  onChangeBurnTiming,
  onSimulateCam,
  onResetCam,
  onCalculateDeorbit,
  onClearDeorbit,
}: InspectorPanelProps) {
  const [radial, prograde, normal] = dvRtnMps;
  const deltaVMag = Math.hypot(radial, prograde, normal);

  const effectiveSeverity: AlertSeverity | null = camResult
    ? camResult.newSeverity
    : selectedAlert
      ? selectedAlert.severity
      : null;

  const badgeMeta = effectiveSeverity ? SEVERITY_BADGE[effectiveSeverity] : null;
  const baseTextClass = selectedAlert ? SEVERITY_BADGE[selectedAlert.severity].text : 'text-slate-400';

  return (
    <aside
      aria-label="Evasion maneuver inspector"
      className="hud-panel pointer-events-auto flex w-full max-w-[300px] flex-col gap-3.5 rounded-2xl p-4"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold tracking-[0.14em] text-slate-200">
          EVASION MANEUVER / Δv
        </h2>
        <span className="font-mono-tabular text-[10px] text-slate-400">
          {activeTab === 'cam'
            ? `|Δv| ${deltaVMag.toFixed(2)} m/s`
            : deorbitResult
              ? `-${deorbitResult.dvRetrogradeMps.toFixed(1)} m/s`
              : 'Kármán 100 km'}
        </span>
      </div>

      {/* Mode Tabs: CAM / Δv | Deorbit */}
      <div
        role="tablist"
        aria-label="Inspector mode"
        className="grid grid-cols-2 gap-1 rounded-xl border border-slate-800/80 bg-slate-950/70 p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'cam'}
          onClick={() => onTabChange('cam')}
          className={`rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
            activeTab === 'cam'
              ? 'bg-emerald-500/20 text-emerald-200 shadow-[inset_0_0_0_1px_rgba(16,185,129,0.45)]'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          CAM / Δv
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'deorbit'}
          onClick={() => onTabChange('deorbit')}
          className={`rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
            activeTab === 'deorbit'
              ? 'bg-orange-500/20 text-orange-200 shadow-[inset_0_0_0_1px_rgba(249,115,22,0.45)]'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Deorbit
        </button>
      </div>

      <div className="rounded-xl border border-slate-700/60 bg-slate-950/65 p-3">
        {selectedObject ? (
          <>
            <p className="truncate text-xs font-semibold text-slate-100">
              {selectedObject.name} · {selectedObject.orbitRegime}
            </p>
            <p className="font-mono-tabular mt-1 text-[11px] text-slate-400">
              NORAD {selectedObject.noradId} · Inc: {selectedObject.inclinationDeg.toFixed(2)}°
            </p>
            <p className="font-mono-tabular text-[11px] text-slate-400">
              Alt: {selectedObject.perigeeKm.toFixed(0)}–{selectedObject.apogeeKm.toFixed(0)} km ·{' '}
              {selectedObject.periodMinutes.toFixed(1)} min
            </p>
          </>
        ) : (
          <>
            <p className="text-xs font-semibold text-slate-100">
              {selectedAlert?.primaryName ?? 'Select an orbital object'}
            </p>
            <p className="font-mono-tabular mt-1 text-[11px] text-slate-400">
              Click any satellite or conjunction alert
            </p>
          </>
        )}
      </div>

      {activeTab === 'cam' ? (
        <>
          {/* Burn Epoch Selector */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="text-slate-300">Burn Epoch</span>
              <span className="font-mono-tabular text-slate-400">RTN Frame</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Burn epoch selector">
              {BURN_TIMING_OPTIONS.map((option) => {
                const active = burnTiming === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeBurnTiming(option.id)}
                    className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                      active
                        ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-200'
                        : 'border-slate-700/60 bg-slate-950/60 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* RTN Sliders */}
          <div className="flex flex-col gap-2.5">
            <label className="block">
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="text-slate-300">Prograde / Retro</span>
                <span className="font-mono-tabular font-semibold text-slate-100">
                  {formatDelta(prograde)}
                </span>
              </div>
              <input
                type="range"
                aria-label="Prograde delta-v"
                min={-5}
                max={5}
                step={0.05}
                value={prograde}
                onChange={(event) => onChangeDv([radial, Number(event.target.value), normal])}
                className="h-1.5 w-full cursor-pointer accent-emerald-400"
              />
            </label>

            <label className="block">
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="text-slate-300">Radial</span>
                <span className="font-mono-tabular font-semibold text-slate-100">
                  {formatDelta(radial)}
                </span>
              </div>
              <input
                type="range"
                aria-label="Radial delta-v"
                min={-5}
                max={5}
                step={0.05}
                value={radial}
                onChange={(event) => onChangeDv([Number(event.target.value), prograde, normal])}
                className="h-1.5 w-full cursor-pointer accent-sky-400"
              />
            </label>

            <label className="block">
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="text-slate-300">Normal</span>
                <span className="font-mono-tabular font-semibold text-slate-100">
                  {formatDelta(normal)}
                </span>
              </div>
              <input
                type="range"
                aria-label="Normal delta-v"
                min={-5}
                max={5}
                step={0.05}
                value={normal}
                onChange={(event) => onChangeDv([radial, prograde, Number(event.target.value)])}
                className="h-1.5 w-full cursor-pointer accent-sky-400"
              />
            </label>
          </div>

          {/* Before -> After Feedback Box */}
          <div
            aria-label="Miss distance summary"
            className="rounded-xl border border-slate-700/60 bg-slate-950/65 p-3"
          >
            <p className="truncate text-[11px] text-slate-400">
              {selectedAlert
                ? `Miss distance vs ${selectedAlert.secondaryName}`
                : 'Miss distance'}
            </p>
            <div className="mt-1 flex items-center justify-between gap-2">
              {selectedAlert ? (
                <p className="font-mono-tabular text-sm font-bold">
                  <span className={baseTextClass}>
                    {formatKm(selectedAlert.missDistanceKm)}
                  </span>
                  {camResult && (
                    <>
                      <span className="mx-1.5 text-slate-500">→</span>
                      <span className={SEVERITY_BADGE[camResult.newSeverity].text}>
                        {formatKm(camResult.newMissDistanceKm)}
                      </span>
                    </>
                  )}
                </p>
              ) : (
                <p className="font-mono-tabular text-xs text-slate-400">
                  No active conjunction selected
                </p>
              )}
              {badgeMeta && (
                <span
                  className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold tracking-wider ${badgeMeta.badge}`}
                >
                  {badgeMeta.label}
                </span>
              )}
            </div>
            {selectedAlert && (
              <div className="font-mono-tabular mt-1.5 flex items-center justify-between text-[10px] text-slate-400">
                <span>
                  {camLoading
                    ? 'Propagating RK4+J2…'
                    : camResult
                      ? 'RK4+J2 post-CAM active'
                      : 'Ready for RK4+J2 CAM'}
                </span>
                {camResult && <span>{Math.round(camResult.computeMs)} ms</span>}
              </div>
            )}
            {camError && (
              <p className="mt-1.5 text-[11px] text-rose-300">{camError}</p>
            )}
          </div>

          {/* Actions */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!selectedAlert || camLoading}
              onClick={onSimulateCam}
              className="flex-1 rounded-xl bg-emerald-500 px-3 py-2.5 text-xs font-semibold tracking-wide text-slate-950 shadow-[0_0_18px_rgba(16,185,129,0.35)] transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
            >
              {camLoading ? 'Simulating…' : camActive ? 'Re-simulate Δv' : 'Simulate Δv'}
            </button>
            <button
              type="button"
              onClick={onResetCam}
              className="rounded-xl border border-slate-700/70 bg-slate-900/70 px-3 py-2.5 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-slate-100"
            >
              Reset
            </button>
          </div>
        </>
      ) : (
        <>
          {/* Deorbit Telemetry Card */}
          <div
            aria-label="Deorbit burn summary"
            className="rounded-xl border border-slate-700/60 bg-slate-950/65 p-3"
          >
            {deorbitResult ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">Retrograde Δv</span>
                  <span className="font-mono-tabular font-bold text-orange-300">
                    -{deorbitResult.dvRetrogradeMps.toFixed(1)} m/s
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">Time to Reentry</span>
                  <span className="font-mono-tabular font-semibold text-slate-100">
                    {deorbitResult.reentered
                      ? `${(deorbitResult.timeToReentrySec / 60).toFixed(1)} min`
                      : 'No reentry'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">Reentry @ 100 km</span>
                  <span className="font-mono-tabular font-semibold text-slate-100">
                    {formatLatLon(deorbitResult.reentryLatDeg, deorbitResult.reentryLonDeg)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">Point Nemo Dist</span>
                  <span className="font-mono-tabular font-semibold text-cyan-300">
                    {Math.round(deorbitResult.distanceToPointNemoKm).toLocaleString('en-US')} km
                  </span>
                </div>
                {deorbitResult.warning && (
                  <p className="rounded-lg border border-amber-500/35 bg-amber-950/35 px-2 py-1.5 text-[11px] leading-snug text-amber-200">
                    {deorbitResult.warning}
                  </p>
                )}
                <div className="font-mono-tabular mt-0.5 flex items-center justify-between border-t border-slate-800/80 pt-1.5 text-[10px] text-slate-400">
                  <span>Target perigee {deorbitResult.targetPerigeeAltKm} km</span>
                  <span>{Math.round(deorbitResult.computeMs)} ms</span>
                </div>
              </div>
            ) : (
              <p className="text-xs leading-relaxed text-slate-400">
                Compute an impulsive retrograde burn to lower perigee to 60 km and trace the RK4+J2 descent to the 100 km Kármán interface relative to Point Nemo.
              </p>
            )}
            {deorbitError && (
              <p className="mt-2 text-[11px] text-rose-300">{deorbitError}</p>
            )}
          </div>

          {/* Deorbit Actions */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!selectedObject || deorbitLoading}
              onClick={onCalculateDeorbit}
              className="flex-1 rounded-xl bg-orange-500 px-3 py-2.5 text-xs font-semibold tracking-wide text-slate-950 shadow-[0_0_18px_rgba(249,115,22,0.35)] transition hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
            >
              {deorbitLoading ? 'Calculating…' : 'Calculate Deorbit'}
            </button>
            <button
              type="button"
              disabled={!deorbitResult && !deorbitError}
              onClick={onClearDeorbit}
              className="rounded-xl border border-slate-700/70 bg-slate-900/70 px-3 py-2.5 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Clear
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
