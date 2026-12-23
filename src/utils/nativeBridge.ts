/**
 * Lightweight JUCE 8 WebBrowserComponent native interop bridge.
 * Connects the React UI directly to the 100% native C++ JUCE audio engine.
 */

interface JuceBackend {
  addEventListener: (eventId: string, fn: (payload: unknown) => void) => unknown;
  emitEvent: (eventId: string, payload: unknown) => void;
}

declare global {
  interface Window {
    __JUCE__?: {
      backend?: JuceBackend;
      initialisationData?: {
        __juce__functions?: string[];
      };
    };
  }
}

export interface Sf2PresetInfo {
  bank: number;
  preset: number;
  name: string;
}

export interface NativeLoadSummary {
  cancelled?: boolean;
  ok: boolean;
  status?: 'loading' | 'loaded' | 'failed' | 'cancelled';
  target?: 'channel' | 'drum' | 'pad';
  targetIndex?: number;
  format?: string;
  bankName?: string;
  presetName?: string;
  bank?: number;
  preset?: number;
  has24Bit?: boolean;
  zoneCount?: number;
  availablePresets?: Sf2PresetInfo[];
  error?: string;
  id?: string;
  fileName?: string;
}

export interface NativeLevelsSnapshot {
  master: [number, number];
  drum: [number, number];
  pad: [number, number];
  channels: [number, number][];
}

let promiseSeq = 1;
let listenerInstalled = false;
const pendingPromises = new Map<number, { resolve: (v: unknown) => void }>();

function ensureListenerInstalled(): boolean {
  const backend = typeof window !== 'undefined' ? window.__JUCE__?.backend : undefined;
  if (!backend) return false;

  if (!listenerInstalled) {
    listenerInstalled = true;
    backend.addEventListener('__juce__complete', (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return;
      const obj = payload as { promiseId?: number; result?: unknown };
      if (typeof obj.promiseId !== 'number') return;
      const entry = pendingPromises.get(obj.promiseId);
      if (!entry) return;
      pendingPromises.delete(obj.promiseId);
      entry.resolve(obj.result);
    });
  }
  return true;
}

export function isNativeJuce(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__JUCE__?.backend);
}

export function callNative<T = unknown>(name: string, ...params: unknown[]): Promise<T | null> {
  if (!ensureListenerInstalled()) return Promise.resolve(null);
  const backend = window.__JUCE__!.backend!;
  const resultId = promiseSeq++;

  return new Promise<T | null>((resolve) => {
    const timeout = setTimeout(() => {
      pendingPromises.delete(resultId);
      resolve(null);
    }, 15000);

    pendingPromises.set(resultId, {
      resolve: (val) => {
        clearTimeout(timeout);
        resolve(val as T);
      },
    });

    try {
      backend.emitEvent('__juce__invoke', { name, params, resultId });
    } catch {
      clearTimeout(timeout);
      pendingPromises.delete(resultId);
      resolve(null);
    }
  });
}

export function callNativeFireAndForget(name: string, ...params: unknown[]): void {
  if (!ensureListenerInstalled()) return;
  const backend = window.__JUCE__!.backend!;
  try {
    backend.emitEvent('__juce__invoke', { name, params, resultId: 0 });
  } catch {
    // Ignore transient teardown errors
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function parseSummary(raw: unknown): NativeLoadSummary {
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as NativeLoadSummary;
    } catch {
      return { ok: false, status: 'failed', error: 'Resposta invalida do motor nativo.' };
    }
  }
  if (raw && typeof raw === 'object') {
    return raw as NativeLoadSummary;
  }
  return { ok: false, status: 'failed', error: 'Motor nativo C++ indisponivel fora do app desktop/plugin.' };
}

export async function nativePickTimbreFile(
  channelIndex: number,
  libraryId = ''
): Promise<NativeLoadSummary> {
  if (!isNativeJuce()) {
    return { cancelled: true, ok: false, status: 'cancelled' };
  }
  const raw = await callNative<string>('stageon_pickTimbreFile', channelIndex, libraryId);
  return parseSummary(raw);
}

export async function nativeLoadChannelByLibraryId(
  channelIndex: number,
  libraryId: string,
  bank = -1,
  preset = -1
): Promise<NativeLoadSummary> {
  const raw = await callNative<string>('stageon_loadChannelByLibraryId', channelIndex, libraryId, bank, preset);
  return parseSummary(raw);
}

export async function nativeUploadFile(
  file: File,
  target: 'channel' | 'drum' | 'pad',
  index: number
): Promise<NativeLoadSummary> {
  if (!isNativeJuce()) {
    return {
      ok: false,
      status: 'failed',
      error: 'O audio do Stage On roda 100% no motor nativo C++ (Windows/macOS). Abra o aplicativo instalado para reproduzir.',
    };
  }

  const uploadId = `u-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const started = await callNative<boolean>('stageon_uploadBegin', uploadId, file.name);
  if (!started) {
    return { ok: false, status: 'failed', error: 'Falha ao iniciar envio para o motor nativo.' };
  }

  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    const rawChunkBytes = 196608;
    for (let offset = 0; offset < buf.length; offset += rawChunkBytes) {
      const slice = buf.subarray(offset, Math.min(offset + rawChunkBytes, buf.length));
      const b64 = bytesToBase64(slice);
      const ok = await callNative<boolean>('stageon_uploadChunk', uploadId, b64);
      if (!ok) {
        callNativeFireAndForget('stageon_uploadAbort', uploadId);
        return { ok: false, status: 'failed', error: 'Falha ao transferir dados do sample para o motor C++.' };
      }
    }

    const raw = await callNative<string>('stageon_uploadCommit', uploadId, target, index);
    return parseSummary(raw);
  } catch (err) {
    callNativeFireAndForget('stageon_uploadAbort', uploadId);
    return {
      ok: false,
      status: 'failed',
      error: err instanceof Error ? err.message : 'Erro ao ler o arquivo selecionado.',
    };
  }
}

export async function nativePollLoadEvents(): Promise<NativeLoadSummary[]> {
  if (!isNativeJuce()) return [];
  const raw = await callNative<string>('stageon_pollLoadEvents');
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as NativeLoadSummary[]) : [];
  } catch {
    return [];
  }
}

export async function nativeGetLevels(): Promise<NativeLevelsSnapshot | null> {
  if (!isNativeJuce()) return null;
  const raw = await callNative<string>('stageon_getLevels');
  if (typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw) as NativeLevelsSnapshot;
  } catch {
    return null;
  }
}
