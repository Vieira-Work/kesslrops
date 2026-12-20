import { useState } from 'react';
import type { ConjunctionAlert } from '../astro/conjunction';
import type { CatalogObject } from '../data/catalogLoader';

interface InspectorPanelProps {
  selectedAlert?: ConjunctionAlert | null;
  selectedObject?: CatalogObject | null;
}

export function InspectorPanel({
  selectedAlert,
  selectedObject,
}: InspectorPanelProps) {
  const [prograde, setPrograde] = useState(0.42);
  const [radial, setRadial] = useState(0.0);
  const [normal, setNormal] = useState(0.1);
  const [simulated, setSimulated] = useState(false);

  const baseMissKm = selectedAlert?.missDistanceKm ?? 0;
  const deltaVMag = Math.hypot(prograde, radial, normal);
  const projectedMissKm = selectedAlert
    ? Math.max(baseMissKm, baseMissKm + deltaVMag * 40)
    : 0;
  const isClear = !selectedAlert || projectedMissKm >= 25 || deltaVMag >= 0.35;

  const formatDelta = (value: number) =>
    `${value > 0 ? '+' : ''}${value.toFixed(2)} m/s`;

  return (
    <aside
      aria-label="Evasion maneuver inspector"
      className="hud-panel pointer-events-auto flex w-full max-w-[300px] flex-col gap-4 rounded-2xl p-4"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold tracking-[0.14em] text-slate-200">
          EVASION MANEUVER / Δv
        </h2>
      </div>

      <div className="rounded-xl border border-slate-700/60 bg-slate-950/65 p-3">
        {selectedObject ? (
          <>
            <p className="text-xs font-semibold text-slate-100">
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

      <div className="flex flex-col gap-3">
        <label className="block">
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="text-slate-300">Prograde</span>
            <span className="font-mono-tabular font-semibold text-slate-100">
              {formatDelta(prograde)}
            </span>
          </div>
          <input
            type="range"
            min={-2}
            max={2}
            step={0.02}
            value={prograde}
            onChange={(event) => {
              setPrograde(Number(event.target.value));
              setSimulated(false);
            }}
            className="h-1.5 w-full cursor-pointer accent-sky-400"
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
            min={-2}
            max={2}
            step={0.02}
            value={radial}
            onChange={(event) => {
              setRadial(Number(event.target.value));
              setSimulated(false);
            }}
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
            min={-2}
            max={2}
            step={0.02}
            value={normal}
            onChange={(event) => {
              setNormal(Number(event.target.value));
              setSimulated(false);
            }}
            className="h-1.5 w-full cursor-pointer accent-sky-400"
          />
        </label>
      </div>

      <div className="rounded-xl border border-slate-700/60 bg-slate-950/65 p-3">
        <p className="text-[11px] text-slate-400">
          {selectedAlert
            ? `Miss distance vs ${selectedAlert.secondaryName}`
            : 'Miss distance'}
        </p>
        <div className="mt-1 flex items-center justify-between gap-2">
          {selectedAlert ? (
            <p className="font-mono-tabular text-sm font-bold">
              <span
                className={
                  selectedAlert.severity === 'red'
                    ? 'text-rose-400'
                    : 'text-amber-300'
                }
              >
                {baseMissKm < 10 ? baseMissKm.toFixed(2) : baseMissKm.toFixed(1)} km
              </span>
              <span className="mx-1.5 text-slate-500">→</span>
              <span className="text-emerald-400">
                {projectedMissKm.toFixed(1)} km
              </span>
            </p>
          ) : (
            <p className="font-mono-tabular text-xs text-slate-400">
              No active conjunction selected
            </p>
          )}
          <span
            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold tracking-wider ${
              isClear
                ? 'border-emerald-500/40 bg-emerald-500/20 text-emerald-300'
                : 'border-amber-500/40 bg-amber-500/20 text-amber-300'
            }`}
          >
            {isClear ? 'CLEAR' : 'MONITOR'}
          </span>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setSimulated(true)}
        className="w-full rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-semibold tracking-wide text-slate-950 shadow-[0_0_18px_rgba(16,185,129,0.35)] transition hover:bg-emerald-400"
      >
        {simulated ? 'Δv Preview Armed (RK4 in T7)' : 'Simulate Δv'}
      </button>
    </aside>
  );
}
