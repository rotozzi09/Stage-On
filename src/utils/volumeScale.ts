/**
 * Shared PA-calibrated console fader taper, dBFS VU meter scaling, and drag helpers.
 * Matches the C++ SampleEngine `faderPosToGain` curve so UI dB readouts,
 * slider positions, meters, and audio output levels stay 100% consistent.
 *
 * Taper calibration:
 *   pos <= 0.005        -> -inf (0.0 gain)
 *   pos =  0.800 (Unity)->  0.0 dB (1.000 gain)
 *   pos =  1.000 (Max)  -> +6.0 dB (1.995 gain, protected by Master Limiter + soft ceiling)
 */

export const FADER_CAP_HEIGHT_PX = 54;
export const FADER_CAP_HALF_PX = FADER_CAP_HEIGHT_PX / 2;
export const UNITY_FADER_POS = 0.8;
export const DEFAULT_CHANNEL_FADER_POS = 0.76;

export function faderPosToGain(pos: number): number {
  const p = Math.max(0, Math.min(1, pos));
  if (p <= 0.005) return 0;
  if (p <= 0.8) {
    const norm = (p - 0.005) / 0.795;
    return Math.pow(norm, 2.2);
  }
  const boostDb = ((p - 0.8) / 0.2) * 6.0;
  return Math.pow(10, boostDb / 20);
}

export function formatFaderDb(pos: number, offsetDb = 0): string {
  const gain = faderPosToGain(pos);
  if (gain <= 0.0001) return '-∞ dB';
  const db = 20 * Math.log10(gain) + offsetDb;
  if (Math.abs(db) < 0.05) return '0.0 dB';
  return `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;
}

/**
 * Logarithmic console VU/Peak bar conversion (-48 dBFS to 0 dBFS -> 0.0 to 1.0).
 * Keeps nominal -12 dBFS PA headroom clearly visible around 75% of the bar.
 */
export function linearPeakToMeterRatio(amp: number): number {
  if (!Number.isFinite(amp) || amp <= 0.004) return 0;
  const db = 20 * Math.log10(amp);
  return Math.max(0, Math.min(1, (db + 48) / 48));
}

export function computeFaderRatioFromClientY(
  rect: DOMRect,
  clientY: number,
  capHalfPx = FADER_CAP_HALF_PX
): number {
  const usable = Math.max(1, rect.height - capHalfPx * 2);
  const ratio = 1 - (clientY - (rect.top + capHalfPx)) / usable;
  return Number(Math.max(0, Math.min(1, ratio)).toFixed(3));
}
