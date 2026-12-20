export type OrbitRegimeFilter = 'ALL' | 'LEO' | 'MEO' | 'GEO';
export type TimeWarpFactor = 1 | 10 | 60 | 600;
export type AlertSeverity = 'CRITICAL' | 'WARNING' | 'CLEAR';

export const ORBIT_REGIME_FILTERS: readonly OrbitRegimeFilter[] = [
  'ALL',
  'LEO',
  'MEO',
  'GEO',
] as const;

export const TIME_WARP_FACTORS: readonly TimeWarpFactor[] = [
  1,
  10,
  60,
  600,
] as const;

export const TIMELINE_MARKERS: readonly string[] = [
  '00:00',
  '+04:00',
  '+08:00',
  '+12:00',
  '+16:00',
  '+20:00',
  '+24:00',
] as const;

export interface PreviewConjunctionItem {
  readonly id: string;
  readonly severity: AlertSeverity;
  readonly primaryName: string;
  readonly secondaryName: string;
  readonly missDistanceKm: number;
  readonly tcaLabel: string;
}

export const SHELL_PREVIEW_ALERTS: readonly PreviewConjunctionItem[] = [
  {
    id: 'shell-critical',
    severity: 'CRITICAL',
    primaryName: 'ISS (ZARYA)',
    secondaryName: 'COSMOS-1408 DEB',
    missDistanceKm: 1.4,
    tcaLabel: 'TCA 01:42:18',
  },
  {
    id: 'shell-warning',
    severity: 'WARNING',
    primaryName: 'STARLINK-3104',
    secondaryName: 'FENGYUN-1C DEB',
    missDistanceKm: 6.8,
    tcaLabel: 'TCA 01:42:18',
  },
  {
    id: 'shell-clear',
    severity: 'CLEAR',
    primaryName: 'SENTINEL-2A',
    secondaryName: 'SL-16 R/B',
    missDistanceKm: 24.5,
    tcaLabel: 'TCA 01:42:28',
  },
] as const;

export function formatUtcClock(date: Date): string {
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function getAlertKey(alert: {
  primaryId: string;
  secondaryId: string;
}): string {
  return `${alert.primaryId}:${alert.secondaryId}`;
}
