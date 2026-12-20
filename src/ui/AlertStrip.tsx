import { useState } from 'react';
import {
  SHELL_PREVIEW_ALERTS,
  type AlertSeverity,
  type PreviewConjunctionItem,
} from '../state/shellConstants';

interface AlertStripProps {
  selectedId: string;
  onSelect: (item: PreviewConjunctionItem) => void;
}

const SEVERITY_STYLES: Record<
  AlertSeverity,
  { border: string; badge: string; distance: string }
> = {
  CRITICAL: {
    border: 'border-l-rose-500 border-rose-500/35 bg-rose-950/30 hover:bg-rose-950/45',
    badge: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
    distance: 'text-rose-400',
  },
  WARNING: {
    border: 'border-l-amber-400 border-amber-500/35 bg-amber-950/25 hover:bg-amber-950/40',
    badge: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
    distance: 'text-amber-300',
  },
  CLEAR: {
    border: 'border-l-emerald-400 border-emerald-500/35 bg-emerald-950/25 hover:bg-emerald-950/40',
    badge: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
    distance: 'text-emerald-300',
  },
};

export function AlertStrip({ selectedId, onSelect }: AlertStripProps) {
  const [query, setQuery] = useState('');

  const filtered = SHELL_PREVIEW_ALERTS.filter((item) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      item.primaryName.toLowerCase().includes(q) ||
      item.secondaryName.toLowerCase().includes(q)
    );
  });

  return (
    <aside
      aria-label="Conjunction alerts"
      className="hud-panel pointer-events-auto flex w-full max-w-[300px] flex-col gap-3 rounded-2xl p-4"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold tracking-[0.14em] text-slate-200">
          CONJUNCTION ALERTS
        </h2>
        <span className="font-mono-tabular rounded-md border border-slate-700/70 bg-slate-900/80 px-2 py-0.5 text-xs text-slate-300">
          {filtered.length}
        </span>
      </div>

      <label className="relative block">
        <span className="sr-only">Search objects</span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search"
          className="w-full rounded-lg border border-slate-700/60 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400/60 focus:outline-none"
        />
      </label>

      <div className="flex flex-col gap-2.5">
        {filtered.map((item) => {
          const style = SEVERITY_STYLES[item.severity];
          const isSelected = item.id === selectedId;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item)}
              className={`w-full rounded-xl border border-l-4 p-3 text-left transition ${style.border} ${
                isSelected ? 'ring-1 ring-cyan-400/60' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span
                    className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold tracking-wider ${style.badge}`}
                  >
                    {item.severity}
                  </span>
                  <p className="mt-1.5 truncate text-xs font-semibold text-slate-100">
                    {item.primaryName} vs
                  </p>
                  <p className="truncate text-xs font-semibold text-slate-200">
                    {item.secondaryName}
                  </p>
                </div>
                <span className={`font-mono-tabular shrink-0 text-base font-bold ${style.distance}`}>
                  {item.missDistanceKm.toFixed(1)} km
                </span>
              </div>
              <p className="font-mono-tabular mt-2 text-[11px] text-slate-400">
                {item.tcaLabel}
              </p>
            </button>
          );
        })}
      </div>

      <p className="mt-auto border-t border-slate-800/80 pt-2.5 text-[11px] text-slate-400">
        STCA engine preview · Live propagation connects in T4/T6.
      </p>
    </aside>
  );
}
