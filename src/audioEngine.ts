import { FilterModel, Mod1Type, Mod2Type, ReverbType } from './types';
import {
  NativeDrumPickResult,
  NativeLevelsSnapshot,
  NativeLoadSummary,
  Sf2PresetInfo,
  callNativeFireAndForget,
  hasNativeFunction,
  isNativeJuce,
  nativeGetLevels,
  nativeLoadChannelByLibraryId,
  nativePickContinuousPadFile,
  nativePickDrumPadFiles,
  nativePollLoadEvents,
  nativeUploadFile,
} from './utils/nativeBridge';

/**
 * 100% Native C++ JUCE Audio Engine Bridge for Stage On.
 *
 * ZERO Web Audio API usage. ZERO JavaScript audio synthesis or decoding.
 * All audio playback, decoding (.WAV/.AIFF/.FLAC/.OGG/.MP3/.SF2/.SF3/.SFZ + Nord CBIN inspection),
 * polyphony, envelopes, loops, FX, metering, and Patch Remain execute natively in C++20 / JUCE 8
 * with asynchronous background-thread disk reading and lock-safe real-time processing.
 */

export interface ChannelFxParams {
  volume: number;
  pan: number;
  audible: boolean;
  fxEnabled: boolean;
  cutoffHz: number;
  resonance: number;
  mod1: {
    enabled: boolean;
    type: Mod1Type;
    rate: number;
    amount: number;
  };
  ampEq: {
    enabled: boolean;
    model: FilterModel;
    drive: number;
    bass: number;
    mid: number;
    treble: number;
    midFreq: number;
  };
  delay: {
    enabled: boolean;
    delayMs: number;
    feedback: number;
    dryWet: number;
    pingPong: boolean;
    filter?: number;
    analog?: number;
  };
  mod2: {
    enabled: boolean;
    type: Mod2Type;
    rate: number;
    amount: number;
  };
  comp: {
    enabled: boolean;
    amount: number;
    fast: boolean;
  };
  reverb: {
    enabled: boolean;
    type: ReverbType;
    dryWet: number;
    bright: boolean;
  };
  magic1?: {
    enabled: boolean;
    amount: number;
    sync?: boolean;
  };
  magic2?: {
    enabled: boolean;
    amount: number;
  };
  nativeMeta?: {
    power: boolean;
    mute: boolean;
    solo: boolean;
    midiChannel: number;
    splitLo: number;
    splitHi: number;
    octave: number;
    plusOctave?: boolean;
    plusOctaveShift?: number;
    transpose: number;
    vst3Enabled?: boolean;
    vst3Send?: number;
  };
}

export interface ChannelPresetState {
  libraryId?: string;
  bank: number;
  preset: number;
  presetName: string;
  bankName?: string;
  format?: string;
  has24Bit?: boolean;
  zoneCount?: number;
  availablePresets: Sf2PresetInfo[];
}

type LoadEventListener = (event: NativeLoadSummary) => void;

class NativeAudioEngineBridge {
  private masterVolume = 0.80;
  private masterMuted = false;
  private masterBoost = false;
  private drumVolume = 0.80;
  private lastLoadError: string | null = null;
  private nativeLevels: NativeLevelsSnapshot | null = null;
  private levelPollTimer: ReturnType<typeof setTimeout> | null = null;
  private levelPollInFlight = false;
  private lastAudioActivityAt = 0;
  private eventPollTimer: ReturnType<typeof setTimeout> | null = null;
  private eventPollInFlight = false;
  private pendingLoadCount = 0;
  private lastChannelCfgJson: Map<number, string> = new Map();
  private lastChannelMixKey: Map<number, string> = new Map();
  private pendingChannelCfg: Map<number, ChannelFxParams> = new Map();
  private channelCfgRafId: number | ReturnType<typeof setTimeout> | null = null;
  private loadListeners: Set<LoadEventListener> = new Set();
  private channelPresets: Map<string, ChannelPresetState> = new Map();

  private channelIdToIndex(channelId: string): number {
    const num = Number(channelId.replace('ch', ''));
    if (Number.isFinite(num) && num >= 1 && num <= 7) {
      return Math.floor(num) - 1;
    }
    return 0;
  }

  private indexToChannelId(idx: number): string {
    return `ch${idx + 1}`;
  }

  public init() {
    this.ensurePolling();
  }

  public isUsingNativeEngine(): boolean {
    return isNativeJuce();
  }

  public getLastLoadError(): string | null {
    return this.lastLoadError;
  }

  public onLoadEvent(listener: LoadEventListener): () => void {
    this.loadListeners.add(listener);
    this.ensurePolling();
    return () => {
      this.loadListeners.delete(listener);
    };
  }

  public getChannelPresetState(channelId: string): ChannelPresetState | null {
    return this.channelPresets.get(channelId) || null;
  }

  private scheduleEventPoll(delayMs: number) {
    if (!isNativeJuce()) return;
    if (this.eventPollTimer !== null) {
      clearTimeout(this.eventPollTimer);
    }
    this.eventPollTimer = setTimeout(() => {
      this.eventPollTimer = null;
      if (this.eventPollInFlight) {
        this.scheduleEventPoll(this.pendingLoadCount > 0 ? 80 : 800);
        return;
      }
      if (typeof document !== 'undefined' && document.hidden && this.pendingLoadCount === 0) {
        this.scheduleEventPoll(800);
        return;
      }
      this.eventPollInFlight = true;
      let sawEvents = false;
      nativePollLoadEvents()
        .then((events) => {
          sawEvents = events.length > 0;
          for (const ev of events) {
            if (ev.status === 'loaded' || ev.status === 'failed' || ev.status === 'cancelled') {
              this.pendingLoadCount = Math.max(0, this.pendingLoadCount - 1);
            }
            if (ev.target === 'channel' && typeof ev.targetIndex === 'number' && ev.targetIndex >= 0) {
              const chId = this.indexToChannelId(ev.targetIndex);
              if (ev.status === 'loaded') {
                this.channelPresets.set(chId, {
                  libraryId: ev.id,
                  bank: ev.bank ?? 0,
                  preset: ev.preset ?? 0,
                  presetName: ev.presetName || ev.fileName || '',
                  bankName: ev.bankName,
                  format: ev.format,
                  has24Bit: ev.has24Bit,
                  zoneCount: ev.zoneCount,
                  availablePresets: ev.availablePresets || [],
                });
                this.lastLoadError = null;
              } else if (ev.status === 'failed') {
                this.lastLoadError = ev.error || 'Falha ao carregar timbre no motor nativo C++.';
              }
            } else if (ev.status === 'failed') {
              this.lastLoadError = ev.error || 'Falha ao carregar arquivo de audio no motor nativo C++.';
            }

            this.loadListeners.forEach((fn) => fn(ev));
          }
        })
        .finally(() => {
          this.eventPollInFlight = false;
          this.scheduleEventPoll(this.pendingLoadCount > 0 || sawEvents ? 80 : 800);
        });
    }, delayMs);
  }

  private snapshotHasSignal(snap: NativeLevelsSnapshot | null): boolean {
    if (!snap) return false;
    if (
      snap.master[0] > 0.001 ||
      snap.master[1] > 0.001 ||
      snap.drum[0] > 0.001 ||
      snap.drum[1] > 0.001 ||
      snap.pad[0] > 0.001 ||
      snap.pad[1] > 0.001
    ) {
      return true;
    }
    return snap.channels.some((pair) => pair[0] > 0.001 || pair[1] > 0.001);
  }

  private markAudioActivity() {
    const now = Date.now();
    const wasIdle = now - this.lastAudioActivityAt >= 1500;
    this.lastAudioActivityAt = now;
    if (wasIdle && !this.levelPollInFlight && isNativeJuce()) {
      this.scheduleLevelPoll(16);
    }
  }

  private scheduleLevelPoll(delayMs: number) {
    if (!isNativeJuce()) return;
    if (this.levelPollTimer !== null) {
      clearTimeout(this.levelPollTimer);
    }
    this.levelPollTimer = setTimeout(() => {
      this.levelPollTimer = null;
      if (this.levelPollInFlight) {
        this.scheduleLevelPoll(50);
        return;
      }
      if (typeof document !== 'undefined' && document.hidden) {
        this.scheduleLevelPoll(600);
        return;
      }
      this.levelPollInFlight = true;
      nativeGetLevels()
        .then((snap) => {
          if (snap) this.nativeLevels = snap;
        })
        .finally(() => {
          this.levelPollInFlight = false;
          const recentlyActive =
            this.snapshotHasSignal(this.nativeLevels) ||
            Date.now() - this.lastAudioActivityAt < 1500;
          this.scheduleLevelPoll(recentlyActive ? 50 : 250);
        });
    }, delayMs);
  }

  private ensurePolling() {
    if (!isNativeJuce()) return;

    if (this.levelPollTimer === null && !this.levelPollInFlight) {
      this.scheduleLevelPoll(50);
    }

    if (this.eventPollTimer === null && !this.eventPollInFlight) {
      this.scheduleEventPoll(this.pendingLoadCount > 0 ? 80 : 800);
    }
  }

  public getSystemStats(): { cpu: number; ramMb: number } {
    return {
      cpu: this.nativeLevels?.cpu ?? 0,
      ramMb: this.nativeLevels?.ram ?? 0,
    };
  }

  public beginPresetTransition() {
    if (!isNativeJuce()) return;
    callNativeFireAndForget('stageon_beginPresetTransition');
  }

  public async loadChannelNativeById(
    channelId: string,
    libraryId: string,
    bank = -1,
    preset = -1,
    nativePath = ''
  ): Promise<{ ok: boolean; error?: string }> {
    this.lastLoadError = null;
    if (!isNativeJuce()) {
      this.lastLoadError = 'O motor de audio roda 100% em C++ nativo. Abra o app instalado (Windows/macOS) para reproduzir.';
      return { ok: false, error: this.lastLoadError };
    }
    this.pendingLoadCount += 1;
    this.ensurePolling();
    this.scheduleEventPoll(80);
    const res = await nativeLoadChannelByLibraryId(
      this.channelIdToIndex(channelId),
      libraryId,
      bank,
      preset,
      nativePath
    );
    if (!res.ok) {
      this.pendingLoadCount = Math.max(0, this.pendingLoadCount - 1);
      this.lastLoadError = res.error || 'Falha ao solicitar carregamento nativo.';
      return { ok: false, error: this.lastLoadError };
    }
    return { ok: true };
  }

  public async selectChannelPreset(channelId: string, bank: number, preset: number): Promise<boolean> {
    const state = this.channelPresets.get(channelId);
    if (!state?.libraryId) return false;
    const res = await this.loadChannelNativeById(channelId, state.libraryId, bank, preset);
    return res.ok;
  }

  public async loadChannelFile(channelId: string, file?: File): Promise<boolean> {
    this.lastLoadError = null;
    if (!file) {
      this.clearChannelBuffer(channelId);
      return false;
    }

    if (!isNativeJuce()) {
      this.lastLoadError = 'O motor de audio e 100% nativo em C++ (sem Web Audio API). Abra o app instalado para reproduzir.';
      return false;
    }

    this.pendingLoadCount += 1;
    this.ensurePolling();
    this.scheduleEventPoll(80);
    const res = await nativeUploadFile(file, 'channel', this.channelIdToIndex(channelId));
    if (!res.ok) {
      this.pendingLoadCount = Math.max(0, this.pendingLoadCount - 1);
      this.lastLoadError = res.error || `Nao foi possivel enviar ${file.name} ao motor nativo.`;
      return false;
    }
    return true;
  }

  public clearChannelBuffer(channelId: string) {
    this.channelPresets.delete(channelId);
    const chIdx = this.channelIdToIndex(channelId);
    this.lastChannelCfgJson.delete(chIdx);
    this.lastChannelMixKey.delete(chIdx);
    this.pendingChannelCfg.delete(chIdx);
    if (!isNativeJuce()) return;
    callNativeFireAndForget('stageon_clearChannel', chIdx);
  }

  public setChannelMix(
    channelId: string,
    power: boolean,
    mute: boolean,
    solo: boolean,
    volume: number,
    pan: number
  ) {
    if (!isNativeJuce()) return;
    this.ensurePolling();
    const chIdx = this.channelIdToIndex(channelId);
    const key = `${power ? 1 : 0}|${mute ? 1 : 0}|${solo ? 1 : 0}|${volume.toFixed(4)}|${pan.toFixed(4)}`;
    if (this.lastChannelMixKey.get(chIdx) === key) return;
    this.lastChannelMixKey.set(chIdx, key);
    callNativeFireAndForget('stageon_setChannelMix', chIdx, power, mute, solo, volume, pan);
  }

  private flushChannelConfig(chIdx: number, params: ChannelFxParams) {
    const nativeCfg = {
      power: params.nativeMeta?.power ?? true,
      mute: params.nativeMeta?.mute ?? !params.audible,
      solo: params.nativeMeta?.solo ?? false,
      volume: params.volume,
      pan: params.pan,
      cutoffHz: params.cutoffHz,
      resonance: params.resonance,
      midiChannel: params.nativeMeta?.midiChannel ?? 0,
      splitLo: params.nativeMeta?.splitLo ?? 21,
      splitHi: params.nativeMeta?.splitHi ?? 108,
      octave: params.nativeMeta?.octave ?? 0,
      plusOctave: params.nativeMeta?.plusOctave ?? false,
      plusOctaveShift: params.nativeMeta?.plusOctaveShift ?? 1,
      transpose: params.nativeMeta?.transpose ?? 0,
      fxEnabled: params.fxEnabled,
      mod1Type: params.mod1.type,
      mod1Rate: params.mod1.rate,
      mod1Amount: params.mod1.enabled ? params.mod1.amount : 0,
      ampModel: params.ampEq.model,
      drive: params.ampEq.enabled ? params.ampEq.drive : 0,
      ampBass: params.ampEq.enabled ? params.ampEq.bass : 0.5,
      ampMid: params.ampEq.enabled ? params.ampEq.mid : 0.5,
      ampTreble: params.ampEq.enabled ? params.ampEq.treble : 0.5,
      ampMidFreq: params.ampEq.midFreq,
      delayWet: params.delay.enabled ? params.delay.dryWet : 0,
      delayMs: params.delay.delayMs,
      delayFeedback: params.delay.feedback,
      delayPingPong: params.delay.pingPong,
      delayFilter: params.delay.filter ?? 0,
      delayAnalog: params.delay.analog ?? 0,
      compAmount: params.comp.enabled ? params.comp.amount : 0,
      compFast: params.comp.fast,
      mod2Type: params.mod2.type,
      mod2Rate: params.mod2.rate,
      chorusWet: params.mod2.enabled ? params.mod2.amount : 0,
      reverbType: params.reverb.type,
      reverbBright: params.reverb.bright,
      reverbWet: params.reverb.enabled ? params.reverb.dryWet : 0,
      magic1Amount: params.magic1?.enabled ? params.magic1.amount : 0,
      magic2Amount: params.magic2?.enabled ? params.magic2.amount : 0,
      magic1Sync: params.magic1?.sync ?? false,
      vst3Enabled: params.nativeMeta?.vst3Enabled ?? false,
      vst3Send: params.nativeMeta?.vst3Send ?? 1,
    };
    const json = JSON.stringify(nativeCfg);
    if (this.lastChannelCfgJson.get(chIdx) === json) return;
    this.lastChannelCfgJson.set(chIdx, json);
    callNativeFireAndForget('stageon_setChannelParams', chIdx, json);
  }

  public setChannelParams(channelId: string, params: ChannelFxParams) {
    if (!isNativeJuce()) return;
    this.ensurePolling();
    const chIdx = this.channelIdToIndex(channelId);
    this.pendingChannelCfg.set(chIdx, params);
    if (this.channelCfgRafId !== null) return;

    const flushAll = () => {
      this.channelCfgRafId = null;
      if (this.pendingChannelCfg.size === 0) return;
      const entries = Array.from(this.pendingChannelCfg.entries());
      this.pendingChannelCfg.clear();
      for (const [idx, cfg] of entries) {
        this.flushChannelConfig(idx, cfg);
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      this.channelCfgRafId = requestAnimationFrame(flushAll);
    } else {
      this.channelCfgRafId = setTimeout(flushAll, 16);
    }
  }

  public getChannelLevels(channelId: string): { l: number; r: number } {
    if (!isNativeJuce()) return { l: 0, r: 0 };
    const idx = this.channelIdToIndex(channelId);
    const pair = this.nativeLevels?.channels?.[idx];
    return pair ? { l: pair[0], r: pair[1] } : { l: 0, r: 0 };
  }

  public noteOn(
    channelId: string,
    midiNote: number,
    _frequency: number,
    velocity: number,
    _engineType?: string,
    _params?: Record<string, unknown>,
    _channelState?: { volume: number; pan: number; audible: boolean }
  ): string | null {
    if (!isNativeJuce()) return null;
    this.ensurePolling();
    this.markAudioActivity();
    const chIdx = this.channelIdToIndex(channelId);
    const vel01 = Math.max(0.05, Math.min(1, velocity / 127));
    callNativeFireAndForget('stageon_noteOn', chIdx, midiNote, vel01);
    return `n-${chIdx}-${midiNote}`;
  }

  public noteOffVoice(
    voiceId?: string | null,
    fallbackChannelId?: string,
    fallbackMidiNote?: number,
    _immediate = false
  ) {
    if (!isNativeJuce()) return;
    if (voiceId && voiceId.startsWith('n-')) {
      const parts = voiceId.split('-');
      const chIdx = Number(parts[1]);
      const note = Number(parts[2]);
      if (Number.isFinite(chIdx) && Number.isFinite(note)) {
        callNativeFireAndForget('stageon_noteOff', chIdx, note);
        return;
      }
    }
    if (fallbackChannelId !== undefined && fallbackMidiNote !== undefined) {
      callNativeFireAndForget('stageon_noteOff', this.channelIdToIndex(fallbackChannelId), fallbackMidiNote);
    }
  }

  public noteOff(channelId: string, midiNote: number, _immediate = false) {
    if (!isNativeJuce()) return;
    callNativeFireAndForget('stageon_noteOff', this.channelIdToIndex(channelId), midiNote);
  }

  public async loadPadFile(file?: File): Promise<boolean> {
    this.lastLoadError = null;
    if (!file) {
      this.clearPadBuffer();
      return false;
    }
    if (!isNativeJuce()) {
      this.lastLoadError = 'O motor de audio e 100% nativo em C++ (sem Web Audio API).';
      return false;
    }
    this.pendingLoadCount += 1;
    this.ensurePolling();
    this.scheduleEventPoll(80);
    const res = await nativeUploadFile(file, 'pad', 0);
    if (!res.ok) {
      this.pendingLoadCount = Math.max(0, this.pendingLoadCount - 1);
      this.lastLoadError = res.error || `Nao foi possivel carregar ${file.name} no pad nativo.`;
      return false;
    }
    return true;
  }

  public clearPadBuffer() {
    if (!isNativeJuce()) return;
    callNativeFireAndForget('stageon_clearPad');
  }

  public getPadLevels(): { l: number; r: number } {
    if (!isNativeJuce()) return { l: 0, r: 0 };
    const pair = this.nativeLevels?.pad;
    return pair ? { l: pair[0], r: pair[1] } : { l: 0, r: 0 };
  }

  public setContinuousPad(
    enabled: boolean,
    _notes: string[],
    frequencies: number[],
    level: number,
    cutoff: number,
    plusFifth = false,
    plusOctave = false,
    volume = 1,
    octave = 0
  ) {
    if (!isNativeJuce()) return;
    this.ensurePolling();
    if (enabled) this.markAudioActivity();
    const firstFreq = frequencies[0] || 130.81;
    const baseMidi = Math.round(69 + 12 * Math.log2(firstFreq / 440));
    const rootMidi = Math.max(12, Math.min(108, baseMidi + Math.round(octave) * 12));
    const shimmer = plusOctave ? 0.85 : plusFifth ? 0.55 : 0.2;
    const toneMode = plusFifth ? 1 : 0;
    const effVol = Math.max(0, Math.min(1, level * volume));
    callNativeFireAndForget('stageon_setContinuousPad', enabled, rootMidi, effVol, cutoff, shimmer, toneMode);
  }

  public canUseNativePadPicker(): boolean {
    return hasNativeFunction('stageon_pickContinuousPadFile');
  }

  public async pickContinuousPadFile(): Promise<NativeLoadSummary> {
    this.lastLoadError = null;
    const res = await nativePickContinuousPadFile();
    if (!res.cancelled && res.ok) {
      this.pendingLoadCount += 1;
      this.ensurePolling();
      this.scheduleEventPoll(80);
    } else if (!res.cancelled && res.error) {
      this.lastLoadError = res.error;
    }
    return res;
  }

  public canUseNativeDrumPicker(): boolean {
    return hasNativeFunction('stageon_pickDrumPadFiles');
  }

  public async pickDrumPadFiles(
    startPadIndex: number,
    allowMultiple: boolean
  ): Promise<NativeDrumPickResult> {
    this.lastLoadError = null;
    const res = await nativePickDrumPadFiles(startPadIndex, allowMultiple);
    if (!res.cancelled && res.ok && res.files && res.files.length > 0) {
      this.pendingLoadCount += res.files.length;
      this.ensurePolling();
      this.scheduleEventPoll(80);
    }
    return res;
  }

  public async loadDrumPadFile(padIndex: number, file?: File): Promise<boolean> {
    this.lastLoadError = null;
    if (!file) {
      this.clearDrumPadBuffer(padIndex);
      return false;
    }
    if (!isNativeJuce()) {
      this.lastLoadError = 'O motor de audio e 100% nativo em C++ (sem Web Audio API).';
      return false;
    }
    this.pendingLoadCount += 1;
    this.ensurePolling();
    this.scheduleEventPoll(80);
    const res = await nativeUploadFile(file, 'drum', padIndex);
    if (!res.ok) {
      this.pendingLoadCount = Math.max(0, this.pendingLoadCount - 1);
      this.lastLoadError = res.error || `Nao foi possivel carregar ${file.name} no pad de bateria.`;
      return false;
    }
    return true;
  }

  public clearDrumPadBuffer(padIndex: number) {
    if (!isNativeJuce()) return;
    callNativeFireAndForget('stageon_clearDrumPad', padIndex);
  }

  public setDrumVolume(val: number) {
    this.drumVolume = Math.max(0, Math.min(1, val));
    if (!isNativeJuce()) return;
    callNativeFireAndForget('stageon_setDrumVolume', this.drumVolume);
  }

  public triggerDrumPad(padIndex: number, velocity = 127): boolean {
    if (!isNativeJuce()) return false;
    this.ensurePolling();
    this.markAudioActivity();
    callNativeFireAndForget('stageon_triggerDrumPad', padIndex, Math.max(0.05, Math.min(1, velocity / 127)));
    return true;
  }

  public getDrumLevels(): { l: number; r: number } {
    if (!isNativeJuce()) return { l: 0, r: 0 };
    const pair = this.nativeLevels?.drum;
    return pair ? { l: pair[0], r: pair[1] } : { l: 0, r: 0 };
  }

  public panic() {
    if (!isNativeJuce()) return;
    callNativeFireAndForget('stageon_panic');
  }

  public getMasterLevels(): { l: number; r: number } {
    if (!isNativeJuce()) return { l: 0, r: 0 };
    const pair = this.nativeLevels?.master;
    return pair ? { l: pair[0], r: pair[1] } : { l: 0, r: 0 };
  }

  public setMasterVolume(val: number) {
    this.masterVolume = Math.max(0, Math.min(1, val));
    if (!isNativeJuce()) return;
    callNativeFireAndForget('stageon_setMaster', this.masterVolume, this.masterMuted, this.masterBoost);
  }

  public setMasterMuted(muted: boolean) {
    this.masterMuted = muted;
    if (!isNativeJuce()) return;
    callNativeFireAndForget('stageon_setMaster', this.masterVolume, this.masterMuted, this.masterBoost);
  }

  public setMasterBoost(enabled: boolean) {
    this.masterBoost = enabled;
    if (!isNativeJuce()) return;
    callNativeFireAndForget('stageon_setMaster', this.masterVolume, this.masterMuted, this.masterBoost);
  }

  public setMasterEq(lowDb: number, midDb: number, highDb: number) {
    if (!isNativeJuce()) return;
    callNativeFireAndForget('stageon_setMasterEq', lowDb, midDb, highDb);
  }

  public setGlobalBpm(bpm: number) {
    if (!isNativeJuce()) return;
    callNativeFireAndForget('stageon_setGlobalBpm', Math.max(40, Math.min(240, bpm)));
  }

  public setMidiCC(channelId: string, ccNumber: number, value01: number) {
    if (!isNativeJuce()) return;
    callNativeFireAndForget(
      'stageon_setMidiCC',
      this.channelIdToIndex(channelId),
      ccNumber,
      Math.max(0, Math.min(1, value01))
    );
  }

  public setPitchBend(channelId: string, norm01: number) {
    if (!isNativeJuce()) return;
    callNativeFireAndForget(
      'stageon_setPitchBend',
      this.channelIdToIndex(channelId),
      Math.max(0, Math.min(1, norm01))
    );
  }
}

export const audioEngine = new NativeAudioEngineBridge();
