/**
 * Shared console fader taper and drag geometry helpers.
 * Matches the C++ SampleEngine `faderPosToGain` curve so UI dB readouts,
 * slider positions, and audio output levels stay 100% consistent.
 */

export const FADER_CAP_HALF_PX = 19;

export function faderPosToGain(pos: number): number {
  const p = Math.max(0, Math.min(1, pos));
  if (p <= 0.005) return 0;
  const norm = (p - 0.005) / 0.995;
  return Math.pow(norm, 2.5);
}

export function formatFaderDb(pos: number): string {
  const gain = faderPosToGain(pos);
  if (gain <= 0.0001) return '-∞ dB';
  return `${(20 * Math.log10(gain)).toFixed(1)} dB`;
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
