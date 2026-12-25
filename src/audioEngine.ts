import { FilterModel, Mod1Type, Mod2Type, ReverbType } from './types';
import {
  NativeLevelsSnapshot,
  NativeLoadSummary,
  Sf2PresetInfo,
  callNativeFireAndForget,
  isNativeJuce,
  nativeGetLevels,
  nativeLoadChannelByLibraryId,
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
  private masterVolume = 0.85;
  private masterMuted = false;
  private drumVolume = 0.85;
  private lastLoadError: string | null = null;
  private nativeLevels: NativeLevelsSnapshot | null = null;
  private levelPollTimer: ReturnType<typeof setInterval> | null = null;
  private levelPollInFlight = false;
  private eventPollTimer: ReturnType<typeof setInterval> | null = null;
  private eventPollInFlight = false;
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

  private ensurePolling() {
    if (!isNativeJuce()) return;

    if (this.levelPollTimer === null) {
      this.levelPollTimer = setInterval(() => {
        if (this.levelPollInFlight) return;
        this.levelPollInFlight = true;
        nativeGetLevels()
          .then((snap) => {
            if (snap) this.nativeLevels = snap;
          })
          .finally(() => {
            this.levelPollInFlight = false;
          });
      }, 33);
    }

    if (this.eventPollTimer === null) {
      this.eventPollTimer = setInterval(() => {
        if (this.eventPollInFlight) return;
        this.eventPollInFlight = true;
        nativePollLoadEvents()
          .then((events) => {
            for (const ev of events) {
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
          });
      }, 80);
    }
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
    this.ensurePolling();
    const res = await nativeLoadChannelByLibraryId(
      this.channelIdToIndex(channelId),
      libraryId,
      bank,
      preset,
      nativePath
    );
    if (!res.ok) {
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

    this.ensurePolling();
    const res = await nativeUploadFile(file, 'channel', this.channelIdToIndex(channelId));
    if (!res.ok) {
      this.lastLoadError = res.error || `Nao foi possivel enviar ${file.name} ao motor nativo.`;
      return false;
    }
    return true;
  }

  public clearChannelBuffer(channelId: string) {
    this.channelPresets.delete(channelId);
    if (!isNativeJuce()) return;
    callNativeFireAndForget('stageon_clearChannel', this.channelIdToIndex(channelId));
  }

  public setChannelParams(channelId: string, params: ChannelFxParams) {
    if (!isNativeJuce()) return;
    this.ensurePolling();
    const chIdx = this.channelIdToIndex(channelId);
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
    callNativeFireAndForget('stageon_setChannelParams', chIdx, JSON.stringify(nativeCfg));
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
    this.ensurePolling();
    const res = await nativeUploadFile(file, 'pad', 0);
    if (!res.ok) {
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
    const firstFreq = frequencies[0] || 130.81;
    const baseMidi = Math.round(69 + 12 * Math.log2(firstFreq / 440));
    const rootMidi = Math.max(12, Math.min(108, baseMidi + Math.round(octave) * 12));
    const shimmer = plusOctave ? 0.85 : plusFifth ? 0.55 : 0.2;
    const toneMode = plusFifth ? 1 : 0;
    const effVol = Math.max(0, Math.min(1, level * volume));
    callNativeFireAndForget('stageon_setContinuousPad', enabled, rootMidi, effVol, cutoff, shimmer, toneMode);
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
    this.ensurePolling();
    const res = await nativeUploadFile(file, 'drum', padIndex);
    if (!res.ok) {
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
    callNativeFireAndForget('stageon_setMaster', this.masterVolume, this.masterMuted);
  }

  public setMasterMuted(muted: boolean) {
    this.masterMuted = muted;
    if (!isNativeJuce()) return;
    callNativeFireAndForget('stageon_setMaster', this.masterVolume, this.masterMuted);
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
