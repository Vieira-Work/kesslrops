import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App';
import {
  ORBIT_REGIME_FILTERS,
  SHELL_PREVIEW_ALERTS,
  TIME_WARP_FACTORS,
  formatUtcClock,
} from './state/shellConstants';

describe('KesslrOps T1 shell setup', () => {
  it('exposes the expected orbit regime filters and time-warp presets', () => {
    expect(ORBIT_REGIME_FILTERS).toEqual(['ALL', 'LEO', 'MEO', 'GEO']);
    expect(TIME_WARP_FACTORS).toEqual([1, 10, 60, 600]);
    expect(SHELL_PREVIEW_ALERTS).toHaveLength(3);
  });

  it('formats UTC timestamps with leading zeros', () => {
    const sample = new Date(Date.UTC(2026, 11, 19, 4, 5, 9));
    expect(formatUtcClock(sample)).toBe('04:05:09');
  });

  it('renders the ATC HUD shell sections', () => {
    const html = renderToStaticMarkup(<App />);
    expect(html).toContain('KesslrOps');
    expect(html).toContain('CONJUNCTION ALERTS');
    expect(html).toContain('EVASION MANEUVER / Δv');
    expect(html).toContain('CAM / Δv');
    expect(html).toContain('Deorbit');
    expect(html).toContain('Conflict Scenario');
    expect(html).toContain('+24h Forecast');
  });
});
