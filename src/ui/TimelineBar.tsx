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
}

export function TimelineBar({
  isPlaying,
  onTogglePlay,
  timeWarp,
  onTimeWarpChange,
  progressHours,
  onProgressChange,
}: TimelineBarProps) {
  return (
    <footer className="hud-panel pointer-events-auto flex flex-wrap items-center gap-4 rounded-xl px-4 py-2.5">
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

      <div className="min-w-[200px] flex-1">
        <input
          type="range"
          aria-label="Forecast timeline hours"
          min={0}
          max={24}
          step={0.25}
          value={progressHours}
          onChange={(event) => onProgressChange(Number(event.target.value))}
          className="h-1.5 w-full cursor-pointer accent-sky-400"
        />
        <div className="font-mono-tabular mt-1 flex justify-between text-[10px] text-slate-400">
          {TIMELINE_MARKERS.map((marker) => (
            <span key={marker}>{marker}</span>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <span className="font-mono-tabular text-xs text-slate-300">
          +24h Forecast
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
