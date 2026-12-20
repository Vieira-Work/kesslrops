import { describe, expect, it } from 'vitest';
import {
  applyDeltaVRtn,
  computeRtnBasis,
  dvRtnToEciKmS,
  vecCross,
  vecDot,
  vecNorm,
  vecSub,
} from './rtn';
import type { EciState } from './sgp4';

const SAMPLE_STATE: EciState = {
  positionKm: [4200, -3900, 3600],
  velocityKmS: [4.8, 5.6, 1.9],
};

describe('rtn', () => {
  it('constructs a right-handed orthonormal RTN basis (R x T = N)', () => {
    const { radial, transverse, normal } = computeRtnBasis(SAMPLE_STATE);

    expect(vecNorm(radial)).toBeCloseTo(1, 12);
    expect(vecNorm(transverse)).toBeCloseTo(1, 12);
    expect(vecNorm(normal)).toBeCloseTo(1, 12);

    expect(vecDot(radial, transverse)).toBeCloseTo(0, 12);
    expect(vecDot(radial, normal)).toBeCloseTo(0, 12);
    expect(vecDot(transverse, normal)).toBeCloseTo(0, 12);

    const rCrossT = vecCross(radial, transverse);
    expect(vecNorm(vecSub(rCrossT, normal))).toBeLessThan(1e-12);
  });

  it('preserves delta-v magnitude when converting RTN (m/s) to ECI (km/s)', () => {
    const dvRtnMps: [number, number, number] = [0.75, 2.4, -1.1];
    const dvEciKmS = dvRtnToEciKmS(SAMPLE_STATE, dvRtnMps);

    const expectedKmS = vecNorm(dvRtnMps) / 1000;
    expect(vecNorm(dvEciKmS)).toBeCloseTo(expectedKmS, 12);

    const burned = applyDeltaVRtn(SAMPLE_STATE, dvRtnMps);
    expect(burned.positionKm).toEqual(SAMPLE_STATE.positionKm);
    expect(vecNorm(vecSub(burned.velocityKmS, SAMPLE_STATE.velocityKmS))).toBeCloseTo(
      expectedKmS,
      12,
    );
  });
});
