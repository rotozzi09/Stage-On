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
  nativePath?: string;
}

export interface NativeLevelsSnapshot {
  master: [number, number];
  drum: [number, number];
  pad: [number, number];
  channels: [number, number][];
  cpu?: number;
  ram?: number;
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

export function hasNativeFunction(name: string): boolean {
  if (!isNativeJuce()) return false;
  const fns = window.__JUCE__?.initialisationData?.__juce__functions;
  if (!Array.isArray(fns)) return false;
  return fns.includes(name);
}

function callNativeWithTimeout<T = unknown>(
  name: string,
  timeoutMs: number,
  ...params: unknown[]
): Promise<T | null> {
  if (!ensureListenerInstalled()) return Promise.resolve(null);
  const backend = window.__JUCE__!.backend!;
  const resultId = promiseSeq++;

  return new Promise<T | null>((resolve) => {
    const timeout =
      timeoutMs > 0
        ? setTimeout(() => {
            pendingPromises.delete(resultId);
            resolve(null);
          }, timeoutMs)
        : null;

    pendingPromises.set(resultId, {
      resolve: (val) => {
        if (timeout !== null) clearTimeout(timeout);
        resolve(val as T);
      },
    });

    try {
      backend.emitEvent('__juce__invoke', { name, params, resultId });
    } catch {
      if (timeout !== null) clearTimeout(timeout);
      pendingPromises.delete(resultId);
      resolve(null);
    }
  });
}

export function callNative<T = unknown>(name: string, ...params: unknown[]): Promise<T | null> {
  return callNativeWithTimeout<T>(name, 15000, ...params);
}

export function callNativeNoTimeout<T = unknown>(name: string, ...params: unknown[]): Promise<T | null> {
  return callNativeWithTimeout<T>(name, 0, ...params);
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
  const raw = await callNativeNoTimeout<string>('stageon_pickTimbreFile', channelIndex, libraryId);
  return parseSummary(raw);
}

export interface NativePickedTimbreEntry {
  id: string;
  nativeId: string;
  nativePath?: string;
  name: string;
  fileName: string;
  relativePath: string;
  extension: string;
}

export interface NativeFolderPickResult {
  cancelled: boolean;
  folderName?: string;
  entries?: NativePickedTimbreEntry[];
}

export async function nativePickTimbreFolder(): Promise<NativeFolderPickResult> {
  if (!isNativeJuce()) return { cancelled: true };
  const raw = await callNativeNoTimeout<string>('stageon_pickTimbreFolder');
  if (typeof raw !== 'string') return { cancelled: true };
  try {
    return JSON.parse(raw) as NativeFolderPickResult;
  } catch {
    return { cancelled: true };
  }
}

export async function nativePickTimbreFiles(): Promise<NativeFolderPickResult> {
  if (!isNativeJuce()) return { cancelled: true };
  const raw = await callNativeNoTimeout<string>('stageon_pickTimbreFiles');
  if (typeof raw !== 'string') return { cancelled: true };
  try {
    return JSON.parse(raw) as NativeFolderPickResult;
  } catch {
    return { cancelled: true };
  }
}

export interface NativePickedDrumFile {
  index: number;
  name: string;
  fileName: string;
  nativePath?: string;
}

export interface NativeDrumPickResult {
  cancelled: boolean;
  ok?: boolean;
  files?: NativePickedDrumFile[];
}

export async function nativePickContinuousPadFile(): Promise<NativeLoadSummary> {
  if (!isNativeJuce()) {
    return { cancelled: true, ok: false, status: 'cancelled' };
  }
  const raw = await callNativeNoTimeout<string>('stageon_pickContinuousPadFile');
  return parseSummary(raw);
}

export async function nativePickDrumPadFiles(
  startPadIndex: number,
  allowMultiple: boolean
): Promise<NativeDrumPickResult> {
  if (!isNativeJuce()) return { cancelled: true, ok: false };
  const raw = await callNativeNoTimeout<string>('stageon_pickDrumPadFiles', startPadIndex, allowMultiple);
  if (typeof raw !== 'string') return { cancelled: true, ok: false };
  try {
    return JSON.parse(raw) as NativeDrumPickResult;
  } catch {
    return { cancelled: true, ok: false };
  }
}

export async function nativeLoadChannelByLibraryId(
  channelIndex: number,
  libraryId: string,
  bank = -1,
  preset = -1,
  nativePath = ''
): Promise<NativeLoadSummary> {
  const raw = await callNative<string>(
    'stageon_loadChannelByLibraryId',
    channelIndex,
    libraryId,
    bank,
    preset,
    nativePath
  );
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

export interface NativeInstalledPlugin {
  name: string;
  format: 'VST3' | 'AU' | string;
  path: string;
}

export interface NativeLoadedPlugin {
  id: string;
  name: string;
  manufacturer?: string;
  format: 'VST3' | 'AU' | string;
  path: string;
  bypassed: boolean;
  mix: number;
  hasEditor: boolean;
}

export interface NativePluginLoadResult {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
  plugin?: NativeLoadedPlugin;
}

export async function nativeListInstalledPlugins(): Promise<NativeInstalledPlugin[]> {
  if (!isNativeJuce()) return [];
  const raw = await callNative<string>('stageon_listInstalledPlugins');
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as NativeInstalledPlugin[]) : [];
  } catch {
    return [];
  }
}

export async function nativeGetLoadedPlugins(): Promise<NativeLoadedPlugin[]> {
  if (!isNativeJuce()) return [];
  const raw = await callNative<string>('stageon_getLoadedPlugins');
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as NativeLoadedPlugin[]) : [];
  } catch {
    return [];
  }
}

export async function nativeLoadPluginByPath(path: string): Promise<NativePluginLoadResult> {
  if (!isNativeJuce()) {
    return { ok: false, error: 'Host de plugins VST3/AU disponivel apenas no aplicativo nativo.' };
  }
  const raw = await callNative<string>('stageon_loadPluginByPath', path);
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Sem resposta do host nativo.' };
  }
  try {
    return JSON.parse(raw) as NativePluginLoadResult;
  } catch {
    return { ok: false, error: 'Resposta invalida do host nativo.' };
  }
}

export async function nativePickPluginFile(): Promise<NativePluginLoadResult> {
  if (!isNativeJuce()) {
    return { ok: false, cancelled: true };
  }
  const raw = await callNative<string>('stageon_pickPluginFile');
  if (typeof raw !== 'string') {
    return { ok: false, cancelled: true };
  }
  try {
    return JSON.parse(raw) as NativePluginLoadResult;
  } catch {
    return { ok: false, error: 'Resposta invalida ao selecionar plugin.' };
  }
}

export async function nativeRemovePlugin(id: string): Promise<boolean> {
  if (!isNativeJuce()) return false;
  return Boolean(await callNative<boolean>('stageon_removePlugin', id));
}

export function nativeSetPluginParams(id: string, bypassed: boolean, mix: number): void {
  if (!isNativeJuce()) return;
  callNativeFireAndForget('stageon_setPluginParams', id, bypassed, mix);
}

export async function nativeOpenPluginEditor(id: string): Promise<{ ok: boolean; error?: string }> {
  if (!isNativeJuce()) {
    return { ok: false, error: 'Interface do plugin disponivel apenas no app nativo.' };
  }
  const raw = await callNative<string>('stageon_openPluginEditor', id);
  if (typeof raw !== 'string') return { ok: false, error: 'Sem resposta do host nativo.' };
  try {
    return JSON.parse(raw) as { ok: boolean; error?: string };
  } catch {
    return { ok: false, error: 'Resposta invalida ao abrir editor.' };
  }
}

export async function nativeSerializePluginRack(): Promise<string> {
  if (!isNativeJuce()) return '[]';
  const raw = await callNative<string>('stageon_serializePluginRack');
  return typeof raw === 'string' && raw.length > 0 ? raw : '[]';
}

export async function nativeRestorePluginRack(json: string): Promise<{ ok: boolean; error?: string }> {
  if (!isNativeJuce()) return { ok: false };
  const raw = await callNative<string>('stageon_restorePluginRack', json);
  if (typeof raw !== 'string') return { ok: false };
  try {
    return JSON.parse(raw) as { ok: boolean; error?: string };
  } catch {
    return { ok: false };
  }
}

export interface NativeMidiInputInfo {
  id: string;
  name: string;
  enabled: boolean;
}

export interface NativeAudioState {
  isStandalone?: boolean;
  hasControlPanel?: boolean;
  ok?: boolean;
  error?: string;
  deviceType?: string;
  deviceTypes?: string[];
  outputDeviceName?: string;
  outputDevices?: string[];
  inputDeviceName?: string;
  sampleRate?: number;
  sampleRates?: number[];
  bufferSize?: number;
  bufferSizes?: number[];
  midiInputs?: NativeMidiInputInfo[];
}

export async function nativeGetAudioState(): Promise<NativeAudioState | null> {
  if (!isNativeJuce()) return null;
  const raw = await callNative<string>('stageon_getAudioState');
  if (typeof raw !== 'string' || !raw) return null;
  try {
    return JSON.parse(raw) as NativeAudioState;
  } catch {
    return null;
  }
}

export async function nativeSetAudioSettings(payload: {
  deviceType?: string;
  outputDeviceName?: string;
  sampleRate?: number;
  bufferSize?: number;
  midiDeviceId?: string;
}): Promise<NativeAudioState | null> {
  if (!isNativeJuce()) return null;
  const raw = await callNative<string>('stageon_setAudioSettings', JSON.stringify(payload));
  if (typeof raw !== 'string' || !raw) return null;
  try {
    return JSON.parse(raw) as NativeAudioState;
  } catch {
    return null;
  }
}

export async function nativeOpenAudioSettings(): Promise<boolean> {
  if (!isNativeJuce()) return false;
  return Boolean(await callNative<boolean>('stageon_openAudioSettings'));
}

export async function nativeOpenAudioControlPanel(): Promise<boolean> {
  if (!isNativeJuce()) return false;
  return Boolean(await callNative<boolean>('stageon_openAudioControlPanel'));
}

export interface NativePresetFileSaveResult {
  ok?: boolean;
  cancelled?: boolean;
  path?: string;
  fileName?: string;
  error?: string;
}

export interface NativePresetFileOpenResult {
  ok?: boolean;
  cancelled?: boolean;
  fileName?: string;
  content?: string;
  error?: string;
}

export async function nativeSavePresetFile(
  suggestedName: string,
  content: string
): Promise<NativePresetFileSaveResult> {
  if (!isNativeJuce()) return { cancelled: true };
  const raw = await callNative<string>('stageon_savePresetFile', suggestedName, content);
  if (typeof raw !== 'string') return { ok: false, error: 'Sem resposta ao salvar arquivo.' };
  try {
    return JSON.parse(raw) as NativePresetFileSaveResult;
  } catch {
    return { ok: false, error: 'Resposta invalida ao salvar arquivo.' };
  }
}

export async function nativeOpenPresetFile(): Promise<NativePresetFileOpenResult> {
  if (!isNativeJuce()) return { cancelled: true };
  const raw = await callNative<string>('stageon_openPresetFile');
  if (typeof raw !== 'string') return { ok: false, error: 'Sem resposta ao abrir arquivo.' };
  try {
    return JSON.parse(raw) as NativePresetFileOpenResult;
  } catch {
    return { ok: false, error: 'Resposta invalida ao abrir arquivo.' };
  }
}

export async function nativeCheckPathsExist(paths: string[]): Promise<boolean[]> {
  if (!isNativeJuce() || paths.length === 0) return paths.map(() => true);
  const raw = await callNative<string>('stageon_checkPathsExist', JSON.stringify(paths));
  if (typeof raw !== 'string') return paths.map(() => true);
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(Boolean) : paths.map(() => true);
  } catch {
    return paths.map(() => true);
  }
}
