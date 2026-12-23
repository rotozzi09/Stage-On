import { FilterModel, Mod1Type, Mod2Type, ReverbType } from './types';

/**
 * Audio Engine Manager for Stage On (Browser Preview Bridge)
 *
 * All synthetic/fake oscillator timbres have been removed.
 * Only real user-loaded audio sample files play sound through each channel's
 * isolated stereo FX bus:
 *   Input -> Cut/Off Filter -> MOD 1 (Trem / Auto-Pan / Ring Mod / Wah / Pump)
 *   -> AMP / EQ (Drive WaveShaper + 3-Band EQ / LP-HP SVF) -> Compressor (Fast Attack + Makeup)
 *   -> MOD 2 (Chorus / Flanger / Phaser / Vibe / Ensemble / Spin)
 *   -> [Dry, Stereo/Ping-Pong Delay, Typed Stereo Reverb Convolver]
 *   -> Channel Gain -> Stereo Pan -> Master Limiter & Real L/R Analysers.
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
}

interface ChannelBus {
  input: GainNode;
  filter: BiquadFilterNode;

  // MOD 1 stage
  mod1Dry: GainNode;
  mod1Filter: BiquadFilterNode;
  mod1FilterWet: GainNode;
  mod1Gain: GainNode;
  mod1Panner: StereoPannerNode;
  mod1Lfo: OscillatorNode;
  mod1LfoGain: GainNode;
  mod1LfoFilterGain: GainNode;
  mod1LfoPanGain: GainNode;

  // AMP / EQ stage
  ampDrive: WaveShaperNode;
  ampLow: BiquadFilterNode;
  ampMid: BiquadFilterNode;
  ampHigh: BiquadFilterNode;
  ampOutGain: GainNode;

  // COMP stage
  comp: DynamicsCompressorNode;
  compMakeup: GainNode;

  // MOD 2 stage (Stereo Modulation)
  mod2Dry: GainNode;
  mod2WetInput: GainNode;
  mod2DelayL: DelayNode;
  mod2DelayR: DelayNode;
  mod2FbL: GainNode;
  mod2FbR: GainNode;
  mod2Allpasses: BiquadFilterNode[];
  mod2DelayPathGain: GainNode;
  mod2PhaserPathGain: GainNode;
  mod2Merger: ChannelMergerNode;
  mod2WetGain: GainNode;
  mod2LfoL: OscillatorNode;
  mod2LfoR: OscillatorNode;
  mod2LfoDelayGainL: GainNode;
  mod2LfoDelayGainR: GainNode;
  mod2LfoPhaserGain: GainNode;

  // Post-FX Bus
  postFx: GainNode;

  // Stereo / Ping-Pong Delay stage
  delaySend: GainNode;
  delayFilter: BiquadFilterNode;
  delayL: DelayNode;
  delayR: DelayNode;
  delayFeedback: GainNode;
  delayMerger: ChannelMergerNode;
  delayWet: GainNode;

  // Per-channel Stereo Reverb stage
  reverbSend: GainNode;
  reverbTone: BiquadFilterNode;
  reverbConvolver: ConvolverNode;
  reverbWet: GainNode;
  currentReverbType: ReverbType;

  // Channel output & metering
  gain: GainNode;
  panner: StereoPannerNode;
  splitter: ChannelSplitterNode;
  analyserL: AnalyserNode;
  analyserR: AnalyserNode;
  dataL: Float32Array<ArrayBuffer>;
  dataR: Float32Array<ArrayBuffer>;
  buffer: AudioBuffer | null;
  lastActivityTime: number;
  disposeTimer?: ReturnType<typeof setTimeout>;
}

interface ActiveSampleVoice {
  voiceId: string;
  generation: number;
  channelId: string;
  midiNote: number;
  bus: ChannelBus;
  source: AudioBufferSourceNode;
  gain: GainNode;
  releaseTimer?: ReturnType<typeof setTimeout>;
}

interface PadVoiceGroup {
  sources: AudioBufferSourceNode[];
  groupGain: GainNode;
  cleanupTimer?: ReturnType<typeof setTimeout>;
}

const DECODABLE_EXTENSIONS = new Set(['wav', 'aif', 'aiff', 'ogg', 'flac', 'mp3', 'm4a']);

function makeDriveCurve(drive: number): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const curve = new Float32Array(new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT));
  const k = 1 + Math.max(0, Math.min(1, drive)) * 28;
  const norm = Math.tanh(k);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(k * x) / norm;
  }
  return curve;
}

class AudioEngineManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterLimiter: DynamicsCompressorNode | null = null;
  private masterSplitter: ChannelSplitterNode | null = null;
  private masterAnalyserL: AnalyserNode | null = null;
  private masterAnalyserR: AnalyserNode | null = null;
  private masterDataL: Float32Array<ArrayBuffer> | null = null;
  private masterDataR: Float32Array<ArrayBuffer> | null = null;
  private masterVolume = 0.85;
  private masterMuted = false;

  private presetGeneration = 1;
  private voiceSeq = 0;
  private reverbImpulses: Map<ReverbType, AudioBuffer> = new Map();
  private channelBuses: Map<string, ChannelBus> = new Map();
  private spilloverBuses: Set<ChannelBus> = new Set();
  private cachedParams: Map<string, ChannelFxParams> = new Map();
  private activeVoices: Map<string, ActiveSampleVoice> = new Map();
  private decodedFileCache: WeakMap<File, AudioBuffer> = new WeakMap();

  private padBuffer: AudioBuffer | null = null;
  private padFilter: BiquadFilterNode | null = null;
  private padGain: GainNode | null = null;
  private padSplitter: ChannelSplitterNode | null = null;
  private padAnalyserL: AnalyserNode | null = null;
  private padAnalyserR: AnalyserNode | null = null;
  private padDataL: Float32Array<ArrayBuffer> | null = null;
  private padDataR: Float32Array<ArrayBuffer> | null = null;
  private activePadGroup: PadVoiceGroup | null = null;
  private fadingPadGroups: Set<PadVoiceGroup> = new Set();
  private activePadSignature = '';

  private drumBuffers: Map<number, AudioBuffer> = new Map();
  private drumGain: GainNode | null = null;
  private drumSplitter: ChannelSplitterNode | null = null;
  private drumAnalyserL: AnalyserNode | null = null;
  private drumAnalyserR: AnalyserNode | null = null;
  private drumDataL: Float32Array<ArrayBuffer> | null = null;
  private drumDataR: Float32Array<ArrayBuffer> | null = null;
  private drumVolume = 0.85;
  private activeDrumVoices: Set<AudioBufferSourceNode> = new Set();

  private isInitialized = false;

  public init() {
    if (this.isInitialized && this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      return;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterMuted ? 0 : this.masterVolume;

      this.masterLimiter = this.ctx.createDynamicsCompressor();
      this.masterLimiter.threshold.setValueAtTime(-3, this.ctx.currentTime);
      this.masterLimiter.knee.setValueAtTime(6, this.ctx.currentTime);
      this.masterLimiter.ratio.setValueAtTime(16, this.ctx.currentTime);
      this.masterLimiter.attack.setValueAtTime(0.002, this.ctx.currentTime);
      this.masterLimiter.release.setValueAtTime(0.18, this.ctx.currentTime);

      this.masterSplitter = this.ctx.createChannelSplitter(2);
      this.masterAnalyserL = this.ctx.createAnalyser();
      this.masterAnalyserR = this.ctx.createAnalyser();
      this.masterAnalyserL.fftSize = 256;
      this.masterAnalyserR.fftSize = 256;
      this.masterAnalyserL.smoothingTimeConstant = 0.55;
      this.masterAnalyserR.smoothingTimeConstant = 0.55;
      this.masterDataL = new Float32Array(
        new ArrayBuffer(this.masterAnalyserL.fftSize * Float32Array.BYTES_PER_ELEMENT)
      );
      this.masterDataR = new Float32Array(
        new ArrayBuffer(this.masterAnalyserR.fftSize * Float32Array.BYTES_PER_ELEMENT)
      );

      this.masterGain.connect(this.masterLimiter);
      this.masterLimiter.connect(this.ctx.destination);
      this.masterLimiter.connect(this.masterSplitter);
      this.masterSplitter.connect(this.masterAnalyserL, 0);
      this.masterSplitter.connect(this.masterAnalyserR, 1);

      this.padFilter = this.ctx.createBiquadFilter();
      this.padFilter.type = 'lowpass';
      this.padFilter.frequency.value = 2500;
      this.padFilter.Q.value = 0.7;

      this.padGain = this.ctx.createGain();
      this.padGain.gain.value = 0;

      this.padSplitter = this.ctx.createChannelSplitter(2);
      this.padAnalyserL = this.ctx.createAnalyser();
      this.padAnalyserR = this.ctx.createAnalyser();
      this.padAnalyserL.fftSize = 256;
      this.padAnalyserR.fftSize = 256;
      this.padAnalyserL.smoothingTimeConstant = 0.55;
      this.padAnalyserR.smoothingTimeConstant = 0.55;
      this.padDataL = new Float32Array(
        new ArrayBuffer(this.padAnalyserL.fftSize * Float32Array.BYTES_PER_ELEMENT)
      );
      this.padDataR = new Float32Array(
        new ArrayBuffer(this.padAnalyserR.fftSize * Float32Array.BYTES_PER_ELEMENT)
      );

      this.padFilter.connect(this.padGain);
      this.padGain.connect(this.masterGain);
      this.padGain.connect(this.padSplitter);
      this.padSplitter.connect(this.padAnalyserL, 0);
      this.padSplitter.connect(this.padAnalyserR, 1);

      // 16-Pad Drum Sampler Stereo Bus
      this.drumGain = this.ctx.createGain();
      this.drumGain.gain.value = this.drumVolume;
      this.drumSplitter = this.ctx.createChannelSplitter(2);
      this.drumAnalyserL = this.ctx.createAnalyser();
      this.drumAnalyserR = this.ctx.createAnalyser();
      this.drumAnalyserL.fftSize = 256;
      this.drumAnalyserR.fftSize = 256;
      this.drumAnalyserL.smoothingTimeConstant = 0.5;
      this.drumAnalyserR.smoothingTimeConstant = 0.5;
      this.drumDataL = new Float32Array(
        new ArrayBuffer(this.drumAnalyserL.fftSize * Float32Array.BYTES_PER_ELEMENT)
      );
      this.drumDataR = new Float32Array(
        new ArrayBuffer(this.drumAnalyserR.fftSize * Float32Array.BYTES_PER_ELEMENT)
      );

      this.drumGain.connect(this.masterGain);
      this.drumGain.connect(this.drumSplitter);
      this.drumSplitter.connect(this.drumAnalyserL, 0);
      this.drumSplitter.connect(this.drumAnalyserR, 1);

      this.isInitialized = true;
    } catch (e) {
      console.warn('Audio initialization error:', e);
    }
  }

  private getReverbImpulse(type: ReverbType): AudioBuffer {
    const cached = this.reverbImpulses.get(type);
    if (cached) return cached;
    if (!this.ctx) {
      throw new Error('AudioContext not initialized');
    }

    const specs: Record<ReverbType, { duration: number; decay: number; preDelayMs: number; spring?: boolean }> = {
      booth: { duration: 0.58, decay: 4.5, preDelayMs: 0 },
      room: { duration: 1.15, decay: 3.3, preDelayMs: 6 },
      spring: { duration: 1.55, decay: 2.8, preDelayMs: 4, spring: true },
      stage: { duration: 2.1, decay: 2.45, preDelayMs: 16 },
      hall: { duration: 3.0, decay: 2.0, preDelayMs: 26 },
      cath: { duration: 4.8, decay: 1.55, preDelayMs: 42 },
    };

    const spec = specs[type] || specs.hall;
    const sampleRate = this.ctx.sampleRate;
    const length = Math.max(1024, Math.floor(sampleRate * spec.duration));
    const preDelaySamples = Math.floor((spec.preDelayMs / 1000) * sampleRate);
    const impulse = this.ctx.createBuffer(2, length, sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = preDelaySamples; i < length; i++) {
        const progress = (i - preDelaySamples) / Math.max(1, length - preDelaySamples);
        const env = Math.pow(1 - progress, spec.decay);
        let sample = (Math.random() * 2 - 1) * env;
        if (spec.spring) {
          // Subtle metallic tank flutter for spring reverb character
          const t = i / sampleRate;
          sample *= 0.65 + 0.35 * Math.sin(2 * Math.PI * (34 + ch * 7) * t);
        }
        data[i] = sample;
      }
    }

    this.reverbImpulses.set(type, impulse);
    return impulse;
  }

  private getOrCreateChannelBus(channelId: string): ChannelBus | null {
    if (!this.ctx || !this.masterGain) return null;

    const existing = this.channelBuses.get(channelId);
    if (existing) return existing;

    const ctx = this.ctx;

    const input = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 12000;
    filter.Q.value = 1.0;

    // --- MOD 1 ---
    const mod1Dry = ctx.createGain();
    mod1Dry.gain.value = 1;
    const mod1Filter = ctx.createBiquadFilter();
    mod1Filter.type = 'bandpass';
    mod1Filter.frequency.value = 1200;
    mod1Filter.Q.value = 4.2;
    const mod1FilterWet = ctx.createGain();
    mod1FilterWet.gain.value = 0;
    const mod1Gain = ctx.createGain();
    mod1Gain.gain.value = 1;
    const mod1Panner = ctx.createStereoPanner();
    mod1Panner.pan.value = 0;

    const mod1Lfo = ctx.createOscillator();
    mod1Lfo.type = 'sine';
    mod1Lfo.frequency.value = 2;
    const mod1LfoGain = ctx.createGain();
    mod1LfoGain.gain.value = 0;
    const mod1LfoFilterGain = ctx.createGain();
    mod1LfoFilterGain.gain.value = 0;
    const mod1LfoPanGain = ctx.createGain();
    mod1LfoPanGain.gain.value = 0;

    mod1Lfo.connect(mod1LfoGain);
    mod1LfoGain.connect(mod1Gain.gain);
    mod1Lfo.connect(mod1LfoFilterGain);
    mod1LfoFilterGain.connect(mod1Filter.frequency);
    mod1Lfo.connect(mod1LfoPanGain);
    mod1LfoPanGain.connect(mod1Panner.pan);
    mod1Lfo.start();

    // --- AMP / EQ ---
    const ampDrive = ctx.createWaveShaper();
    ampDrive.oversample = '2x';
    ampDrive.curve = null;

    const ampLow = ctx.createBiquadFilter();
    ampLow.type = 'lowshelf';
    ampLow.frequency.value = 140;
    ampLow.gain.value = 0;

    const ampMid = ctx.createBiquadFilter();
    ampMid.type = 'peaking';
    ampMid.frequency.value = 1000;
    ampMid.Q.value = 1.0;
    ampMid.gain.value = 0;

    const ampHigh = ctx.createBiquadFilter();
    ampHigh.type = 'highshelf';
    ampHigh.frequency.value = 3600;
    ampHigh.gain.value = 0;

    const ampOutGain = ctx.createGain();
    ampOutGain.gain.value = 1;

    // --- COMP ---
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = 0;
    comp.knee.value = 8;
    comp.ratio.value = 1;
    comp.attack.value = 0.018;
    comp.release.value = 0.15;
    const compMakeup = ctx.createGain();
    compMakeup.gain.value = 1;

    // --- MOD 2 (Stereo Chorus / Flanger / Phaser / Vibe / Ensemble / Spin) ---
    const mod2Dry = ctx.createGain();
    mod2Dry.gain.value = 1;
    const mod2WetInput = ctx.createGain();
    mod2WetInput.gain.value = 0;

    const mod2DelayL = ctx.createDelay(0.12);
    mod2DelayL.delayTime.value = 0.014;
    const mod2DelayR = ctx.createDelay(0.12);
    mod2DelayR.delayTime.value = 0.019;

    const mod2FbL = ctx.createGain();
    mod2FbL.gain.value = 0;
    const mod2FbR = ctx.createGain();
    mod2FbR.gain.value = 0;

    const mod2Allpasses: BiquadFilterNode[] = Array.from({ length: 4 }, () => {
      const ap = ctx.createBiquadFilter();
      ap.type = 'allpass';
      ap.frequency.value = 900;
      ap.Q.value = 1.6;
      return ap;
    });

    const mod2DelayPathGain = ctx.createGain();
    mod2DelayPathGain.gain.value = 1;
    const mod2PhaserPathGain = ctx.createGain();
    mod2PhaserPathGain.gain.value = 0;

    const mod2Merger = ctx.createChannelMerger(2);
    const mod2WetGain = ctx.createGain();
    mod2WetGain.gain.value = 0;

    const mod2LfoL = ctx.createOscillator();
    mod2LfoL.type = 'sine';
    mod2LfoL.frequency.value = 1.2;

    const mod2LfoR = ctx.createOscillator();
    mod2LfoR.type = 'sine';
    mod2LfoR.frequency.value = 1.37;

    const mod2LfoDelayGainL = ctx.createGain();
    mod2LfoDelayGainL.gain.value = 0;
    const mod2LfoDelayGainR = ctx.createGain();
    mod2LfoDelayGainR.gain.value = 0;
    const mod2LfoPhaserGain = ctx.createGain();
    mod2LfoPhaserGain.gain.value = 0;

    mod2LfoL.connect(mod2LfoDelayGainL);
    mod2LfoDelayGainL.connect(mod2DelayL.delayTime);
    mod2LfoR.connect(mod2LfoDelayGainR);
    mod2LfoDelayGainR.connect(mod2DelayR.delayTime);

    mod2LfoL.connect(mod2LfoPhaserGain);
    mod2Allpasses.forEach((ap) => mod2LfoPhaserGain.connect(ap.frequency));

    mod2LfoL.start();
    mod2LfoR.start();

    // --- Post-FX Bus ---
    const postFx = ctx.createGain();
    postFx.gain.value = 1;

    // --- Stereo / Ping-Pong Delay ---
    const delaySend = ctx.createGain();
    delaySend.gain.value = 0;
    const delayFilter = ctx.createBiquadFilter();
    delayFilter.type = 'lowpass';
    delayFilter.frequency.value = 5200;
    const delayL = ctx.createDelay(2.0);
    delayL.delayTime.value = 0.35;
    const delayR = ctx.createDelay(2.0);
    delayR.delayTime.value = 0.35;
    const delayFeedback = ctx.createGain();
    delayFeedback.gain.value = 0.32;
    const delayMerger = ctx.createChannelMerger(2);
    const delayWet = ctx.createGain();
    delayWet.gain.value = 0;

    // --- Per-Channel Stereo Reverb ---
    const reverbSend = ctx.createGain();
    reverbSend.gain.value = 0;
    const reverbTone = ctx.createBiquadFilter();
    reverbTone.type = 'lowpass';
    reverbTone.frequency.value = 4200;
    const reverbConvolver = ctx.createConvolver();
    reverbConvolver.buffer = this.getReverbImpulse('hall');
    const reverbWet = ctx.createGain();
    reverbWet.gain.value = 0.85;

    // --- Output & Real Stereo Metering ---
    const gain = ctx.createGain();
    gain.gain.value = 0.72;
    const panner = ctx.createStereoPanner();
    panner.pan.value = 0;

    const splitter = ctx.createChannelSplitter(2);
    const analyserL = ctx.createAnalyser();
    const analyserR = ctx.createAnalyser();
    analyserL.fftSize = 256;
    analyserR.fftSize = 256;
    analyserL.smoothingTimeConstant = 0.55;
    analyserR.smoothingTimeConstant = 0.55;

    // Wire Cut/Off -> MOD 1
    input.connect(filter);
    filter.connect(mod1Dry);
    mod1Dry.connect(mod1Gain);
    filter.connect(mod1Filter);
    mod1Filter.connect(mod1FilterWet);
    mod1FilterWet.connect(mod1Gain);
    mod1Gain.connect(mod1Panner);

    // Wire MOD 1 -> AMP / EQ -> COMP
    mod1Panner.connect(ampDrive);
    ampDrive.connect(ampLow);
    ampLow.connect(ampMid);
    ampMid.connect(ampHigh);
    ampHigh.connect(ampOutGain);
    ampOutGain.connect(comp);
    comp.connect(compMakeup);

    // Wire COMP -> MOD 2
    compMakeup.connect(mod2Dry);
    mod2Dry.connect(postFx);

    compMakeup.connect(mod2WetInput);
    mod2WetInput.connect(mod2DelayL);
    mod2WetInput.connect(mod2DelayR);
    mod2DelayL.connect(mod2FbL);
    mod2FbL.connect(mod2DelayL);
    mod2DelayR.connect(mod2FbR);
    mod2FbR.connect(mod2DelayR);
    mod2DelayL.connect(mod2DelayPathGain);
    mod2DelayR.connect(mod2DelayPathGain);
    mod2DelayL.connect(mod2Merger, 0, 0);
    mod2DelayR.connect(mod2Merger, 0, 1);

    // Phaser cascade branch inside MOD 2
    mod2WetInput.connect(mod2Allpasses[0]);
    mod2Allpasses[0].connect(mod2Allpasses[1]);
    mod2Allpasses[1].connect(mod2Allpasses[2]);
    mod2Allpasses[2].connect(mod2Allpasses[3]);
    mod2Allpasses[3].connect(mod2PhaserPathGain);
    mod2PhaserPathGain.connect(mod2Merger, 0, 0);
    mod2PhaserPathGain.connect(mod2Merger, 0, 1);

    mod2Merger.connect(mod2WetGain);
    mod2WetGain.connect(postFx);

    // Wait: we want mod2DelayPathGain to gate delay taps cleanly without double-summing!
    // Disconnect direct mod2DelayL/R -> mod2Merger and route via delay path gain L/R?
    // Even cleaner: disconnect direct connections above and use a Stereo GainNode or two path gains:
    mod2DelayL.disconnect(mod2Merger);
    mod2DelayR.disconnect(mod2Merger);
    mod2DelayL.disconnect(mod2DelayPathGain);
    mod2DelayR.disconnect(mod2DelayPathGain);

    const mod2DelayMerger = ctx.createChannelMerger(2);
    mod2DelayL.connect(mod2DelayMerger, 0, 0);
    mod2DelayR.connect(mod2DelayMerger, 0, 1);
    mod2DelayMerger.connect(mod2DelayPathGain);
    mod2DelayPathGain.connect(mod2WetGain);

    // Wire Post-FX Dry -> Channel Gain
    postFx.connect(gain);

    // Wire Stereo / Ping-Pong Delay -> Channel Gain
    postFx.connect(delaySend);
    delaySend.connect(delayFilter);
    delayFilter.connect(delayL);
    delayL.connect(delayR);
    delayR.connect(delayFeedback);
    delayFeedback.connect(delayL);
    delayL.connect(delayMerger, 0, 0);
    delayR.connect(delayMerger, 0, 1);
    delayMerger.connect(delayWet);
    delayWet.connect(gain);

    // Wire Per-Channel Stereo Reverb -> Channel Gain (respects channel fader, mute, solo, pan, and meters)
    postFx.connect(reverbSend);
    reverbSend.connect(reverbTone);
    reverbTone.connect(reverbConvolver);
    reverbConvolver.connect(reverbWet);
    reverbWet.connect(gain);

    // Output & real stereo metering
    gain.connect(panner);
    panner.connect(this.masterGain);
    panner.connect(splitter);
    splitter.connect(analyserL, 0);
    splitter.connect(analyserR, 1);

    const bus: ChannelBus = {
      input,
      filter,
      mod1Dry,
      mod1Filter,
      mod1FilterWet,
      mod1Gain,
      mod1Panner,
      mod1Lfo,
      mod1LfoGain,
      mod1LfoFilterGain,
      mod1LfoPanGain,
      ampDrive,
      ampLow,
      ampMid,
      ampHigh,
      ampOutGain,
      comp,
      compMakeup,
      mod2Dry,
      mod2WetInput,
      mod2DelayL,
      mod2DelayR,
      mod2FbL,
      mod2FbR,
      mod2Allpasses,
      mod2DelayPathGain,
      mod2PhaserPathGain,
      mod2Merger,
      mod2WetGain,
      mod2LfoL,
      mod2LfoR,
      mod2LfoDelayGainL,
      mod2LfoDelayGainR,
      mod2LfoPhaserGain,
      postFx,
      delaySend,
      delayFilter,
      delayL,
      delayR,
      delayFeedback,
      delayMerger,
      delayWet,
      reverbSend,
      reverbTone,
      reverbConvolver,
      reverbWet,
      currentReverbType: 'hall',
      gain,
      panner,
      splitter,
      analyserL,
      analyserR,
      dataL: new Float32Array(new ArrayBuffer(analyserL.fftSize * Float32Array.BYTES_PER_ELEMENT)),
      dataR: new Float32Array(new ArrayBuffer(analyserR.fftSize * Float32Array.BYTES_PER_ELEMENT)),
      buffer: null,
      lastActivityTime: 0,
    };

    this.channelBuses.set(channelId, bus);

    const cached = this.cachedParams.get(channelId);
    if (cached) {
      this.applyParamsToBus(bus, cached);
    }

    return bus;
  }

  private applyParamsToBus(bus: ChannelBus, params: ChannelFxParams) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const fxActive = params.fxEnabled;

    // Volume & Pan
    const targetGain = params.audible ? Math.max(0, Math.min(1, params.volume)) : 0;
    bus.gain.gain.setTargetAtTime(targetGain, now, 0.015);
    bus.panner.pan.setTargetAtTime(Math.max(-1, Math.min(1, params.pan)), now, 0.015);

    // Cut/Off Filter
    bus.filter.frequency.setTargetAtTime(
      Math.max(200, Math.min(12000, params.cutoffHz)),
      now,
      0.02
    );
    bus.filter.Q.setTargetAtTime(Math.max(0.5, Math.min(15, params.resonance || 1)), now, 0.02);

    // --- 01. MOD 1 ---
    const mod1Amt = fxActive && params.mod1.enabled ? Math.max(0, Math.min(1, params.mod1.amount)) : 0;
    const mod1Rate = Math.max(0, Math.min(1, params.mod1.rate));

    if (mod1Amt <= 0.001) {
      bus.mod1Dry.gain.setTargetAtTime(1, now, 0.015);
      bus.mod1FilterWet.gain.setTargetAtTime(0, now, 0.015);
      bus.mod1Gain.gain.setTargetAtTime(1, now, 0.015);
      bus.mod1Panner.pan.setTargetAtTime(0, now, 0.015);
      bus.mod1LfoGain.gain.setTargetAtTime(0, now, 0.015);
      bus.mod1LfoFilterGain.gain.setTargetAtTime(0, now, 0.015);
      bus.mod1LfoPanGain.gain.setTargetAtTime(0, now, 0.015);
    } else {
      switch (params.mod1.type) {
        case 'trem': {
          bus.mod1Dry.gain.setTargetAtTime(1, now, 0.015);
          bus.mod1FilterWet.gain.setTargetAtTime(0, now, 0.015);
          bus.mod1Panner.pan.setTargetAtTime(0, now, 0.015);
          bus.mod1Lfo.type = 'sine';
          bus.mod1Lfo.frequency.setTargetAtTime(1.0 + mod1Rate * 13.0, now, 0.02);
          bus.mod1Gain.gain.setTargetAtTime(1 - mod1Amt * 0.45, now, 0.015);
          bus.mod1LfoGain.gain.setTargetAtTime(mod1Amt * 0.45, now, 0.015);
          bus.mod1LfoFilterGain.gain.setTargetAtTime(0, now, 0.015);
          bus.mod1LfoPanGain.gain.setTargetAtTime(0, now, 0.015);
          break;
        }
        case 'pump': {
          bus.mod1Dry.gain.setTargetAtTime(1, now, 0.015);
          bus.mod1FilterWet.gain.setTargetAtTime(0, now, 0.015);
          bus.mod1Panner.pan.setTargetAtTime(0, now, 0.015);
          bus.mod1Lfo.type = 'sawtooth';
          bus.mod1Lfo.frequency.setTargetAtTime(0.8 + mod1Rate * 4.2, now, 0.02);
          bus.mod1Gain.gain.setTargetAtTime(1 - mod1Amt * 0.48, now, 0.015);
          bus.mod1LfoGain.gain.setTargetAtTime(-mod1Amt * 0.48, now, 0.015);
          bus.mod1LfoFilterGain.gain.setTargetAtTime(0, now, 0.015);
          bus.mod1LfoPanGain.gain.setTargetAtTime(0, now, 0.015);
          break;
        }
        case 'apan': {
          bus.mod1Dry.gain.setTargetAtTime(1, now, 0.015);
          bus.mod1FilterWet.gain.setTargetAtTime(0, now, 0.015);
          bus.mod1Gain.gain.setTargetAtTime(1, now, 0.015);
          bus.mod1Lfo.type = 'sine';
          bus.mod1Lfo.frequency.setTargetAtTime(0.4 + mod1Rate * 6.5, now, 0.02);
          bus.mod1LfoGain.gain.setTargetAtTime(0, now, 0.015);
          bus.mod1LfoFilterGain.gain.setTargetAtTime(0, now, 0.015);
          bus.mod1LfoPanGain.gain.setTargetAtTime(mod1Amt, now, 0.015);
          break;
        }
        case 'rm': {
          bus.mod1Dry.gain.setTargetAtTime(1, now, 0.015);
          bus.mod1FilterWet.gain.setTargetAtTime(0, now, 0.015);
          bus.mod1Panner.pan.setTargetAtTime(0, now, 0.015);
          bus.mod1Lfo.type = 'sine';
          bus.mod1Lfo.frequency.setTargetAtTime(45 + mod1Rate * 480, now, 0.02);
          bus.mod1Gain.gain.setTargetAtTime(1 - mod1Amt * 0.82, now, 0.015);
          bus.mod1LfoGain.gain.setTargetAtTime(mod1Amt * 0.82, now, 0.015);
          bus.mod1LfoFilterGain.gain.setTargetAtTime(0, now, 0.015);
          bus.mod1LfoPanGain.gain.setTargetAtTime(0, now, 0.015);
          break;
        }
        case 'awah': {
          bus.mod1Dry.gain.setTargetAtTime(1 - mod1Amt * 0.72, now, 0.015);
          bus.mod1FilterWet.gain.setTargetAtTime(mod1Amt * 1.2, now, 0.015);
          bus.mod1Gain.gain.setTargetAtTime(1, now, 0.015);
          bus.mod1Panner.pan.setTargetAtTime(0, now, 0.015);
          bus.mod1Filter.type = 'bandpass';
          bus.mod1Filter.Q.setTargetAtTime(4.2, now, 0.02);
          bus.mod1Filter.frequency.setTargetAtTime(1450, now, 0.02);
          bus.mod1Lfo.type = 'sine';
          bus.mod1Lfo.frequency.setTargetAtTime(0.5 + mod1Rate * 6.5, now, 0.02);
          bus.mod1LfoGain.gain.setTargetAtTime(0, now, 0.015);
          bus.mod1LfoFilterGain.gain.setTargetAtTime(1100 * mod1Amt, now, 0.02);
          bus.mod1LfoPanGain.gain.setTargetAtTime(0, now, 0.015);
          break;
        }
        case 'wah': {
          bus.mod1Dry.gain.setTargetAtTime(1 - mod1Amt * 0.78, now, 0.015);
          bus.mod1FilterWet.gain.setTargetAtTime(mod1Amt * 1.35, now, 0.015);
          bus.mod1Gain.gain.setTargetAtTime(1, now, 0.015);
          bus.mod1Panner.pan.setTargetAtTime(0, now, 0.015);
          bus.mod1Filter.type = 'bandpass';
          bus.mod1Filter.Q.setTargetAtTime(5.0, now, 0.02);
          bus.mod1Filter.frequency.setTargetAtTime(280 + mod1Rate * 3200, now, 0.02);
          bus.mod1LfoGain.gain.setTargetAtTime(0, now, 0.015);
          bus.mod1LfoFilterGain.gain.setTargetAtTime(0, now, 0.015);
          bus.mod1LfoPanGain.gain.setTargetAtTime(0, now, 0.015);
          break;
        }
      }
    }

    // --- 02. AMP / EQ ---
    const ampEnabled = fxActive && params.ampEq.enabled;
    if (!ampEnabled) {
      bus.ampDrive.curve = null;
      bus.ampLow.gain.setTargetAtTime(0, now, 0.02);
      bus.ampMid.type = 'peaking';
      bus.ampMid.gain.setTargetAtTime(0, now, 0.02);
      bus.ampHigh.gain.setTargetAtTime(0, now, 0.02);
      bus.ampOutGain.gain.setTargetAtTime(1, now, 0.02);
    } else {
      const drive = Math.max(0, Math.min(1, params.ampEq.drive));
      const midFreqNorm = Math.max(0, Math.min(1, params.ampEq.midFreq));
      const midHz = 250 * Math.pow(16, midFreqNorm); // 250Hz -> 4000Hz

      bus.ampDrive.curve = drive > 0.01 ? makeDriveCurve(drive) : null;

      switch (params.ampEq.model) {
        case 'small':
          bus.ampLow.gain.setTargetAtTime(-2.5, now, 0.02);
          bus.ampMid.type = 'peaking';
          bus.ampMid.frequency.setTargetAtTime(midHz, now, 0.02);
          bus.ampMid.Q.setTargetAtTime(1.2, now, 0.02);
          bus.ampMid.gain.setTargetAtTime(4.5, now, 0.02);
          bus.ampHigh.gain.setTargetAtTime(-2.5, now, 0.02);
          bus.ampOutGain.gain.setTargetAtTime(0.95, now, 0.02);
          break;
        case 'jc':
          bus.ampLow.gain.setTargetAtTime(1.5, now, 0.02);
          bus.ampMid.type = 'peaking';
          bus.ampMid.frequency.setTargetAtTime(midHz, now, 0.02);
          bus.ampMid.Q.setTargetAtTime(1.0, now, 0.02);
          bus.ampMid.gain.setTargetAtTime(-3.5, now, 0.02);
          bus.ampHigh.gain.setTargetAtTime(4.2, now, 0.02);
          bus.ampOutGain.gain.setTargetAtTime(0.95, now, 0.02);
          break;
        case 'twin':
          bus.ampLow.gain.setTargetAtTime(3.2, now, 0.02);
          bus.ampMid.type = 'peaking';
          bus.ampMid.frequency.setTargetAtTime(midHz, now, 0.02);
          bus.ampMid.Q.setTargetAtTime(0.9, now, 0.02);
          bus.ampMid.gain.setTargetAtTime(-2.0, now, 0.02);
          bus.ampHigh.gain.setTargetAtTime(4.8, now, 0.02);
          bus.ampOutGain.gain.setTargetAtTime(0.92, now, 0.02);
          break;
        case 'rotary':
          bus.ampLow.gain.setTargetAtTime(1.0, now, 0.02);
          bus.ampMid.type = 'peaking';
          bus.ampMid.frequency.setTargetAtTime(midHz, now, 0.02);
          bus.ampMid.Q.setTargetAtTime(1.6, now, 0.02);
          bus.ampMid.gain.setTargetAtTime(5.5, now, 0.02);
          bus.ampHigh.gain.setTargetAtTime(-4.0, now, 0.02);
          bus.ampOutGain.gain.setTargetAtTime(0.92, now, 0.02);
          break;
        case 'lp':
          bus.ampLow.gain.setTargetAtTime(0, now, 0.02);
          bus.ampMid.type = 'lowpass';
          bus.ampMid.frequency.setTargetAtTime(220 * Math.pow(54, midFreqNorm), now, 0.02);
          bus.ampMid.Q.setTargetAtTime(1.1 + drive * 5.5, now, 0.02);
          bus.ampHigh.gain.setTargetAtTime(0, now, 0.02);
          bus.ampOutGain.gain.setTargetAtTime(1, now, 0.02);
          break;
        case 'hp':
          bus.ampLow.gain.setTargetAtTime(0, now, 0.02);
          bus.ampMid.type = 'highpass';
          bus.ampMid.frequency.setTargetAtTime(40 * Math.pow(100, midFreqNorm), now, 0.02);
          bus.ampMid.Q.setTargetAtTime(1.1 + drive * 4.5, now, 0.02);
          bus.ampHigh.gain.setTargetAtTime(0, now, 0.02);
          bus.ampOutGain.gain.setTargetAtTime(1, now, 0.02);
          break;
      }
    }

    // --- 05. COMP ---
    const compAmt = fxActive && params.comp.enabled ? Math.max(0, Math.min(1, params.comp.amount)) : 0;
    bus.comp.threshold.setTargetAtTime(compAmt * -38, now, 0.02);
    bus.comp.ratio.setTargetAtTime(1 + compAmt * 11, now, 0.02);
    bus.comp.attack.setTargetAtTime(params.comp.fast ? 0.0025 : 0.018, now, 0.01);
    bus.compMakeup.gain.setTargetAtTime(1 + compAmt * 0.65, now, 0.02);

    // --- 04. MOD 2 ---
    const mod2Amt = fxActive && params.mod2.enabled ? Math.max(0, Math.min(1, params.mod2.amount)) : 0;
    const mod2Rate = Math.max(0, Math.min(1, params.mod2.rate));

    if (mod2Amt <= 0.001) {
      bus.mod2Dry.gain.setTargetAtTime(1, now, 0.02);
      bus.mod2WetInput.gain.setTargetAtTime(0, now, 0.02);
      bus.mod2WetGain.gain.setTargetAtTime(0, now, 0.02);
      bus.mod2FbL.gain.setTargetAtTime(0, now, 0.02);
      bus.mod2FbR.gain.setTargetAtTime(0, now, 0.02);
      bus.mod2LfoDelayGainL.gain.setTargetAtTime(0, now, 0.02);
      bus.mod2LfoDelayGainR.gain.setTargetAtTime(0, now, 0.02);
      bus.mod2LfoPhaserGain.gain.setTargetAtTime(0, now, 0.02);
    } else {
      bus.mod2WetInput.gain.setTargetAtTime(1, now, 0.02);
      bus.mod2WetGain.gain.setTargetAtTime(mod2Amt * 0.85, now, 0.02);

      switch (params.mod2.type) {
        case 'chor':
          bus.mod2Dry.gain.setTargetAtTime(1 - mod2Amt * 0.2, now, 0.02);
          bus.mod2DelayPathGain.gain.setTargetAtTime(1, now, 0.02);
          bus.mod2PhaserPathGain.gain.setTargetAtTime(0, now, 0.02);
          bus.mod2DelayL.delayTime.setTargetAtTime(0.014, now, 0.02);
          bus.mod2DelayR.delayTime.setTargetAtTime(0.019, now, 0.02);
          bus.mod2FbL.gain.setTargetAtTime(0, now, 0.02);
          bus.mod2FbR.gain.setTargetAtTime(0, now, 0.02);
          bus.mod2LfoL.frequency.setTargetAtTime(0.35 + mod2Rate * 4.2, now, 0.02);
          bus.mod2LfoR.frequency.setTargetAtTime(0.45 + mod2Rate * 4.5, now, 0.02);
          bus.mod2LfoDelayGainL.gain.setTargetAtTime(0.0038, now, 0.02);
          bus.mod2LfoDelayGainR.gain.setTargetAtTime(0.0042, now, 0.02);
          bus.mod2LfoPhaserGain.gain.setTargetAtTime(0, now, 0.02);
          break;
        case 'ens':
          bus.mod2Dry.gain.setTargetAtTime(1 - mod2Amt * 0.25, now, 0.02);
          bus.mod2DelayPathGain.gain.setTargetAtTime(1, now, 0.02);
          bus.mod2PhaserPathGain.gain.setTargetAtTime(0, now, 0.02);
          bus.mod2DelayL.delayTime.setTargetAtTime(0.018, now, 0.02);
          bus.mod2DelayR.delayTime.setTargetAtTime(0.026, now, 0.02);
          bus.mod2FbL.gain.setTargetAtTime(0.18, now, 0.02);
          bus.mod2FbR.gain.setTargetAtTime(0.18, now, 0.02);
          bus.mod2LfoL.frequency.setTargetAtTime(0.8 + mod2Rate * 5.2, now, 0.02);
          bus.mod2LfoR.frequency.setTargetAtTime(1.05 + mod2Rate * 5.6, now, 0.02);
          bus.mod2LfoDelayGainL.gain.setTargetAtTime(0.0055, now, 0.02);
          bus.mod2LfoDelayGainR.gain.setTargetAtTime(0.006, now, 0.02);
          bus.mod2LfoPhaserGain.gain.setTargetAtTime(0, now, 0.02);
          break;
        case 'flang':
          bus.mod2Dry.gain.setTargetAtTime(1 - mod2Amt * 0.25, now, 0.02);
          bus.mod2DelayPathGain.gain.setTargetAtTime(1, now, 0.02);
          bus.mod2PhaserPathGain.gain.setTargetAtTime(0, now, 0.02);
          bus.mod2DelayL.delayTime.setTargetAtTime(0.004, now, 0.02);
          bus.mod2DelayR.delayTime.setTargetAtTime(0.0045, now, 0.02);
          bus.mod2FbL.gain.setTargetAtTime(0.56, now, 0.02);
          bus.mod2FbR.gain.setTargetAtTime(0.56, now, 0.02);
          bus.mod2LfoL.frequency.setTargetAtTime(0.18 + mod2Rate * 2.4, now, 0.02);
          bus.mod2LfoR.frequency.setTargetAtTime(0.2 + mod2Rate * 2.5, now, 0.02);
          bus.mod2LfoDelayGainL.gain.setTargetAtTime(0.0028, now, 0.02);
          bus.mod2LfoDelayGainR.gain.setTargetAtTime(0.0028, now, 0.02);
          bus.mod2LfoPhaserGain.gain.setTargetAtTime(0, now, 0.02);
          break;
        case 'vibe':
          bus.mod2Dry.gain.setTargetAtTime(1 - mod2Amt * 0.65, now, 0.02);
          bus.mod2DelayPathGain.gain.setTargetAtTime(1, now, 0.02);
          bus.mod2PhaserPathGain.gain.setTargetAtTime(0, now, 0.02);
          bus.mod2DelayL.delayTime.setTargetAtTime(0.008, now, 0.02);
          bus.mod2DelayR.delayTime.setTargetAtTime(0.0085, now, 0.02);
          bus.mod2FbL.gain.setTargetAtTime(0.12, now, 0.02);
          bus.mod2FbR.gain.setTargetAtTime(0.12, now, 0.02);
          bus.mod2LfoL.frequency.setTargetAtTime(1.2 + mod2Rate * 6.0, now, 0.02);
          bus.mod2LfoR.frequency.setTargetAtTime(1.25 + mod2Rate * 6.0, now, 0.02);
          bus.mod2LfoDelayGainL.gain.setTargetAtTime(0.0038, now, 0.02);
          bus.mod2LfoDelayGainR.gain.setTargetAtTime(0.0038, now, 0.02);
          bus.mod2LfoPhaserGain.gain.setTargetAtTime(0, now, 0.02);
          break;
        case 'spin':
          bus.mod2Dry.gain.setTargetAtTime(1 - mod2Amt * 0.45, now, 0.02);
          bus.mod2DelayPathGain.gain.setTargetAtTime(1, now, 0.02);
          bus.mod2PhaserPathGain.gain.setTargetAtTime(0, now, 0.02);
          bus.mod2DelayL.delayTime.setTargetAtTime(0.01, now, 0.02);
          bus.mod2DelayR.delayTime.setTargetAtTime(0.013, now, 0.02);
          bus.mod2FbL.gain.setTargetAtTime(0.22, now, 0.02);
          bus.mod2FbR.gain.setTargetAtTime(0.22, now, 0.02);
          bus.mod2LfoL.frequency.setTargetAtTime(0.8 + mod2Rate * 6.8, now, 0.02);
          bus.mod2LfoR.frequency.setTargetAtTime(0.8 + mod2Rate * 6.8, now, 0.02);
          bus.mod2LfoDelayGainL.gain.setTargetAtTime(0.0044, now, 0.02);
          bus.mod2LfoDelayGainR.gain.setTargetAtTime(-0.0044, now, 0.02);
          bus.mod2LfoPhaserGain.gain.setTargetAtTime(0, now, 0.02);
          break;
        case 'phas':
          bus.mod2Dry.gain.setTargetAtTime(1 - mod2Amt * 0.3, now, 0.02);
          bus.mod2DelayPathGain.gain.setTargetAtTime(0, now, 0.02);
          bus.mod2PhaserPathGain.gain.setTargetAtTime(1, now, 0.02);
          bus.mod2FbL.gain.setTargetAtTime(0, now, 0.02);
          bus.mod2FbR.gain.setTargetAtTime(0, now, 0.02);
          bus.mod2LfoL.frequency.setTargetAtTime(0.25 + mod2Rate * 4.5, now, 0.02);
          bus.mod2LfoDelayGainL.gain.setTargetAtTime(0, now, 0.02);
          bus.mod2LfoDelayGainR.gain.setTargetAtTime(0, now, 0.02);
          bus.mod2Allpasses.forEach((ap) => ap.frequency.setTargetAtTime(1350, now, 0.02));
          bus.mod2LfoPhaserGain.gain.setTargetAtTime(950, now, 0.02);
          break;
      }
    }

    // --- 03. DELAY (Stereo & Ping-Pong) ---
    const delayWet = fxActive && params.delay.enabled ? Math.max(0, Math.min(1, params.delay.dryWet)) : 0;
    const delaySec = Math.max(0.02, Math.min(1.9, params.delay.delayMs / 1000));
    bus.delaySend.gain.setTargetAtTime(delayWet > 0.001 ? 1 : 0, now, 0.02);
    bus.delayWet.gain.setTargetAtTime(delayWet * 0.85, now, 0.02);
    bus.delayL.delayTime.setTargetAtTime(delaySec, now, 0.025);
    bus.delayR.delayTime.setTargetAtTime(params.delay.pingPong ? delaySec : 0, now, 0.025);
    bus.delayFeedback.gain.setTargetAtTime(
      Math.max(0, Math.min(0.85, params.delay.feedback)),
      now,
      0.02
    );

    // --- 06. REVERB ---
    const revWet = fxActive && params.reverb.enabled ? Math.max(0, Math.min(1, params.reverb.dryWet)) : 0;
    if (params.reverb.type !== bus.currentReverbType) {
      bus.currentReverbType = params.reverb.type;
      bus.reverbConvolver.buffer = this.getReverbImpulse(params.reverb.type);
    }
    bus.reverbTone.frequency.setTargetAtTime(params.reverb.bright ? 11500 : 3200, now, 0.03);
    bus.reverbSend.gain.setTargetAtTime(revWet * 0.95, now, 0.02);
    bus.reverbWet.gain.setTargetAtTime(revWet > 0.001 ? 0.88 : 0, now, 0.02);
  }

  private disposeChannelBus(bus: ChannelBus) {
    if (bus.disposeTimer) {
      clearTimeout(bus.disposeTimer);
      bus.disposeTimer = undefined;
    }
    try {
      bus.mod1Lfo.stop();
    } catch {}
    try {
      bus.mod2LfoL.stop();
    } catch {}
    try {
      bus.mod2LfoR.stop();
    } catch {}
    try {
      bus.mod1Lfo.disconnect();
      bus.mod2LfoL.disconnect();
      bus.mod2LfoR.disconnect();
      bus.input.disconnect();
      bus.postFx.disconnect();
      bus.delayFeedback.disconnect();
      bus.reverbConvolver.disconnect();
      bus.gain.disconnect();
      bus.panner.disconnect();
      bus.splitter.disconnect();
    } catch {}
  }

  private hasActiveVoicesOnBus(bus: ChannelBus): boolean {
    for (const voice of this.activeVoices.values()) {
      if (voice.bus === bus) return true;
    }
    return false;
  }

  private scheduleSpilloverCleanup(bus: ChannelBus) {
    if (bus.disposeTimer) {
      clearTimeout(bus.disposeTimer);
    }
    bus.disposeTimer = setTimeout(() => {
      bus.disposeTimer = undefined;
      if (!this.spilloverBuses.has(bus)) return;
      const now = this.ctx?.currentTime ?? 0;
      const recentlyActive =
        this.ctx && bus.lastActivityTime > 0 && now - bus.lastActivityTime < 6.5;
      if (this.hasActiveVoicesOnBus(bus) || recentlyActive) {
        this.scheduleSpilloverCleanup(bus);
        return;
      }
      this.spilloverBuses.delete(bus);
      this.disposeChannelBus(bus);
    }, 7000);
  }

  /**
   * Detaches currently active channel buses into spillover so held notes, release envelopes,
   * delay echoes, and reverb tails keep sounding seamlessly across preset switches.
   */
  public beginPresetTransition() {
    this.presetGeneration += 1;
    const now = this.ctx?.currentTime ?? 0;

    this.channelBuses.forEach((bus) => {
      const keepAlive =
        this.hasActiveVoicesOnBus(bus) ||
        (this.ctx !== null && bus.lastActivityTime > 0 && now - bus.lastActivityTime < 8.0);

      if (keepAlive) {
        this.spilloverBuses.add(bus);
        this.scheduleSpilloverCleanup(bus);
      } else {
        this.disposeChannelBus(bus);
      }
    });

    this.channelBuses.clear();
    this.cachedParams.clear();

    // Safety cap to prevent unbounded nodes on rapid preset switching
    if (this.spilloverBuses.size > 28) {
      for (const oldBus of Array.from(this.spilloverBuses)) {
        if (this.spilloverBuses.size <= 28) break;
        if (!this.hasActiveVoicesOnBus(oldBus)) {
          this.spilloverBuses.delete(oldBus);
          this.disposeChannelBus(oldBus);
        }
      }
    }
  }

  private async decodeAudioFile(file: File): Promise<AudioBuffer | null> {
    const cached = this.decodedFileCache.get(file);
    if (cached) return cached;
    if (!this.ctx) return null;

    try {
      const arrayBuffer = await file.arrayBuffer();
      const decoded = await this.ctx.decodeAudioData(arrayBuffer.slice(0));
      this.decodedFileCache.set(file, decoded);
      return decoded;
    } catch {
      return null;
    }
  }

  public async loadChannelFile(channelId: string, file?: File): Promise<boolean> {
    if (!file) {
      this.clearChannelBuffer(channelId);
      return false;
    }

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!DECODABLE_EXTENSIONS.has(ext)) {
      this.clearChannelBuffer(channelId);
      return false;
    }

    this.init();
    if (!this.ctx) return false;

    const targetGen = this.presetGeneration;
    const bus = this.getOrCreateChannelBus(channelId);
    if (!bus) return false;

    const cachedBuffer = this.decodedFileCache.get(file);
    if (cachedBuffer) {
      bus.buffer = cachedBuffer;
      return true;
    }

    const decoded = await this.decodeAudioFile(file);
    if (this.presetGeneration !== targetGen || this.channelBuses.get(channelId) !== bus) {
      return Boolean(decoded);
    }

    if (decoded) {
      bus.buffer = decoded;
      return true;
    }

    bus.buffer = null;
    return false;
  }

  public clearChannelBuffer(channelId: string) {
    const bus = this.channelBuses.get(channelId);
    if (bus) {
      bus.buffer = null;
    }
    // Only gently release voices belonging to the CURRENT preset generation (never spillover voices)
    this.activeVoices.forEach((voice) => {
      if (voice.generation === this.presetGeneration && voice.channelId === channelId) {
        this.stopVoiceById(voice.voiceId, false);
      }
    });
  }

  public setChannelParams(channelId: string, params: ChannelFxParams) {
    this.cachedParams.set(channelId, params);
    if (!this.ctx) return;
    const bus = this.channelBuses.get(channelId);
    if (!bus) return;
    this.applyParamsToBus(bus, params);
  }

  public getChannelLevels(channelId: string): { l: number; r: number } {
    if (!this.ctx || this.ctx.state !== 'running') {
      return { l: 0, r: 0 };
    }

    const bus = this.channelBuses.get(channelId);
    if (!bus) {
      return { l: 0, r: 0 };
    }

    bus.analyserL.getFloatTimeDomainData(bus.dataL);
    bus.analyserR.getFloatTimeDomainData(bus.dataR);

    let peakL = 0;
    let peakR = 0;
    for (let i = 0; i < bus.dataL.length; i++) {
      const aL = Math.abs(bus.dataL[i]);
      const aR = Math.abs(bus.dataR[i]);
      if (aL > peakL) peakL = aL;
      if (aR > peakR) peakR = aR;
    }

    const floor = 0.004;
    return {
      l: peakL < floor ? 0 : Math.min(1, peakL * 2.0),
      r: peakR < floor ? 0 : Math.min(1, peakR * 2.0),
    };
  }

  public noteOn(
    channelId: string,
    midiNote: number,
    _frequency: number,
    velocity: number,
    _engineType?: string,
    _params?: Record<string, unknown>,
    channelState?: { volume: number; pan: number; audible: boolean }
  ): string | null {
    this.init();
    if (!this.ctx || !this.masterGain) return null;

    const bus = this.channelBuses.get(channelId);
    // No synthetic fallback — only play if a real user sample buffer is loaded on this channel
    if (!bus || !bus.buffer) return null;

    const cached = this.cachedParams.get(channelId);
    if (cached) {
      this.applyParamsToBus(bus, cached);
    }

    if (channelState) {
      bus.gain.gain.setTargetAtTime(
        channelState.audible ? Math.max(0, Math.min(1, channelState.volume)) : 0,
        this.ctx.currentTime,
        0.015
      );
      bus.panner.pan.setTargetAtTime(
        Math.max(-1, Math.min(1, channelState.pan)),
        this.ctx.currentTime,
        0.015
      );
    }

    const gen = this.presetGeneration;
    // Gently replace only if the same note on the same channel is retriggered within the SAME preset
    this.activeVoices.forEach((existing) => {
      if (
        existing.generation === gen &&
        existing.channelId === channelId &&
        existing.midiNote === midiNote
      ) {
        this.stopVoiceById(existing.voiceId, true);
      }
    });

    const now = this.ctx.currentTime;
    bus.lastActivityTime = now;

    const source = this.ctx.createBufferSource();
    source.buffer = bus.buffer;
    source.playbackRate.value = Math.pow(2, (midiNote - 60) / 12);

    const gainNode = this.ctx.createGain();
    const velGain = Math.max(0.05, Math.min(1, velocity / 127));
    gainNode.gain.setValueAtTime(0, now);
    gainNode.gain.linearRampToValueAtTime(velGain, now + 0.008);

    source.connect(gainNode);
    gainNode.connect(bus.input);
    source.start(now);

    const voiceId = `v-${++this.voiceSeq}`;

    source.onended = () => {
      const current = this.activeVoices.get(voiceId);
      if (current && current.source === source) {
        try {
          source.disconnect();
          gainNode.disconnect();
        } catch {}
        bus.lastActivityTime = this.ctx?.currentTime ?? bus.lastActivityTime;
        this.activeVoices.delete(voiceId);
      }
    };

    this.activeVoices.set(voiceId, {
      voiceId,
      generation: gen,
      channelId,
      midiNote,
      bus,
      source,
      gain: gainNode,
    });

    return voiceId;
  }

  private stopVoiceById(voiceId: string, immediate = false) {
    if (!this.ctx) return;
    const voice = this.activeVoices.get(voiceId);
    if (!voice) return;

    if (voice.releaseTimer) {
      clearTimeout(voice.releaseTimer);
    }

    const cleanup = () => {
      try {
        voice.source.stop();
      } catch {}
      try {
        voice.source.disconnect();
        voice.gain.disconnect();
      } catch {}
    };

    if (immediate) {
      cleanup();
      this.activeVoices.delete(voiceId);
      return;
    }

    const now = this.ctx.currentTime;
    voice.bus.lastActivityTime = now;
    const release = 0.22;
    const stopAt = now + release + 0.02;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(Math.max(voice.gain.gain.value, 0.0001), now);
    voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + release * 0.92);
    voice.gain.gain.linearRampToValueAtTime(0, now + release);

    try {
      voice.source.stop(stopAt);
    } catch {}

    voice.releaseTimer = setTimeout(() => {
      cleanup();
    }, release * 1000 + 80);

    this.activeVoices.delete(voiceId);
  }

  public noteOffVoice(
    voiceId?: string | null,
    fallbackChannelId?: string,
    fallbackMidiNote?: number,
    immediate = false
  ) {
    if (voiceId && this.activeVoices.has(voiceId)) {
      this.stopVoiceById(voiceId, immediate);
      return;
    }
    if (fallbackChannelId !== undefined && fallbackMidiNote !== undefined) {
      this.noteOff(fallbackChannelId, fallbackMidiNote, immediate);
    }
  }

  public noteOff(channelId: string, midiNote: number, immediate = false) {
    this.activeVoices.forEach((voice) => {
      if (voice.channelId === channelId && voice.midiNote === midiNote) {
        this.stopVoiceById(voice.voiceId, immediate);
      }
    });
  }

  public async loadPadFile(file?: File): Promise<boolean> {
    if (!file) {
      this.clearPadBuffer();
      return false;
    }

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!DECODABLE_EXTENSIONS.has(ext)) {
      this.clearPadBuffer();
      return false;
    }

    this.init();
    if (!this.ctx) return false;

    const decoded = await this.decodeAudioFile(file);
    if (decoded) {
      this.padBuffer = decoded;
      this.activePadSignature = '';
      return true;
    }

    this.padBuffer = null;
    this.activePadSignature = '';
    return false;
  }

  private killPadGroupImmediate(group: PadVoiceGroup) {
    if (group.cleanupTimer) {
      clearTimeout(group.cleanupTimer);
      group.cleanupTimer = undefined;
    }
    group.sources.forEach((src) => {
      try {
        src.stop();
        src.disconnect();
      } catch {}
    });
    try {
      group.groupGain.disconnect();
    } catch {}
  }

  private fadeOutPadGroup(group: PadVoiceGroup, fadeSec = 0.85) {
    if (!this.ctx) {
      this.killPadGroupImmediate(group);
      this.fadingPadGroups.delete(group);
      return;
    }
    const now = this.ctx.currentTime;
    const g = group.groupGain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(Math.max(g.value, 0.0001), now);
    g.linearRampToValueAtTime(0, now + fadeSec);

    this.fadingPadGroups.add(group);
    if (group.cleanupTimer) {
      clearTimeout(group.cleanupTimer);
    }
    group.cleanupTimer = setTimeout(() => {
      this.fadingPadGroups.delete(group);
      this.killPadGroupImmediate(group);
    }, fadeSec * 1000 + 120);
  }

  public clearPadBuffer() {
    if (this.activePadGroup) {
      this.fadeOutPadGroup(this.activePadGroup, 0.2);
      this.activePadGroup = null;
    }
    this.padBuffer = null;
    this.activePadSignature = '';
  }

  private stopPadSourcesImmediate() {
    if (this.activePadGroup) {
      this.killPadGroupImmediate(this.activePadGroup);
      this.activePadGroup = null;
    }
    this.fadingPadGroups.forEach((group) => this.killPadGroupImmediate(group));
    this.fadingPadGroups.clear();
    this.activePadSignature = '';
  }

  public getPadLevels(): { l: number; r: number } {
    if (
      !this.ctx ||
      this.ctx.state !== 'running' ||
      this.masterMuted ||
      !this.padAnalyserL ||
      !this.padAnalyserR ||
      !this.padDataL ||
      !this.padDataR
    ) {
      return { l: 0, r: 0 };
    }

    this.padAnalyserL.getFloatTimeDomainData(this.padDataL);
    this.padAnalyserR.getFloatTimeDomainData(this.padDataR);

    let peakL = 0;
    let peakR = 0;
    for (let i = 0; i < this.padDataL.length; i++) {
      const aL = Math.abs(this.padDataL[i]);
      const aR = Math.abs(this.padDataR[i]);
      if (aL > peakL) peakL = aL;
      if (aR > peakR) peakR = aR;
    }

    const floor = 0.004;
    return {
      l: peakL < floor ? 0 : Math.min(1, peakL * 2.0),
      r: peakR < floor ? 0 : Math.min(1, peakR * 2.0),
    };
  }

  public setContinuousPad(
    enabled: boolean,
    notes: string[],
    frequencies: number[],
    level: number,
    cutoff: number,
    plusFifth = false,
    plusOctave = false,
    volume = 1
  ) {
    if (!enabled || frequencies.length === 0 || !this.padBuffer) {
      if (this.activePadGroup) {
        this.fadeOutPadGroup(this.activePadGroup, 0.85);
        this.activePadGroup = null;
      }
      this.activePadSignature = '';
      return;
    }

    this.init();
    if (!this.ctx || !this.padFilter || !this.padGain) return;

    const now = this.ctx.currentTime;
    this.padFilter.frequency.setTargetAtTime(Math.max(200, Math.min(12000, cutoff)), now, 0.025);
    const effectiveGain = Math.max(0, Math.min(1, level)) * Math.max(0, Math.min(1, volume)) * 0.85;
    this.padGain.gain.setTargetAtTime(effectiveGain, now, 0.03);

    const signature = `${notes.join(',')}|${plusFifth ? 1 : 0}|${plusOctave ? 1 : 0}|${this.padBuffer.length}`;
    if (this.activePadGroup && this.activePadSignature === signature) {
      return;
    }

    // Crossfade previous pad chord/state instead of hard cutting it
    if (this.activePadGroup) {
      this.fadeOutPadGroup(this.activePadGroup, 0.85);
      this.activePadGroup = null;
    }
    this.activePadSignature = signature;

    const groupGain = this.ctx.createGain();
    groupGain.gain.setValueAtTime(0, now);
    groupGain.gain.linearRampToValueAtTime(1, now + 0.45);
    groupGain.connect(this.padFilter);

    const baseFreq = 130.81; // C3 reference
    const ratios: number[] = [];
    frequencies.forEach((freq) => {
      const ratio = freq / baseFreq;
      ratios.push(ratio);
      if (plusFifth) ratios.push(ratio * 1.498307);
      if (plusOctave) ratios.push(ratio * 2);
    });

    const sources: AudioBufferSourceNode[] = [];
    const perVoiceGain = 1 / Math.max(1, Math.sqrt(ratios.length));
    ratios.forEach((rate) => {
      if (!this.ctx || !this.padBuffer) return;
      const src = this.ctx.createBufferSource();
      src.buffer = this.padBuffer;
      src.loop = true;
      src.playbackRate.value = Math.max(0.25, Math.min(4, rate));

      const voiceGain = this.ctx.createGain();
      voiceGain.gain.value = perVoiceGain;

      src.connect(voiceGain);
      voiceGain.connect(groupGain);
      src.start(now);
      sources.push(src);
    });

    this.activePadGroup = { sources, groupGain };
  }

  public async loadDrumPadFile(padIndex: number, file?: File): Promise<boolean> {
    if (!file) {
      this.clearDrumPadBuffer(padIndex);
      return false;
    }

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!DECODABLE_EXTENSIONS.has(ext)) {
      this.clearDrumPadBuffer(padIndex);
      return false;
    }

    this.init();
    if (!this.ctx) return false;

    try {
      const arrayBuffer = await file.arrayBuffer();
      const decoded = await this.ctx.decodeAudioData(arrayBuffer.slice(0));
      this.drumBuffers.set(padIndex, decoded);
      return true;
    } catch {
      this.drumBuffers.delete(padIndex);
      return false;
    }
  }

  public clearDrumPadBuffer(padIndex: number) {
    this.drumBuffers.delete(padIndex);
  }

  public setDrumVolume(val: number) {
    this.drumVolume = Math.max(0, Math.min(1, val));
    if (this.drumGain && this.ctx) {
      this.drumGain.gain.setTargetAtTime(this.drumVolume, this.ctx.currentTime, 0.015);
    }
  }

  public triggerDrumPad(padIndex: number, velocity = 127): boolean {
    this.init();
    if (!this.ctx || !this.drumGain || this.masterMuted) return false;
    const buffer = this.drumBuffers.get(padIndex);
    if (!buffer) return false;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const hitGain = this.ctx.createGain();
    hitGain.gain.value = Math.max(0.08, Math.min(1, velocity / 127));

    src.connect(hitGain);
    hitGain.connect(this.drumGain);
    this.activeDrumVoices.add(src);

    src.onended = () => {
      this.activeDrumVoices.delete(src);
      try {
        src.disconnect();
        hitGain.disconnect();
      } catch {}
    };

    src.start(now);
    return true;
  }

  public getDrumLevels(): { l: number; r: number } {
    if (
      !this.ctx ||
      this.ctx.state !== 'running' ||
      this.masterMuted ||
      !this.drumAnalyserL ||
      !this.drumAnalyserR ||
      !this.drumDataL ||
      !this.drumDataR
    ) {
      return { l: 0, r: 0 };
    }

    this.drumAnalyserL.getFloatTimeDomainData(this.drumDataL);
    this.drumAnalyserR.getFloatTimeDomainData(this.drumDataR);

    let peakL = 0;
    let peakR = 0;
    for (let i = 0; i < this.drumDataL.length; i++) {
      const aL = Math.abs(this.drumDataL[i]);
      const aR = Math.abs(this.drumDataR[i]);
      if (aL > peakL) peakL = aL;
      if (aR > peakR) peakR = aR;
    }

    const floor = 0.004;
    return {
      l: peakL < floor ? 0 : Math.min(1, peakL * 2.0),
      r: peakR < floor ? 0 : Math.min(1, peakR * 2.0),
    };
  }

  public panic() {
    Array.from(this.activeVoices.keys()).forEach((voiceId) => this.stopVoiceById(voiceId, true));
    this.activeVoices.clear();
    this.spilloverBuses.forEach((bus) => this.disposeChannelBus(bus));
    this.spilloverBuses.clear();
    this.stopPadSourcesImmediate();
    this.activeDrumVoices.forEach((src) => {
      try {
        src.stop();
        src.disconnect();
      } catch {}
    });
    this.activeDrumVoices.clear();
    if (this.ctx && this.padGain) {
      this.padGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
    }
  }

  public getMasterLevels(): { l: number; r: number } {
    if (
      !this.ctx ||
      this.ctx.state !== 'running' ||
      !this.masterAnalyserL ||
      !this.masterAnalyserR ||
      !this.masterDataL ||
      !this.masterDataR
    ) {
      return { l: 0, r: 0 };
    }

    this.masterAnalyserL.getFloatTimeDomainData(this.masterDataL);
    this.masterAnalyserR.getFloatTimeDomainData(this.masterDataR);

    let peakL = 0;
    let peakR = 0;
    for (let i = 0; i < this.masterDataL.length; i++) {
      const aL = Math.abs(this.masterDataL[i]);
      const aR = Math.abs(this.masterDataR[i]);
      if (aL > peakL) peakL = aL;
      if (aR > peakR) peakR = aR;
    }

    const floor = 0.004;
    return {
      l: peakL < floor ? 0 : Math.min(1, peakL * 2.0),
      r: peakR < floor ? 0 : Math.min(1, peakR * 2.0),
    };
  }

  public setMasterVolume(val: number) {
    this.masterVolume = Math.max(0, Math.min(1, val));
    if (this.masterGain && this.ctx) {
      const effective = this.masterMuted ? 0 : this.masterVolume;
      this.masterGain.gain.setTargetAtTime(effective, this.ctx.currentTime, 0.015);
    }
  }

  public setMasterMuted(muted: boolean) {
    this.masterMuted = muted;
    if (this.masterGain && this.ctx) {
      const effective = this.masterMuted ? 0 : this.masterVolume;
      this.masterGain.gain.setTargetAtTime(effective, this.ctx.currentTime, 0.015);
    }
  }
}

export const audioEngine = new AudioEngineManager();
