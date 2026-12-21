import type { AlertSeverity as AstroSeverity, ConjunctionAlert } from '../astro/conjunction';
import { getAlertKey } from '../state/shellConstants';

export interface AlertCamOverride {
  alertKey: string;
  newMissDistanceKm: number;
  newSeverity: AstroSeverity;
}

export interface BreakupSummary {
  activeCount: number;
  decayedCount: number;
  computeMs: number;
}

interface AlertStripProps {
  alerts: readonly ConjunctionAlert[];
  selectedAlertKey: string | null;
  simEpochMs: number;
  stcaLoading: boolean;
  stcaComputeMs: number | null;
  searchQuery: string;
  prioritySecondaryId?: string;
  camOverride?: AlertCamOverride | null;
  canSimulateImpact?: boolean;
  breakupLoading?: boolean;
  breakupSummary?: BreakupSummary | null;
  onSearchChange: (query: string) => void;
  onSelectAlert: (alert: ConjunctionAlert) => void;
  onSimulateImpact?: () => void;
  onClearDebris?: () => void;
}

type UiSeverity = 'CRITICAL' | 'WARNING' | 'CLEAR';

const SEVERITY_LABEL: Record<AstroSeverity, UiSeverity> = {
  red: 'CRITICAL',
  amber: 'WARNING',
  green: 'CLEAR',
};

const SEVERITY_ORDER: Record<AstroSeverity, number> = {
  red: 0,
  amber: 1,
  green: 2,
};

const SEVERITY_STYLES: Record<
  UiSeverity,
  { border: string; badge: string; distance: string }
> = {
  CRITICAL: {
    border: 'border-l-rose-500 border-rose-500/35 bg-rose-950/35 hover:bg-rose-950/50',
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

function formatTcaCountdown(tcaMs: number, simEpochMs: number): string {
  const deltaSec = Math.round((tcaMs - simEpochMs) / 1000);
  const sign = deltaSec >= 0 ? 'T-' : 'T+';
  const absSec = Math.abs(deltaSec);
  const hh = String(Math.floor(absSec / 3600)).padStart(2, '0');
  const mm = String(Math.floor((absSec % 3600) / 60)).padStart(2, '0');
  const ss = String(absSec % 60).padStart(2, '0');
  return `${sign}${hh}:${mm}:${ss}`;
}

export function AlertStrip({
  alerts,
  selectedAlertKey,
  simEpochMs,
  stcaLoading,
  stcaComputeMs,
  searchQuery,
  prioritySecondaryId,
  camOverride,
  canSimulateImpact = false,
  breakupLoading = false,
  breakupSummary = null,
  onSearchChange,
  onSelectAlert,
  onSimulateImpact,
  onClearDebris,
}: AlertStripProps) {
  const q = searchQuery.trim().toLowerCase();
  const filtered = [...alerts]
    .sort((a, b) => {
      if (prioritySecondaryId) {
        const aPrio = a.secondaryId === prioritySecondaryId ? 0 : 1;
        const bPrio = b.secondaryId === prioritySecondaryId ? 0 : 1;
        if (aPrio !== bPrio) {
          return aPrio - bPrio;
        }
      }
      return (
        SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
        a.missDistanceKm - b.missDistanceKm ||
        a.tcaMs - b.tcaMs
      );
    })
    .filter((item) => {
      if (!q) {
        return true;
      }
      return (
        item.primaryName.toLowerCase().includes(q) ||
        item.secondaryName.toLowerCase().includes(q) ||
        item.primaryId.toLowerCase().includes(q) ||
        item.secondaryId.toLowerCase().includes(q)
      );
    });

  return (
    <aside
      aria-label="Conjunction alerts"
      className="hud-panel pointer-events-auto flex max-h-full w-full max-w-[300px] flex-col gap-3 rounded-2xl p-4"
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
          value={searchQuery}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="Search name or NORAD ID"
          className="w-full rounded-lg border border-slate-700/60 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400/60 focus:outline-none"
        />
      </label>

      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pr-0.5">
        {stcaLoading && filtered.length === 0 ? (
          <div className="rounded-xl border border-slate-800/80 bg-slate-950/50 p-3 text-xs text-slate-400">
            Screening 24h orbital horizon…
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3 text-xs text-emerald-300">
            No conjunctions ≤ 25 km in current filter.
          </div>
        ) : (
          filtered.slice(0, 25).map((item) => {
            const key = getAlertKey(item);
            const isSelected = key === selectedAlertKey;
            const override = camOverride && camOverride.alertKey === key ? camOverride : null;
            const effectiveSeverity = override ? override.newSeverity : item.severity;
            const effectiveDistKm = override ? override.newMissDistanceKm : item.missDistanceKm;
            const label = SEVERITY_LABEL[effectiveSeverity];
            const style = SEVERITY_STYLES[label];
            return (
              <button
                key={key}
                type="button"
                onClick={() => onSelectAlert(item)}
                className={`w-full rounded-xl border border-l-4 p-3 text-left transition ${style.border} ${
                  isSelected ? 'ring-1 ring-cyan-400/75' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold tracking-wider ${style.badge}`}
                      >
                        {label}
                      </span>
                      {override && (
                        <span className="rounded border border-emerald-400/40 bg-emerald-500/15 px-1 py-0.5 text-[9px] font-semibold tracking-wider text-emerald-300">
                          CAM
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 truncate text-xs font-semibold text-slate-100">
                      {item.primaryName} vs
                    </p>
                    <p className="truncate text-xs font-semibold text-slate-200">
                      {item.secondaryName}
                    </p>
                  </div>
                  <span
                    className={`font-mono-tabular shrink-0 text-base font-bold ${style.distance}`}
                  >
                    {effectiveDistKm < 10
                      ? effectiveDistKm.toFixed(2)
                      : effectiveDistKm.toFixed(1)}{' '}
                    km
                  </span>
                </div>
                <div className="font-mono-tabular mt-2 flex items-center justify-between text-[11px] text-slate-400">
                  <span>{formatTcaCountdown(item.tcaMs, simEpochMs)}</span>
                  <span>{item.relativeSpeedKmS.toFixed(1)} km/s</span>
                </div>
              </button>
            );
          })
        )}
      </div>

      {(canSimulateImpact || breakupSummary !== null) && (
        <div className="rounded-xl border border-orange-500/30 bg-orange-950/20 p-2.5">
          {breakupSummary ? (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="inline-block h-2 w-2 rounded-full bg-orange-400" />
                  <span className="text-[10px] font-semibold tracking-wider text-orange-300 uppercase">
                    Breakup Cloud
                  </span>
                </div>
                <p className="font-mono-tabular mt-0.5 text-[11px] text-slate-200">
                  {breakupSummary.activeCount} active
                  {breakupSummary.decayedCount > 0
                    ? ` · ${breakupSummary.decayedCount} decayed`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={onClearDebris}
                className="shrink-0 rounded-lg border border-orange-400/40 bg-orange-500/15 px-2.5 py-1 text-[11px] font-semibold text-orange-200 transition hover:bg-orange-500/25"
              >
                Clear Debris
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={breakupLoading}
              onClick={onSimulateImpact}
              className="w-full rounded-lg border border-orange-500/50 bg-orange-500/20 px-3 py-1.5 text-xs font-semibold tracking-wide text-orange-200 transition hover:bg-orange-500/30 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {breakupLoading ? 'Generating Debris Cloud…' : 'Simulate Impact'}
            </button>
          )}
        </div>
      )}

      <div className="flex items-center justify-between border-t border-slate-800/80 pt-2 text-[11px] text-slate-400">
        <span>STCA 24h · ≤ 25 km</span>
        <span className="font-mono-tabular">
          {stcaLoading
            ? 'Scanning…'
            : stcaComputeMs !== null
              ? `${Math.round(stcaComputeMs)} ms`
              : 'Ready'}
        </span>
      </div>
    </aside>
  );
}
