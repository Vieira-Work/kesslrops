import { describe, expect, it } from 'vitest';
import {
  propagateRk4J2,
  propagateRk4J2ToEpoch,
  sampleTrajectoryAtEpoch,
} from './rk4J2';
import { applyDeltaVRtn, vecCross, vecNorm, vecSub } from './rtn';
import { EARTH_MU_KM3_S2, EARTH_RADIUS_KM, type EciState } from './sgp4';

function makeInclinedLeoState(altitudeKm: number, inclinationDeg: number): EciState {
  const r = EARTH_RADIUS_KM + altitudeKm;
  const v = Math.sqrt(EARTH_MU_KM3_S2 / r);
  const incRad = (inclinationDeg * Math.PI) / 180;

  return {
    positionKm: [r, 0, 0],
    velocityKmS: [0, v * Math.cos(incRad), v * Math.sin(incRad)],
  };
}

function computeRaanDeg(state: EciState): number {
  const h = vecCross(state.positionKm, state.velocityKmS);
  // Node vector n = k x h = (-hy, hx, 0)
  const nx = -h[1];
  const ny = h[0];
  return (Math.atan2(ny, nx) * 180) / Math.PI;
}

describe('rk4J2', () => {
  it('stays numerically stable over 24h in LEO and exhibits realistic J2 nodal precession', () => {
    const initialState = makeInclinedLeoState(420, 51.6);
    const t0 = Date.UTC(2026, 11, 19, 12, 0, 0);

    const samples = propagateRk4J2(initialState, t0, {
      durationSeconds: 24 * 3600,
      stepSeconds: 20,
    });

    expect(samples.length).toBe(24 * 180 + 1);

    // Altitude should stay bounded in LEO throughout all 24h
    for (const s of samples) {
      const altKm = vecNorm(s.state.positionKm) - EARTH_RADIUS_KM;
      expect(altKm).toBeGreaterThan(395);
      expect(altKm).toBeLessThan(445);
    }

    // J2 causes westward (negative) nodal precession of ~ -5 deg/day at 420 km, 51.6 deg inc
    const raanStart = computeRaanDeg(samples[0]!.state);
    const raanEnd = computeRaanDeg(samples[samples.length - 1]!.state);
    const deltaRaanDeg = raanEnd - raanStart;
    expect(deltaRaanDeg).toBeLessThan(-3.5);
    expect(deltaRaanDeg).toBeGreaterThan(-6.5);

    // Hermite interpolation matches direct RK4 propagation closely
    const midEpoch = t0 + 12 * 3600 * 1000 + 7_500;
    const interpolated = sampleTrajectoryAtEpoch(samples, midEpoch)!;
    const direct = propagateRk4J2ToEpoch(initialState, t0, midEpoch, 20);
    expect(vecNorm(vecSub(interpolated.positionKm, direct.positionKm))).toBeLessThan(1e-3);
  });

  it('produces clear orbital separation after a prograde delta-v burn', () => {
    const initialState = makeInclinedLeoState(420, 51.6);
    const t0 = Date.UTC(2026, 11, 19, 12, 0, 0);
    const burnedState = applyDeltaVRtn(initialState, [0, 2.0, 0]);

    const tAfter = t0 + 90 * 60 * 1000;
    const nominal = propagateRk4J2ToEpoch(initialState, t0, tAfter, 20);
    const maneuvered = propagateRk4J2ToEpoch(burnedState, t0, tAfter, 20);

    const separationKm = vecNorm(vecSub(nominal.positionKm, maneuvered.positionKm));
    expect(separationKm).toBeGreaterThan(25);
  });
});
