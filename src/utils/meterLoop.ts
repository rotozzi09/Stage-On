/**
 * Centralized single-rAF meter animation hub.
 *
 * Replaces 9 independent requestAnimationFrame loops (7x ChannelStrip, MasterStrip, ContinuousPadStrip)
 * with ONE shared callback per frame. When all subscribed meters report silence (return false),
 * the hub automatically backs off to a lightweight 100ms idle poll instead of waking 120Hz ProMotion rAF.
 */

type MeterTick = () => boolean;

const subscribers = new Set<MeterTick>();
let rafId: number | null = null;
let idleTimerId: ReturnType<typeof setTimeout> | null = null;

function clearScheduled() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  if (idleTimerId !== null) {
    clearTimeout(idleTimerId);
    idleTimerId = null;
  }
}

function runTick() {
  rafId = null;
  idleTimerId = null;

  if (subscribers.size === 0) return;

  if (typeof document !== 'undefined' && document.hidden) {
    idleTimerId = setTimeout(runTick, 250);
    return;
  }

  let anyActive = false;
  subscribers.forEach((fn) => {
    if (fn()) anyActive = true;
  });

  if (anyActive) {
    rafId = requestAnimationFrame(runTick);
  } else {
    idleTimerId = setTimeout(runTick, 100);
  }
}

function ensureStarted() {
  if (subscribers.size === 0) return;
  if (rafId === null && idleTimerId === null) {
    rafId = requestAnimationFrame(runTick);
  }
}

export function subscribeMeterTick(tick: MeterTick): () => void {
  subscribers.add(tick);
  // Kick immediately on mount or resubscribe
  if (idleTimerId !== null) {
    clearTimeout(idleTimerId);
    idleTimerId = null;
  }
  ensureStarted();

  return () => {
    subscribers.delete(tick);
    if (subscribers.size === 0) {
      clearScheduled();
    }
  };
}
