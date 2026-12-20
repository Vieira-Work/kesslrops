import type { ConjunctionAlert } from '../astro/conjunction';
import {
  TIMELINE_MARKERS,
  TIME_WARP_FACTORS,
  type TimeWarpFactor,
} from '../state/shellConstants';

interface TimelineBarProps {
  isPlaying: boolean;
  onTogglePlay: () => void;
  timeWarp: TimeWarpFactor;
  onTimeWarpChange: (factor: TimeWarpFactor) => void;
  progressHours: number;
  onProgressChange: (hours: number) => void;
  baseEpochMs: number;
  alerts: readonly ConjunctionAlert[];
}

const HORIZON_MS = 24 * 3600 * 1000;

function formatOffsetHours(hours: number): string {
  const totalSec = Math.max(0, Math.round(hours * 3600));
  const hh = String(Math.floor(totalSec / 3600)).padStart(2, '0');
  const mm = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
  const ss = String(totalSec % 60).padStart(2, '0');
  return `+${hh}:${mm}:${ss}`;
}

export function TimelineBar({
  isPlaying,
  onTogglePlay,
  timeWarp,
  onTimeWarpChange,
  progressHours,
  onProgressChange,
  baseEpochMs,
  alerts,
}: TimelineBarProps) {
  const tcaTicks = alerts
    .map((alert) => {
      const ratio = (alert.tcaMs - baseEpochMs) / HORIZON_MS;
      if (ratio < 0 || ratio > 1) {
        return null;
      }
      return {
        key: `${alert.primaryId}:${alert.secondaryId}:${alert.tcaMs}`,
        percent: ratio * 100,
        severity: alert.severity,
        title: `${alert.primaryName} vs ${alert.secondaryName} (${alert.missDistanceKm.toFixed(2)} km)`,
      };
    })
    .filter((tick): tick is NonNullable<typeof tick> => tick !== null);

  return (
    <footer className="hud-panel pointer-events-auto flex max-w-full flex-wrap items-center gap-2.5 rounded-xl px-3 py-2 sm:gap-4 sm:px-4 sm:py-2.5">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Pause simulation' : 'Play simulation'}
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700/70 bg-slate-900/80 text-xs font-semibold text-slate-100 transition hover:border-cyan-400/60 hover:text-cyan-300"
        >
          {isPlaying ? '❚❚' : '▶'}
        </button>

        <div
          role="group"
          aria-label="Time warp speed"
          className="flex items-center gap-1 rounded-lg border border-slate-700/60 bg-slate-950/70 p-0.5"
        >
          {TIME_WARP_FACTORS.map((factor) => {
            const isActive = timeWarp === factor;
            return (
              <button
                key={factor}
                type="button"
                onClick={() => onTimeWarpChange(factor)}
                aria-pressed={isActive}
                className={`font-mono-tabular rounded-md px-2 py-1 text-xs font-semibold transition ${
                  isActive
                    ? 'bg-sky-500 text-slate-950 shadow-[0_0_10px_rgba(56,189,248,0.45)]'
                    : 'text-slate-300 hover:bg-slate-800/80 hover:text-slate-100'
                }`}
              >
                {factor}x
              </button>
            );
          })}
        </div>
      </div>

      <div className="min-w-[160px] flex-1">
        <div className="relative flex items-center">
          {/* TCA alert ticks along the 24h scrubber */}
          <div className="pointer-events-none absolute inset-x-0 top-1/2 h-3 -translate-y-1/2">
            {tcaTicks.map((tick) => (
              <span
                key={tick.key}
                title={tick.title}
                style={{ left: `${tick.percent}%` }}
                className={`absolute top-0 h-3 w-0.5 -translate-x-1/2 rounded-full ${
                  tick.severity === 'red'
                    ? 'bg-rose-500 shadow-[0_0_6px_rgba(244,63,94,0.9)]'
                    : 'bg-amber-400/90'
                }`}
              />
            ))}
          </div>

          <input
            type="range"
            aria-label="Forecast timeline hours"
            min={0}
            max={24}
            step={0.01}
            value={progressHours}
            onChange={(event) => onProgressChange(Number(event.target.value))}
            className="relative z-10 h-1.5 w-full cursor-pointer accent-sky-400"
          />
        </div>
        <div className="font-mono-tabular mt-1 flex justify-between text-[10px] text-slate-400">
          {TIMELINE_MARKERS.map((marker) => (
            <span key={marker}>{marker}</span>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <span className="font-mono-tabular text-xs text-slate-300">
          {formatOffsetHours(progressHours)} · +24h Forecast
        </span>
        <div className="flex items-center overflow-hidden rounded-lg border border-slate-700/70 bg-slate-950/70">
          <button
            type="button"
            aria-label="Step back 1 hour"
            onClick={() => onProgressChange(Math.max(0, progressHours - 1))}
            className="px-2.5 py-1 text-xs text-slate-300 transition hover:bg-slate-800 hover:text-slate-100"
          >
            −
          </button>
          <button
            type="button"
            aria-label="Step forward 1 hour"
            onClick={() => onProgressChange(Math.min(24, progressHours + 1))}
            className="border-l border-slate-700/70 px-2.5 py-1 text-xs text-slate-300 transition hover:bg-slate-800 hover:text-slate-100"
          >
            +
          </button>
        </div>
      </div>
    </footer>
  );
}
