export type EngineType = 'sample' | 'organ' | 'synth' | 'vst3';

export type AppTheme = 'default' | 'cartoon';

export type TimbreCategoryId =
  | 'pianos'
  | 'eps'
  | 'organs'
  | 'strings'
  | 'brass'
  | 'synths'
  | 'pads'
  | 'guitars';

export type KnobTarget = 'reverb' | 'delay' | 'comp' | 'cutoff' | 'magic1' | 'magic2';

export interface TimbreCategoryMeta {
  id: TimbreCategoryId;
  label: string;
  shortLabel: string;
  wallpaper: string;
}

export const TIMBRE_CATEGORIES: TimbreCategoryMeta[] = [
  {
    id: 'pianos',
    label: 'Pianos',
    shortLabel: 'Piano',
    wallpaper: '/src/assets/images/grand_piano_preview_1797969089616.jpg',
  },
  {
    id: 'eps',
    label: "EP's",
    shortLabel: 'EP',
    wallpaper: '/src/assets/images/stage_ep_preview_1797969089748.jpg',
  },
  {
    id: 'organs',
    label: 'Orgãos',
    shortLabel: 'Orgão',
    wallpaper: '/src/assets/images/tonewheel_organ_preview_1798139421547.jpg',
  },
  {
    id: 'strings',
    label: 'Strings',
    shortLabel: 'Strings',
    wallpaper: '/src/assets/images/strings_pad_preview_1797969089607.jpg',
  },
  {
    id: 'brass',
    label: 'Metais',
    shortLabel: 'Metais',
    wallpaper: '/src/assets/images/brass_section_preview_1797969089805.jpg',
  },
  {
    id: 'synths',
    label: 'Synth / Lead',
    shortLabel: 'Synth',
    wallpaper: '/src/assets/images/synth_lead_preview_1797969090264.jpg',
  },
  {
    id: 'pads',
    label: 'Pads',
    shortLabel: 'Pad',
    wallpaper: '/src/assets/images/choir_pad_preview_1797969090290.jpg',
  },
  {
    id: 'guitars',
    label: 'Guitarras',
    shortLabel: 'Guitarra',
    wallpaper: '/src/assets/images/guitar_clean_preview_1797969100178.jpg',
  },
];

export interface TimbreFileEntry {
  id: string;
  name: string;
  fileName: string;
  relativePath: string;
  extension: string;
  folderId: string;
  categoryId: TimbreCategoryId;
  file?: File;
  nativeId?: string;
  nativePath?: string;
}

export interface TimbreFolder {
  id: string;
  name: string;
  categoryId: TimbreCategoryId;
  files: TimbreFileEntry[];
  addedAt: number;
}

export type Mod1Type = 'rm' | 'trem' | 'apan' | 'awah' | 'wah' | 'pump';
export type Mod2Type = 'chor' | 'flang' | 'phas' | 'vibe' | 'ens' | 'spin';
export type FilterModel = 'small' | 'jc' | 'twin' | 'rotary' | 'lp' | 'hp';
export type ReverbType = 'room' | 'booth' | 'spring' | 'stage' | 'hall' | 'cath';
export type OrganModel = 'b3' | 'transistor' | 'pipe';
export type SynthWaveform = 'supersaw' | 'saw' | 'square' | 'triangle' | 'bell' | 'pad';

export interface FxChainState {
  enabled: boolean;
  mod1: { enabled: boolean; type: Mod1Type; rate: number; amount: number };
  ampEq: { enabled: boolean; model: FilterModel; drive: number; bass: number; mid: number; treble: number; midFreq: number };
  delay: { enabled: boolean; delayMs: number; feedback: number; dryWet: number; pingPong: boolean; filter: number; analog: number };
  mod2: { enabled: boolean; type: Mod2Type; rate: number; amount: number };
  comp: { enabled: boolean; amount: number; fast: boolean };
  reverb: { enabled: boolean; type: ReverbType; dryWet: number; bright: boolean };
  magic1?: { enabled: boolean; amount: number; sync?: boolean };
  magic2?: { enabled: boolean; amount: number };
}

export interface ChannelState {
  id: string;
  name: string;
  color: string;
  power: boolean;
  engineType: EngineType;
  categoryId?: TimbreCategoryId;
  knobTarget?: KnobTarget;
  presetName: string;
  mute: boolean;
  solo: boolean;
  volume: number; // 0 to 1
  pan: number; // -1 to 1
  octave: number; // -3 to +3
  plusOctave?: boolean; // Layers an extra octave note together with every played key
  plusOctaveShift?: number; // -3..-1 or +1..+3 octaves added on top of the original key (default +1)
  transpose: number; // -12 to +12 semitones
  splitLo: string;
  splitHi: string;
  velocityCurve: 'soft' | 'medium' | 'heavy';
  midiChannel: 'omni' | number;
  vst3Enabled?: boolean;
  vst3Send?: number; // 0..1 send level into VST3/AU Effect Bus
  fxChain: FxChainState;
  engineParams: {
    sampleFile?: string;
    folderId?: string;
    timbreId?: string;
    sampleSoftRelease?: boolean;
    drawbars?: number[];
    percussion?: boolean;
    percussionFast?: boolean;
    percussionThird?: boolean;
    scannerVibrato?: number;
    rotarySpeed?: 'stop' | 'slow' | 'fast';
    organModel?: OrganModel;
    synthWaveform?: SynthWaveform;
    cutoff?: number;
    resonance?: number;
    attack?: number;
    decay?: number;
    sustain?: number;
    release?: number;
    unisonDetune?: number;
    vstPluginName?: string;
    vstBypassed?: boolean;
    imagePath?: string;
    nativePath?: string;
  };
}

export interface ContinuousPadState {
  enabled: boolean;
  level: number;
  volume: number; // Individual pad channel fader (0 to 1)
  cutoff: number;
  shimmer: number;
  plusFifth: boolean;
  plusOctave: boolean;
  octave?: number; // -3..+3 octave shift for base pad pitch
  activeNotes: string[];
  sampleName?: string;
  sampleFileName?: string;
}

export interface DrumPadSlot {
  index: number; // 0..15
  name: string;
  fileName?: string;
}

export interface DrumPadState {
  volume: number; // 0..1
  pads: DrumPadSlot[];
}

export interface SetlistItem {
  id: string;
  name: string;
  bpm: number;
  channels: ChannelState[];
  pads: ContinuousPadState;
}

export interface Vst3PluginSlot {
  id: string;
  name: string;
  fileName: string;
  manufacturer?: string;
  format?: string; // 'VST3' | 'AU'
  path?: string;
  hasEditor?: boolean;
  target: 'master' | string; // 'master' or channelId
  bypassed: boolean;
  mix: number; // 0..1
}

export interface PresetSlot {
  slot: number; // 1..8
  name: string;
  stored: boolean;
  channels: ChannelState[];
  pads: ContinuousPadState;
  drumPads?: DrumPadState;
  masterVolume?: number;
  masterMuted?: boolean;
  performanceSettings?: PerformanceSettingsState;
  vstPlugins?: Vst3PluginSlot[];
  vstRackJson?: string;
  selectedFxChannelId?: string;
}

export interface ConnectedMidiDevice {
  id: string;
  name: string;
  manufacturer: string;
  state: 'connected' | 'disconnected';
}

export type MidiControlKind = 'continuous' | 'toggle' | 'trigger';
export type MidiSourceType = 'cc' | 'note' | 'pitchbend' | 'program';
export type MidiCcButtonMode = 'rising' | 'toggle' | 'pulse';

export interface MidiMapping {
  controlId: string;
  label: string;
  kind: MidiControlKind;
  sourceType: MidiSourceType;
  midiChannel: number; // 1..16
  number: number; // CC, Note, or Program number
  deviceId?: string;
  ccMode?: MidiCcButtonMode;
}

export interface AudioSettingsState {
  isStandalone: boolean;
  hasControlPanel?: boolean;
  deviceType: string;
  deviceTypes: string[];
  outputDeviceName: string;
  outputDevices: string[];
  inputDeviceName: string;
  sampleRate: number;
  sampleRates: number[];
  bufferSize: number;
  bufferSizes: number[];
}

export interface MasterEqState {
  lowDb: number;  // -12..+12 (160 Hz)
  midDb: number;  // -12..+12 (1 kHz)
  highDb: number; // -12..+12 (5.5 kHz)
}

export interface PerformanceSettingsState {
  bpm: number; // 40..240
  syncDelayToBpm: boolean;
  syncMagic1ToBpm: boolean;
  masterEq: MasterEqState;
}
