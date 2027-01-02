/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  ChannelState,
  ContinuousPadState,
  DrumPadState,
  PresetSlot,
  AudioSettingsState,
  ConnectedMidiDevice,
  Vst3PluginSlot,
  TIMBRE_CATEGORIES,
  TimbreCategoryId,
  TimbreFileEntry,
  TimbreFolder,
  MidiMapping,
  MidiCcButtonMode,
  Mod1Type,
  Mod2Type,
  FilterModel,
  ReverbType,
  PerformanceSettingsState,
  AppTheme,
} from './types';
import { MidiLearnProvider, ArmedMidiTarget, formatMidiMappingBadge } from './MidiLearnContext';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { ChannelStrip } from './components/ChannelStrip';
import { MasterStrip } from './components/MasterStrip';
import { ContinuousPadStrip } from './components/ContinuousPadStrip';
import { EffectsDrawer } from './components/EffectsDrawer';
import { VirtualKeyboard, VirtualKeyboardHandle } from './components/VirtualKeyboard';
import { SettingsModal } from './components/SettingsModal';
import { TimbreManagerModal } from './components/TimbreManagerModal';
import { TimbrePickerModal } from './components/TimbrePickerModal';
import { Vst3Modal } from './components/Vst3Modal';
import { FlowchartLines } from './components/FlowchartLines';
import { SharedKnobSvgDefs } from './components/FxKnob';
import { audioEngine } from './audioEngine';
import { midiToNoteName, noteNameToMidi, isMidiInChannelSplit } from './utils/midiNotes';
import { detectChordName } from './utils/chordDetector';
import {
  isNativeJuce,
  nativePickTimbreFile,
  nativePickTimbreFolder,
  nativePickTimbreFiles,
  nativeGetLoadedPlugins,
  nativeRemovePlugin,
  nativeSetPluginParams,
  nativeSerializePluginRack,
  nativeRestorePluginRack,
  nativeGetAudioState,
  nativeSetAudioSettings,
  nativeOpenAudioSettings,
  nativeOpenAudioControlPanel,
  nativeSavePresetFile,
  nativeOpenPresetFile,
  nativeCheckPathsExist,
} from './utils/nativeBridge';

const SUPPORTED_TIMBRE_EXTENSIONS = new Set([
  'sf2',
  'sf3',
  'sfz',
  'npno',
  'nsmp',
  'nsmp3',
  'nsmp4',
  'wav',
  'aif',
  'aiff',
  'ogg',
  'flac',
  'mp3',
  'm4a',
]);

const CHANNEL_COLORS = [
  'bg-blue-500',
  'bg-orange-500',
  'bg-purple-500',
  'bg-yellow-500',
  'bg-cyan-500',
  'bg-pink-500',
  'bg-red-500',
  'bg-emerald-500',
];

const STAGE_ON_LETTERS = ['S', 'T', 'A', 'G', 'E', 'O', 'N'] as const;

const createEmptyChannel = (index: number): ChannelState => ({
  id: `ch${index}`,
  name: STAGE_ON_LETTERS[index - 1] || `Canal ${index}`,
  color: CHANNEL_COLORS[(index - 1) % CHANNEL_COLORS.length],
  power: true,
  engineType: 'sample',
  knobTarget: 'reverb',
  presetName: 'Vazio',
  mute: false,
  solo: false,
  volume: 0.76,
  pan: 0,
  octave: 0,
  plusOctave: false,
  plusOctaveShift: 1,
  transpose: 0,
  splitLo: 'C0',
  splitHi: 'C7',
  velocityCurve: 'medium',
  midiChannel: 'omni',
  vst3Enabled: false,
  fxChain: {
    enabled: true,
    mod1: { enabled: false, type: 'trem', rate: 0.2, amount: 0 },
    ampEq: { enabled: false, model: 'small', drive: 0, bass: 0.5, mid: 0.5, treble: 0.5, midFreq: 0.5 },
    delay: { enabled: false, delayMs: 350, feedback: 0.32, dryWet: 0, pingPong: true, filter: 0, analog: 0 },
    mod2: { enabled: false, type: 'chor', rate: 0.3, amount: 0 },
    comp: { enabled: false, amount: 0, fast: false },
    reverb: { enabled: false, type: 'hall', dryWet: 0, bright: false },
    magic1: { enabled: true, amount: 0 },
    magic2: { enabled: true, amount: 0 },
  },
  engineParams: {
    cutoff: 12000,
    resonance: 1,
  },
});

const INITIAL_CHANNELS: ChannelState[] = Array.from({ length: 7 }, (_, i) =>
  createEmptyChannel(i + 1)
);

const INITIAL_PADS: ContinuousPadState = {
  enabled: false,
  level: 0,
  volume: 0.72,
  cutoff: 2500,
  shimmer: 0,
  plusFifth: false,
  plusOctave: false,
  octave: 0,
  activeNotes: [],
};

const INITIAL_DRUM_PADS: DrumPadState = {
  volume: 0.80,
  pads: Array.from({ length: 16 }, (_, index) => ({
    index,
    name: '',
  })),
};

const PRESET_STORAGE_KEY = 'stage_on_preset_slots_v1';
const PRESET_VST_STORAGE_PREFIX = 'stageon_preset_vst_v1_';
const MIDI_MAPPINGS_STORAGE_KEY = 'stage_on_midi_mappings_v1';
const TIMBRE_FOLDERS_STORAGE_KEY = 'stage_on_timbre_folders_v1';
const PERF_STORAGE_KEY = 'stageon_perf_settings_v1';
const VST_RACK_STORAGE_KEY = 'stageon_vst_rack_v1';
const THEME_STORAGE_KEY = 'stageon_theme_v1';
const SETLIST_NAME_STORAGE_KEY = 'stageon_setlist_name_v1';
const MASTER_BOOST_STORAGE_KEY = 'stageon_master_boost_v1';

const DEFAULT_PERFORMANCE_SETTINGS: PerformanceSettingsState = {
  bpm: 120,
  syncDelayToBpm: false,
  syncMagic1ToBpm: false,
  masterEq: { lowDb: 0, midDb: 0, highDb: 0 },
};

const PAD_NOTE_FREQUENCIES: Record<string, number> = {
  C: 130.81,
  'C#': 138.59,
  D: 146.83,
  'D#': 155.56,
  E: 164.81,
  F: 174.61,
  'F#': 185.0,
  G: 196.0,
  'G#': 207.65,
  A: 220.0,
  'A#': 233.08,
  B: 246.94,
};

const MOD1_TYPES: Mod1Type[] = ['rm', 'trem', 'apan', 'awah', 'wah', 'pump'];
const MOD2_TYPES: Mod2Type[] = ['chor', 'flang', 'phas', 'vibe', 'ens', 'spin'];
const AMP_MODELS: FilterModel[] = ['small', 'jc', 'twin', 'rotary', 'lp', 'hp'];
const REVERB_TYPES: ReverbType[] = ['room', 'booth', 'spring', 'stage', 'hall', 'cath'];

const cloneChannels = (list: ChannelState[]): ChannelState[] =>
  list.slice(0, 7).map((c) => ({
    ...c,
    plusOctave: Boolean(c.plusOctave),
    plusOctaveShift:
      typeof c.plusOctaveShift === 'number' && c.plusOctaveShift !== 0
        ? Math.max(-3, Math.min(3, Math.round(c.plusOctaveShift)))
        : 1,
    vst3Enabled: c.vst3Enabled ?? false,
    vst3Send: typeof c.vst3Send === 'number' ? c.vst3Send : 1,
    fxChain: {
      enabled: c.fxChain.enabled,
      mod1: { ...c.fxChain.mod1 },
      ampEq: { ...c.fxChain.ampEq },
      delay: { ...c.fxChain.delay },
      mod2: { ...c.fxChain.mod2 },
      comp: { ...c.fxChain.comp },
      reverb: { ...c.fxChain.reverb },
      magic1: {
        enabled: c.fxChain.magic1?.enabled ?? true,
        amount: c.fxChain.magic1?.amount ?? 0,
        sync: c.fxChain.magic1?.sync ?? false,
      },
      magic2: { enabled: c.fxChain.magic2?.enabled ?? true, amount: c.fxChain.magic2?.amount ?? 0 },
    },
    engineParams: {
      ...c.engineParams,
      drawbars: c.engineParams.drawbars ? [...c.engineParams.drawbars] : undefined,
    },
  }));

const clonePads = (p: ContinuousPadState): ContinuousPadState => ({
  ...p,
  volume: typeof p.volume === 'number' ? p.volume : 0.72,
  octave: typeof p.octave === 'number' ? p.octave : 0,
  activeNotes: Array.isArray(p.activeNotes) && p.activeNotes.length > 0 ? [p.activeNotes[0]] : [],
});

const cloneDrumPads = (d?: DrumPadState): DrumPadState => ({
  volume: typeof d?.volume === 'number' ? d.volume : INITIAL_DRUM_PADS.volume,
  pads: Array.from({ length: 16 }, (_, idx) => {
    const match = d?.pads?.find((p) => p && p.index === idx);
    return {
      index: idx,
      name: typeof match?.name === 'string' ? match.name : '',
      fileName: typeof match?.fileName === 'string' ? match.fileName : undefined,
    };
  }),
});

const clonePerformanceSettings = (p?: PerformanceSettingsState): PerformanceSettingsState => ({
  bpm: typeof p?.bpm === 'number' ? Math.max(40, Math.min(240, p.bpm)) : 120,
  syncDelayToBpm: Boolean(p?.syncDelayToBpm),
  syncMagic1ToBpm: Boolean(p?.syncMagic1ToBpm),
  masterEq: {
    lowDb: typeof p?.masterEq?.lowDb === 'number' ? p.masterEq.lowDb : 0,
    midDb: typeof p?.masterEq?.midDb === 'number' ? p.masterEq.midDb : 0,
    highDb: typeof p?.masterEq?.highDb === 'number' ? p.masterEq.highDb : 0,
  },
});

const cloneVstPlugins = (list?: Vst3PluginSlot[]): Vst3PluginSlot[] =>
  Array.isArray(list) ? list.map((p) => ({ ...p })) : [];

const loadInitialTimbreFolders = (): TimbreFolder[] => {
  try {
    const raw = localStorage.getItem(TIMBRE_FOLDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((f) => f && typeof f.id === 'string' && Array.isArray(f.files))
      .map((f) => ({
        id: f.id,
        name: typeof f.name === 'string' ? f.name : 'Pasta de Timbres',
        categoryId: f.categoryId || 'pianos',
        addedAt: typeof f.addedAt === 'number' ? f.addedAt : Date.now(),
        files: f.files
          .filter((entry: TimbreFileEntry) => entry && typeof entry.id === 'string' && typeof entry.fileName === 'string')
          .map((entry: TimbreFileEntry) => ({
            id: entry.id,
            nativeId: entry.nativeId,
            nativePath: entry.nativePath,
            name: entry.name || entry.fileName,
            fileName: entry.fileName,
            relativePath: entry.relativePath || entry.fileName,
            extension: entry.extension || 'bin',
            folderId: entry.folderId || f.id,
            categoryId: entry.categoryId || f.categoryId || 'pianos',
          })),
      }))
      .filter((f) => f.files.length > 0);
  } catch {
    return [];
  }
};

const loadInitialMidiMappings = (): Record<string, MidiMapping> => {
  try {
    const raw = localStorage.getItem(MIDI_MAPPINGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, MidiMapping>;
  } catch {
    return {};
  }
};

const createDefaultPresetSlots = (): PresetSlot[] =>
  Array.from({ length: 8 }, (_, idx) => ({
    slot: idx + 1,
    name: `Preset ${idx + 1}`,
    stored: false,
    channels: cloneChannels(INITIAL_CHANNELS),
    pads: clonePads(INITIAL_PADS),
    drumPads: cloneDrumPads(INITIAL_DRUM_PADS),
    masterVolume: 0.80,
    masterMuted: false,
  }));

const getPresetVstRackKey = (slotNumber: number) => `${PRESET_VST_STORAGE_PREFIX}${slotNumber}`;

const readPresetSlotVstRack = (slotNumber: number, legacyInline?: unknown): string | undefined => {
  try {
    const dedicated = localStorage.getItem(getPresetVstRackKey(slotNumber));
    if (typeof dedicated === 'string') return dedicated;
  } catch {
    // Ignore storage read errors
  }
  return typeof legacyInline === 'string' ? legacyInline : undefined;
};

const writePresetSlotVstRack = (slotNumber: number, rackJson?: string) => {
  try {
    const key = getPresetVstRackKey(slotNumber);
    if (typeof rackJson === 'string') {
      localStorage.setItem(key, rackJson);
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota errors
  }
};

const serializePresetSlotsForStorage = (slots: PresetSlot[]) =>
  slots.map(({ vstRackJson: _omitVstRack, ...rest }) => rest);

const loadInitialPresetSlots = (): PresetSlot[] => {
  const defaults = createDefaultPresetSlots();
  try {
    const raw = localStorage.getItem(PRESET_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return defaults;
    return defaults.map((def) => {
      const match = parsed.find((item) => item && item.slot === def.slot);
      if (!match || !Array.isArray(match.channels) || match.channels.length === 0) return def;
      return {
        slot: def.slot,
        name: typeof match.name === 'string' && match.name.trim() ? match.name : def.name,
        stored: Boolean(match.stored),
        channels: cloneChannels(match.channels),
        pads: match.pads ? clonePads(match.pads) : clonePads(INITIAL_PADS),
        drumPads: match.drumPads ? cloneDrumPads(match.drumPads) : cloneDrumPads(INITIAL_DRUM_PADS),
        masterVolume: typeof match.masterVolume === 'number' ? match.masterVolume : 0.80,
        masterMuted: Boolean(match.masterMuted),
        performanceSettings: match.performanceSettings
          ? clonePerformanceSettings(match.performanceSettings)
          : undefined,
        vstPlugins: Array.isArray(match.vstPlugins) ? cloneVstPlugins(match.vstPlugins) : undefined,
        vstRackJson: readPresetSlotVstRack(def.slot, match.vstRackJson),
        selectedFxChannelId:
          typeof match.selectedFxChannelId === 'string' ? match.selectedFxChannelId : undefined,
      };
    });
  } catch {
    return defaults;
  }
};

export default function App() {
  const initialPresetSlotsRef = useRef<PresetSlot[] | null>(null);
  const getInitialPresetSlots = () => {
    if (!initialPresetSlotsRef.current) {
      initialPresetSlotsRef.current = loadInitialPresetSlots();
    }
    return initialPresetSlotsRef.current;
  };

  const [presetSlots, setPresetSlots] = useState<PresetSlot[]>(getInitialPresetSlots);
  const [activePresetSlot, setActivePresetSlot] = useState<number>(1);
  const [presetName, setPresetName] = useState<string>(() => getInitialPresetSlots()[0]?.name || 'Preset 1');
  const [isStoring, setIsStoring] = useState<boolean>(false);
  const [flashingPresetSlot, setFlashingPresetSlot] = useState<number | null>(null);

  const [channels, setChannels] = useState<ChannelState[]>(() =>
    cloneChannels(getInitialPresetSlots()[0]?.channels || INITIAL_CHANNELS)
  );
  const [masterVolume, setMasterVolume] = useState<number>(
    () => getInitialPresetSlots()[0]?.masterVolume ?? 0.80
  );
  const [masterMuted, setMasterMuted] = useState<boolean>(
    () => getInitialPresetSlots()[0]?.masterMuted ?? false
  );
  const [masterBoost, setMasterBoost] = useState<boolean>(() => {
    try {
      return localStorage.getItem(MASTER_BOOST_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    audioEngine.setMasterBoost(masterBoost);
    try {
      localStorage.setItem(MASTER_BOOST_STORAGE_KEY, masterBoost ? 'true' : 'false');
    } catch {
      // Ignore storage quota errors
    }
  }, [masterBoost]);
  const [vstPlugins, setVstPlugins] = useState<Vst3PluginSlot[]>(() =>
    cloneVstPlugins(getInitialPresetSlots()[0]?.vstPlugins)
  );

  const [appTheme, setAppTheme] = useState<AppTheme>(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      return saved === 'cartoon' ? 'cartoon' : 'default';
    } catch {
      return 'default';
    }
  });

  const [setlistName, setSetlistName] = useState<string>(() => {
    try {
      return localStorage.getItem(SETLIST_NAME_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });

  const [backupFeedback, setBackupFeedback] = useState<{
    kind: 'ok' | 'warn' | 'error';
    message: string;
    missingItems?: string[];
  } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(SETLIST_NAME_STORAGE_KEY, setlistName);
    } catch {
      // Ignore storage quota errors
    }
  }, [setlistName]);

  useEffect(() => {
    document.documentElement.dataset.theme = appTheme;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, appTheme);
    } catch {
      // Ignore storage quota errors
    }
  }, [appTheme]);

  const [performanceSettings, setPerformanceSettings] = useState<PerformanceSettingsState>(() => {
    const slot1 = getInitialPresetSlots()[0];
    if (slot1?.stored && slot1.performanceSettings) {
      return clonePerformanceSettings(slot1.performanceSettings);
    }
    try {
      const raw = localStorage.getItem(PERF_STORAGE_KEY);
      if (!raw) return clonePerformanceSettings(DEFAULT_PERFORMANCE_SETTINGS);
      const p = JSON.parse(raw) as Partial<PerformanceSettingsState>;
      return clonePerformanceSettings(p as PerformanceSettingsState);
    } catch {
      return clonePerformanceSettings(DEFAULT_PERFORMANCE_SETTINGS);
    }
  });

  // Persist & sync global BPM, Sync options, and 3-band Master EQ to native engine
  useEffect(() => {
    audioEngine.setGlobalBpm(performanceSettings.bpm);
    audioEngine.setMasterEq(
      performanceSettings.masterEq.lowDb,
      performanceSettings.masterEq.midDb,
      performanceSettings.masterEq.highDb
    );
    try {
      localStorage.setItem(PERF_STORAGE_KEY, JSON.stringify(performanceSettings));
    } catch {
      // Ignore storage quota errors
    }

    const syncedDelayMs = Math.max(20, Math.min(1900, Math.round((60000 / performanceSettings.bpm) * 0.5)));
    setChannels((prev) => {
      let changed = false;
      const next = prev.map((ch) => {
        const curSync = ch.fxChain.magic1?.sync ?? false;
        const needMagicSync = curSync !== performanceSettings.syncMagic1ToBpm;
        const needDelaySync =
          performanceSettings.syncDelayToBpm && Math.abs(ch.fxChain.delay.delayMs - syncedDelayMs) > 1;
        if (!needMagicSync && !needDelaySync) return ch;
        changed = true;
        return {
          ...ch,
          fxChain: {
            ...ch.fxChain,
            delay: needDelaySync ? { ...ch.fxChain.delay, delayMs: syncedDelayMs } : ch.fxChain.delay,
            magic1: needMagicSync
              ? {
                  enabled: ch.fxChain.magic1?.enabled ?? true,
                  amount: ch.fxChain.magic1?.amount ?? 0,
                  sync: performanceSettings.syncMagic1ToBpm,
                }
              : ch.fxChain.magic1,
          },
        };
      });
      return changed ? next : prev;
    });
  }, [performanceSettings]);

  // Hydrate & auto-restore native VST3/AU plugin rack (including plugin presets) on launch
  const vstRackHydratedRef = useRef(false);
  useEffect(() => {
    if (!isNativeJuce()) return;
    let active = true;
    const syncFromNative = async () => {
      let list = await nativeGetLoadedPlugins();
      if (!active) return;
      const slot1 = presetSlots[0];
      if (list.length === 0) {
        try {
          const savedRack =
            (slot1?.stored && typeof slot1.vstRackJson === 'string' ? slot1.vstRackJson : undefined) ||
            localStorage.getItem(VST_RACK_STORAGE_KEY);
          if (savedRack && savedRack !== '[]') {
            await nativeRestorePluginRack(savedRack);
            list = await nativeGetLoadedPlugins();
          }
        } catch {
          // Ignore storage errors
        }
      }
      if (!active) return;
      const savedSlotsMeta = slot1?.vstPlugins || [];
      setVstPlugins(
        list.map((p) => {
          const savedMeta = savedSlotsMeta.find((sp) => sp.id === p.id || sp.path === p.path);
          return {
            id: p.id,
            name: p.name,
            fileName: p.path.split(/[\\/]/).pop() || p.name,
            manufacturer: p.manufacturer,
            format: p.format,
            path: p.path,
            hasEditor: p.hasEditor,
            target: savedMeta?.target || 'fxbus',
            bypassed: p.bypassed,
            mix: p.mix,
          };
        })
      );
      vstRackHydratedRef.current = true;
    };
    void syncFromNative();
    return () => {
      active = false;
    };
  }, []);

  // Persist VST3/AU rack state whenever plugins change in native host
  useEffect(() => {
    if (!isNativeJuce() || !vstRackHydratedRef.current) return;
    const timer = setTimeout(() => {
      void nativeSerializePluginRack().then((json) => {
        try {
          localStorage.setItem(VST_RACK_STORAGE_KEY, json);
        } catch {
          // Ignore storage quota errors
        }
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [vstPlugins]);

  const sanitizeTimbreFoldersPayload = (raw: unknown): TimbreFolder[] => {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((f): f is TimbreFolder => Boolean(f && typeof f === 'object' && typeof (f as TimbreFolder).id === 'string' && Array.isArray((f as TimbreFolder).files)))
      .map((f) => ({
        id: f.id,
        name: typeof f.name === 'string' ? f.name : 'Pasta de Timbres',
        categoryId: f.categoryId || 'pianos',
        addedAt: typeof f.addedAt === 'number' ? f.addedAt : Date.now(),
        files: f.files
          .filter((entry) => entry && typeof entry.id === 'string' && typeof entry.fileName === 'string')
          .map((entry) => ({
            id: entry.id,
            nativeId: entry.nativeId,
            nativePath: entry.nativePath,
            name: entry.name || entry.fileName,
            fileName: entry.fileName,
            relativePath: entry.relativePath || entry.fileName,
            extension: entry.extension || 'bin',
            folderId: entry.folderId || f.id,
            categoryId: entry.categoryId || f.categoryId || 'pianos',
          })),
      }))
      .filter((f) => f.files.length > 0);
  };

  const mergeTimbreFolders = (existing: TimbreFolder[], incoming: TimbreFolder[]): TimbreFolder[] => {
    const byId = new Map<string, TimbreFolder>();
    existing.forEach((f) => byId.set(f.id, f));
    incoming.forEach((incFolder) => {
      const prevFolder = byId.get(incFolder.id);
      if (!prevFolder) {
        byId.set(incFolder.id, incFolder);
        return;
      }
      const entryMap = new Map<string, TimbreFileEntry>();
      prevFolder.files.forEach((e) => entryMap.set(e.id, e));
      incFolder.files.forEach((incEntry) => {
        const prevEntry = entryMap.get(incEntry.id);
        entryMap.set(
          incEntry.id,
          prevEntry?.file ? { ...incEntry, file: prevEntry.file } : incEntry
        );
      });
      byId.set(incFolder.id, {
        ...prevFolder,
        name: incFolder.name || prevFolder.name,
        categoryId: incFolder.categoryId || prevFolder.categoryId,
        files: Array.from(entryMap.values()),
      });
    });
    return Array.from(byId.values());
  };

  const resolveChannelTimbreMatch = (
    ch: ChannelState,
    folders: TimbreFolder[]
  ): TimbreFileEntry | undefined => {
    const sampleFile = ch.engineParams.sampleFile;
    const timbreId = ch.engineParams.timbreId;
    const savedNativePath = ch.engineParams.nativePath;
    const folderId = ch.engineParams.folderId;

    const findBestMatch = (list: TimbreFileEntry[]) =>
      (timbreId && list.find((e) => e.id === timbreId || e.nativeId === timbreId)) ||
      (savedNativePath && list.find((e) => e.nativePath === savedNativePath)) ||
      (sampleFile && list.find((e) => e.fileName === sampleFile)) ||
      undefined;

    const relatedFolders = folderId
      ? folders.filter((f) => f.id === folderId)
      : ch.categoryId
      ? folders.filter((f) => f.categoryId === ch.categoryId)
      : [];

    const categoryFolders = ch.categoryId
      ? folders.filter((f) => f.categoryId === ch.categoryId)
      : [];

    return (
      findBestMatch(relatedFolders.flatMap((f) => f.files)) ||
      findBestMatch(categoryFolders.flatMap((f) => f.files)) ||
      findBestMatch(folders.flatMap((f) => f.files))
    );
  };

  const syncChannelAudioBuffers = async (
    restoredChannels: ChannelState[],
    foldersSnapshot: TimbreFolder[],
    presetLabel?: string
  ): Promise<string[]> => {
    const missing: string[] = [];
    const candidateEntries = restoredChannels.map((ch) => {
      const sampleFile = ch.engineParams.sampleFile;
      const timbreId = ch.engineParams.timbreId;
      const savedNativePath = ch.engineParams.nativePath;
      const hasRef = Boolean(sampleFile || timbreId || savedNativePath);
      const match = hasRef ? resolveChannelTimbreMatch(ch, foldersSnapshot) : undefined;
      const resolvedPath = match?.nativePath || savedNativePath || '';
      const resolvedId = match?.nativeId || timbreId || savedNativePath || '';
      const displayName =
        sampleFile || match?.fileName || ch.presetName || 'Timbre';
      return { ch, hasRef, match, resolvedPath, resolvedId, displayName };
    });

    const pathsToCheck = isNativeJuce()
      ? candidateEntries
          .filter((item) => item.hasRef && Boolean(item.resolvedPath))
          .map((item) => item.resolvedPath)
      : [];
    const existenceResults =
      pathsToCheck.length > 0 ? await nativeCheckPathsExist(pathsToCheck) : [];
    const pathExistsMap = new Map<string, boolean>();
    pathsToCheck.forEach((p, idx) => pathExistsMap.set(p, Boolean(existenceResults[idx])));

    await Promise.all(
      candidateEntries.map(async ({ ch, hasRef, match, resolvedPath, resolvedId, displayName }) => {
        if (!hasRef) {
          audioEngine.clearChannelBuffer(ch.id);
          return;
        }

        const chLetter = STAGE_ON_LETTERS[Number(ch.id.replace('ch', '')) - 1] || ch.id.toUpperCase();
        const label = presetLabel
          ? `${presetLabel} · Canal ${chLetter}: ${displayName}`
          : `Canal ${chLetter}: ${displayName}`;

        if (isNativeJuce()) {
          const existsOnDisk = resolvedPath
            ? pathExistsMap.get(resolvedPath) ?? false
            : Boolean(match?.nativeId || match?.file);

          if (!existsOnDisk) {
            audioEngine.clearChannelBuffer(ch.id);
            missing.push(label);
            return;
          }

          if (resolvedId) {
            const res = await audioEngine.loadChannelNativeById(ch.id, resolvedId, -1, -1, resolvedPath);
            if (!res.ok) {
              audioEngine.clearChannelBuffer(ch.id);
              missing.push(label);
            }
            return;
          }

          if (match?.file) {
            const ok = await audioEngine.loadChannelFile(ch.id, match.file);
            if (!ok) {
              audioEngine.clearChannelBuffer(ch.id);
              missing.push(label);
            }
            return;
          }

          audioEngine.clearChannelBuffer(ch.id);
          missing.push(label);
        } else {
          if (!match) {
            audioEngine.clearChannelBuffer(ch.id);
            missing.push(label);
          } else if (match.file) {
            await audioEngine.loadChannelFile(ch.id, match.file);
          }
        }
      })
    );

    return missing;
  };

  const detectMissingTimbresAcrossSlots = async (
    slots: PresetSlot[],
    folders: TimbreFolder[]
  ): Promise<string[]> => {
    const items: Array<{ label: string; hasMatch: boolean; resolvedPath: string }> = [];
    const seen = new Set<string>();

    slots.forEach((slot) => {
      if (!slot.stored) return;
      slot.channels.forEach((ch) => {
        const sampleFile = ch.engineParams.sampleFile;
        const timbreId = ch.engineParams.timbreId;
        const savedNativePath = ch.engineParams.nativePath;
        if (!sampleFile && !timbreId && !savedNativePath) return;

        const match = resolveChannelTimbreMatch(ch, folders);
        const resolvedPath = match?.nativePath || savedNativePath || '';
        const chLetter = STAGE_ON_LETTERS[Number(ch.id.replace('ch', '')) - 1] || ch.id.toUpperCase();
        const displayName = sampleFile || match?.fileName || ch.presetName || 'Timbre';
        const label = `Preset ${slot.slot} (${slot.name}) · Canal ${chLetter}: ${displayName}`;
        if (seen.has(label)) return;
        seen.add(label);

        items.push({
          label,
          hasMatch: Boolean(match),
          resolvedPath,
        });
      });
    });

    if (items.length === 0) return [];

    if (!isNativeJuce()) {
      return items.filter((it) => !it.hasMatch).map((it) => it.label);
    }

    const pathsToCheck = items.filter((it) => Boolean(it.resolvedPath)).map((it) => it.resolvedPath);
    const existenceResults =
      pathsToCheck.length > 0 ? await nativeCheckPathsExist(pathsToCheck) : [];
    const pathExistsMap = new Map<string, boolean>();
    pathsToCheck.forEach((p, idx) => pathExistsMap.set(p, Boolean(existenceResults[idx])));

    return items
      .filter((it) => (it.resolvedPath ? !pathExistsMap.get(it.resolvedPath) : !it.hasMatch))
      .map((it) => it.label);
  };

  const makeSafeFileName = (rawName: string): string => {
    const cleaned = rawName
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
      .replace(/\s+/g, '_');
    const base = cleaned || `stageon-conjunto-${new Date().toISOString().slice(0, 10)}`;
    return base.toLowerCase().endsWith('.json') ? base : `${base}.json`;
  };

  const handleExportBackup = async () => {
    const rackJson = isNativeJuce()
      ? await nativeSerializePluginRack()
      : localStorage.getItem(VST_RACK_STORAGE_KEY) || '[]';

    const cleanName = setlistName.trim() || `Conjunto ${new Date().toISOString().slice(0, 10)}`;
    const serializableFolders = sanitizeTimbreFoldersPayload(timbreFolders);

    // Ensure the currently edited preset slot snapshot reflects the latest edits if stored or active
    const payload = {
      version: 2,
      setlistName: cleanName,
      exportedAt: new Date().toISOString(),
      presetSlots,
      timbreFolders: serializableFolders,
      midiMappings,
      performanceSettings,
      vstRackJson: rackJson,
      theme: appTheme,
    };

    const jsonText = JSON.stringify(payload, null, 2);
    const fileName = makeSafeFileName(cleanName);

    if (isNativeJuce()) {
      const res = await nativeSavePresetFile(fileName, jsonText);
      if (res.cancelled) return;
      if (!res.ok) {
        const errMsg = res.error || 'Não foi possível salvar o arquivo do conjunto.';
        setBackupFeedback({ kind: 'error', message: errMsg });
        showLoadError(errMsg);
        return;
      }
      setSetlistName(cleanName);
      setBackupFeedback({
        kind: 'ok',
        message: `Conjunto "${cleanName}" salvo com sucesso em ${res.fileName || fileName}.`,
      });
      return;
    }

    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setSetlistName(cleanName);
    setBackupFeedback({
      kind: 'ok',
      message: `Conjunto "${cleanName}" exportado como ${fileName}.`,
    });
  };

  const applyImportedBackupJson = async (text: string, sourceFileName?: string) => {
    try {
      const parsed = JSON.parse(text) as {
        setlistName?: string;
        presetSlots?: PresetSlot[];
        timbreFolders?: TimbreFolder[];
        midiMappings?: Record<string, MidiMapping>;
        performanceSettings?: PerformanceSettingsState;
        vstRackJson?: string;
        theme?: AppTheme;
      };

      const hasValidContent =
        Array.isArray(parsed.presetSlots) ||
        Boolean(parsed.midiMappings) ||
        Boolean(parsed.performanceSettings) ||
        typeof parsed.vstRackJson === 'string';
      if (!hasValidContent) {
        throw new Error('Invalid backup structure');
      }

      const fallbackName = sourceFileName
        ? sourceFileName.replace(/\.json$/i, '').replace(/_/g, ' ')
        : '';
      const importedSetlistName =
        (typeof parsed.setlistName === 'string' && parsed.setlistName.trim()) || fallbackName;
      if (importedSetlistName) {
        setSetlistName(importedSetlistName);
      }

      // Restore/merge timbre folder metadata first so presets can resolve paths immediately
      let effectiveFolders = timbreFoldersRef.current;
      if (Array.isArray(parsed.timbreFolders) && parsed.timbreFolders.length > 0) {
        const incomingFolders = sanitizeTimbreFoldersPayload(parsed.timbreFolders);
        if (incomingFolders.length > 0) {
          effectiveFolders = mergeTimbreFolders(timbreFoldersRef.current, incomingFolders);
          setTimbreFolders(effectiveFolders);
          try {
            localStorage.setItem(
              TIMBRE_FOLDERS_STORAGE_KEY,
              JSON.stringify(sanitizeTimbreFoldersPayload(effectiveFolders))
            );
          } catch {
            // Ignore storage quota errors
          }
        }
      }

      let missingItems: string[] = [];

      if (Array.isArray(parsed.presetSlots) && parsed.presetSlots.length > 0) {
        const sanitized = createDefaultPresetSlots().map((def) => {
          const m = parsed.presetSlots!.find((s) => s && s.slot === def.slot);
          if (!m || !Array.isArray(m.channels)) return def;
          return {
            ...def,
            name: typeof m.name === 'string' && m.name.trim() ? m.name : def.name,
            stored: Boolean(m.stored),
            channels: cloneChannels(m.channels),
            pads: m.pads ? clonePads(m.pads) : def.pads,
            drumPads: m.drumPads ? cloneDrumPads(m.drumPads) : def.drumPads,
            masterVolume: typeof m.masterVolume === 'number' ? m.masterVolume : 0.80,
            masterMuted: Boolean(m.masterMuted),
            performanceSettings: m.performanceSettings
              ? clonePerformanceSettings(m.performanceSettings)
              : undefined,
            vstPlugins: Array.isArray(m.vstPlugins) ? cloneVstPlugins(m.vstPlugins) : undefined,
            vstRackJson: typeof m.vstRackJson === 'string' ? m.vstRackJson : undefined,
            selectedFxChannelId:
              typeof m.selectedFxChannelId === 'string' ? m.selectedFxChannelId : undefined,
          };
        });

        audioEngine.beginPresetTransition();
        setPresetSlots(sanitized);
        sanitized.forEach((slotItem) => {
          writePresetSlotVstRack(slotItem.slot, slotItem.vstRackJson);
        });
        try {
          localStorage.setItem(
            PRESET_STORAGE_KEY,
            JSON.stringify(serializePresetSlotsForStorage(sanitized))
          );
        } catch {
          // Ignore storage quota errors
        }

        const current =
          sanitized.find((s) => s.slot === activePresetSlot && s.stored) ||
          sanitized.find((s) => s.stored) ||
          sanitized[0];

        if (current) {
          const restoredChannels = cloneChannels(current.channels);
          const nextMasterVol = typeof current.masterVolume === 'number' ? current.masterVolume : 0.80;
          const nextMasterMuted = Boolean(current.masterMuted);

          setActivePresetSlot(current.slot);
          setChannels(restoredChannels);
          setPads(clonePads(current.pads));
          if (current.drumPads) setDrumPads(cloneDrumPads(current.drumPads));
          setMasterVolume(nextMasterVol);
          setMasterMuted(nextMasterMuted);
          audioEngine.setMasterVolume(nextMasterVol);
          audioEngine.setMasterMuted(nextMasterMuted);
          if (current.performanceSettings) {
            setPerformanceSettings(clonePerformanceSettings(current.performanceSettings));
          }
          if (current.selectedFxChannelId) {
            setSelectedFxChannelId(current.selectedFxChannelId);
          }
          setPresetName(current.name);

          // Reload audio buffers for the active preset (skipping missing ones gracefully)
          await syncChannelAudioBuffers(
            restoredChannels,
            effectiveFolders,
            `Preset ${current.slot} (${current.name})`
          );
        }

        missingItems = await detectMissingTimbresAcrossSlots(sanitized, effectiveFolders);
      }

      if (parsed.midiMappings && typeof parsed.midiMappings === 'object') {
        setMidiMappings(parsed.midiMappings);
      }
      if (parsed.performanceSettings) {
        setPerformanceSettings(clonePerformanceSettings(parsed.performanceSettings));
      }
      if (parsed.theme === 'default' || parsed.theme === 'cartoon') {
        setAppTheme(parsed.theme);
      }
      if (typeof parsed.vstRackJson === 'string') {
        try {
          localStorage.setItem(VST_RACK_STORAGE_KEY, parsed.vstRackJson);
        } catch {
          // Ignore storage quota errors
        }
        if (isNativeJuce()) {
          await nativeRestorePluginRack(parsed.vstRackJson);
          const list = await nativeGetLoadedPlugins();
          setVstPlugins(
            list.map((p) => ({
              id: p.id,
              name: p.name,
              fileName: p.path.split(/[\\/]/).pop() || p.name,
              manufacturer: p.manufacturer,
              format: p.format,
              path: p.path,
              hasEditor: p.hasEditor,
              target: 'fxbus',
              bypassed: p.bypassed,
              mix: p.mix,
            }))
          );
        }
      }

      const displayLabel = importedSetlistName || 'selecionado';
      if (missingItems.length > 0) {
        const msg = `Conjunto "${displayLabel}" carregado, mas ${missingItems.length} ${
          missingItems.length === 1 ? 'timbre não foi encontrado' : 'timbres não foram encontrados'
        } nas pastas relacionadas (esses canais ficaram vazios):`;
        setBackupFeedback({ kind: 'warn', message: msg, missingItems });
        showLoadError(
          `Conjunto "${displayLabel}" carregado com ${missingItems.length} timbre(s) não encontrado(s) nas pastas.`
        );
      } else {
        setBackupFeedback({
          kind: 'ok',
          message: `Conjunto "${displayLabel}" carregado com todos os presets e timbres.`,
        });
      }
    } catch {
      const errMsg = 'Arquivo de backup inválido. Selecione um JSON exportado pelo Stage On.';
      setBackupFeedback({ kind: 'error', message: errMsg });
      showLoadError(errMsg);
    }
  };

  const handleImportBackup = async (file: File) => {
    const text = await file.text();
    await applyImportedBackupJson(text, file.name);
  };

  const handleOpenNativeImport = async () => {
    const res = await nativeOpenPresetFile();
    if (res.cancelled) return;
    if (!res.ok || typeof res.content !== 'string') {
      const errMsg = res.error || 'Não foi possível abrir o arquivo de presets.';
      setBackupFeedback({ kind: 'error', message: errMsg });
      showLoadError(errMsg);
      return;
    }
    await applyImportedBackupJson(res.content, res.fileName);
  };
  const [isVst3Open, setIsVst3Open] = useState<boolean>(false);
  const [timbreFolders, setTimbreFolders] = useState<TimbreFolder[]>(loadInitialTimbreFolders);
  const [pads, setPads] = useState<ContinuousPadState>(() =>
    clonePads(getInitialPresetSlots()[0]?.pads || INITIAL_PADS)
  );
  const [drumPads, setDrumPads] = useState<DrumPadState>(() =>
    cloneDrumPads(getInitialPresetSlots()[0]?.drumPads)
  );
  const [lastDrumHit, setLastDrumHit] = useState<{ index: number; ts: number } | null>(null);
  const [showSidebar, setShowSidebar] = useState<boolean>(false);
  const [selectedFxChannelId, setSelectedFxChannelId] = useState<string>(
    () => getInitialPresetSlots()[0]?.selectedFxChannelId || 'ch1'
  );
  const [showFxDrawer, setShowFxDrawer] = useState<boolean>(false);
  const [showKeyboard, setShowKeyboard] = useState<boolean>(false);
  const [showPads, setShowPads] = useState<boolean>(false);
  const [midiLearnActive, setMidiLearnActive] = useState<boolean>(false);
  const [armedTarget, setArmedTarget] = useState<ArmedMidiTarget | null>(null);
  const [midiMappings, setMidiMappings] = useState<Record<string, MidiMapping>>(loadInitialMidiMappings);
  const [lastMappedControlId, setLastMappedControlId] = useState<string | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isTimbreManagerOpen, setIsTimbreManagerOpen] = useState<boolean>(false);
  const [pickerChannelId, setPickerChannelId] = useState<string | null>(null);
  const [listeningSplit, setListeningSplit] = useState<{ channelId: string; bound: 'lo' | 'hi' } | null>(null);
  const [midiDevices, setMidiDevices] = useState<ConnectedMidiDevice[]>([]);
  const [selectedMidiDeviceId, setSelectedMidiDeviceId] = useState<string>('all');
  const [midiAccessStatus, setMidiAccessStatus] = useState<'ready' | 'unsupported' | 'denied'>('ready');
  const [activeChordName, setActiveChordName] = useState<string>('');
  const vkNotesRef = useRef<number[]>([]);
  const hwMidiNotesRef = useRef<Set<number>>(new Set());
  const syncActiveChord = React.useCallback(() => {
    const vkLen = vkNotesRef.current.length;
    const hwSize = hwMidiNotesRef.current.size;
    if (vkLen === 0 && hwSize === 0) {
      setActiveChordName((prev) => (prev === '' ? prev : ''));
      return;
    }
    const combined: number[] =
      vkLen > 0 && hwSize > 0
        ? [...vkNotesRef.current, ...hwMidiNotesRef.current]
        : vkLen > 0
          ? vkNotesRef.current
          : Array.from(hwMidiNotesRef.current);
    const next = detectChordName(combined);
    setActiveChordName((prev) => (prev === next ? prev : next));
  }, []);
  const handleVirtualActiveNotesChange = React.useCallback(
    (notes: number[]) => {
      vkNotesRef.current = notes;
      syncActiveChord();
    },
    [syncActiveChord]
  );
  const virtualKeyboardRef = useRef<VirtualKeyboardHandle>(null);
  const hwPitchBendRef = useRef<number>(0.5);
  const hwModulationRef = useRef<number>(0);
  useEffect(() => {
    if (showKeyboard) {
      virtualKeyboardRef.current?.setExternalNotes(hwMidiNotesRef.current);
      virtualKeyboardRef.current?.setExternalPitchBend(hwPitchBendRef.current);
      virtualKeyboardRef.current?.setExternalModulation(hwModulationRef.current);
    } else if (vkNotesRef.current.length > 0) {
      vkNotesRef.current = [];
      syncActiveChord();
    }
  }, [showKeyboard, syncActiveChord]);

  const folderInputRef = useRef<HTMLInputElement>(null);
  const singleFileInputRef = useRef<HTMLInputElement>(null);
  const stageMainRef = useRef<HTMLElement>(null);
  const pendingCategoryRef = useRef<TimbreCategoryId>('pianos');
  const storeFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mappedFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const channelsRef = useRef<ChannelState[]>(channels);
  const timbreFoldersRef = useRef<TimbreFolder[]>(timbreFolders);
  const masterMutedRef = useRef<boolean>(masterMuted);
  const selectedMidiDeviceIdRef = useRef<string>(selectedMidiDeviceId);
  const refreshMidiRef = useRef<(() => void) | null>(null);
  const stepChannelTimbreRef = useRef<((channelId: string, dir: -1 | 1) => void) | null>(null);
  const listeningSplitRef = useRef<{ channelId: string; bound: 'lo' | 'hi' } | null>(listeningSplit);
  const midiLearnActiveRef = useRef<boolean>(midiLearnActive);
  const armedTargetRef = useRef<ArmedMidiTarget | null>(armedTarget);
  const midiMappingsRef = useRef<Record<string, MidiMapping>>(midiMappings);
  const lastCcValuesRef = useRef<Map<string, number>>(new Map());
  const applyMappedControlRef = useRef<((controlId: string, norm: number, isEdge: boolean) => void) | null>(null);
  const handleSelectPresetSlotRef = useRef<((slot: number) => void) | null>(null);

  useEffect(() => {
    channelsRef.current = channels;
  }, [channels]);

  useEffect(() => {
    timbreFoldersRef.current = timbreFolders;
    try {
      const serializable = timbreFolders
        .map((folder) => ({
          ...folder,
          files: folder.files
            .filter((f) => Boolean(f.nativeId || f.nativePath))
            .map(({ file: _file, ...rest }) => rest),
        }))
        .filter((folder) => folder.files.length > 0);
      localStorage.setItem(TIMBRE_FOLDERS_STORAGE_KEY, JSON.stringify(serializable));
    } catch {
      // Ignore storage quota errors
    }
  }, [timbreFolders]);

  useEffect(() => {
    selectedMidiDeviceIdRef.current = selectedMidiDeviceId;
  }, [selectedMidiDeviceId]);

  useEffect(() => {
    masterMutedRef.current = masterMuted;
    if (masterMuted) {
      setPickerChannelId(null);
      setListeningSplit(null);
      setShowFxDrawer(false);
    }
  }, [masterMuted]);

  useEffect(() => {
    listeningSplitRef.current = listeningSplit;
  }, [listeningSplit]);

  useEffect(() => {
    midiLearnActiveRef.current = midiLearnActive;
    if (!midiLearnActive) {
      setArmedTarget(null);
    } else {
      setListeningSplit(null);
    }
  }, [midiLearnActive]);

  useEffect(() => {
    armedTargetRef.current = armedTarget;
  }, [armedTarget]);

  useEffect(() => {
    midiMappingsRef.current = midiMappings;
    try {
      localStorage.setItem(MIDI_MAPPINGS_STORAGE_KEY, JSON.stringify(midiMappings));
    } catch {
      // Ignore storage quota errors
    }
  }, [midiMappings]);

  // Keep Continuous Pad audio engine always synced with pads state (including MIDI & preset changes)
  useEffect(() => {
    const freqs = pads.activeNotes.map((n) => PAD_NOTE_FREQUENCIES[n] || 130.81);
    const padVol = typeof pads.volume === 'number' ? pads.volume : 0.72;
    audioEngine.setContinuousPad(
      pads.enabled && pads.activeNotes.length > 0,
      pads.activeNotes,
      freqs,
      pads.level,
      pads.cutoff,
      pads.plusFifth,
      pads.plusOctave,
      padVol,
      pads.octave ?? 0
    );
  }, [pads]);

  useEffect(() => {
    audioEngine.setDrumVolume(drumPads.volume);
  }, [drumPads.volume]);

  const [audioSettings, setAudioSettings] = useState<AudioSettingsState>({
    isStandalone: false,
    hasControlPanel: false,
    deviceType: '',
    deviceTypes: [],
    outputDeviceName: '',
    outputDevices: [],
    inputDeviceName: '',
    sampleRate: 48000,
    sampleRates: [44100, 48000, 88200, 96000],
    bufferSize: 128,
    bufferSizes: [64, 128, 256, 512, 1024],
  });
  const audioUpdateInFlightRef = useRef<boolean>(false);

  const applyNativeAudioSnapshot = (state: Awaited<ReturnType<typeof nativeGetAudioState>>) => {
    if (!state) return;
    setAudioSettings((prev) => ({
      isStandalone: Boolean(state.isStandalone),
      hasControlPanel: Boolean(state.hasControlPanel),
      deviceType: state.deviceType || prev.deviceType,
      deviceTypes: Array.isArray(state.deviceTypes) ? state.deviceTypes : prev.deviceTypes,
      outputDeviceName: state.outputDeviceName ?? (state.outputDevices?.[0] ?? prev.outputDeviceName),
      outputDevices: Array.isArray(state.outputDevices) ? state.outputDevices : prev.outputDevices,
      inputDeviceName: state.inputDeviceName || '',
      sampleRate:
        typeof state.sampleRate === 'number' && state.sampleRate > 0
          ? Math.round(state.sampleRate)
          : prev.sampleRate,
      sampleRates:
        Array.isArray(state.sampleRates) && state.sampleRates.length > 0
          ? state.sampleRates
          : prev.sampleRates,
      bufferSize:
        typeof state.bufferSize === 'number' && state.bufferSize > 0
          ? state.bufferSize
          : prev.bufferSize,
      bufferSizes:
        Array.isArray(state.bufferSizes) && state.bufferSizes.length > 0
          ? state.bufferSizes
          : prev.bufferSizes,
    }));

    if (Array.isArray(state.midiInputs)) {
      const nativeMidi: ConnectedMidiDevice[] = state.midiInputs.map((m) => ({
        id: m.id,
        name: m.name || 'Dispositivo MIDI',
        manufacturer: 'MIDI do Sistema (USB / DIN)',
        state: 'connected',
      }));
      setMidiDevices((prev) => {
        // Prefer native list inside desktop JUCE (supports macOS WKWebView + Windows WebView2 + 5-pin DIN adapters)
        const same =
          prev.length === nativeMidi.length &&
          prev.every((d, i) => d.id === nativeMidi[i].id && d.name === nativeMidi[i].name);
        return same ? prev : nativeMidi;
      });
      if (nativeMidi.length > 0) {
        setMidiAccessStatus('ready');
      }
    }
  };

  const refreshAudioDevicesRef = useRef<() => void>(() => {});
  refreshAudioDevicesRef.current = async () => {
    if (isNativeJuce()) {
      const state = await nativeGetAudioState();
      applyNativeAudioSnapshot(state);
      return;
    }

    // Browser preview: auto-detect real connected audio output devices (USB, Bluetooth, built-in)
    if (navigator.mediaDevices && typeof navigator.mediaDevices.enumerateDevices === 'function') {
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        const outputs = list
          .filter((d) => d.kind === 'audiooutput')
          .map((d) => d.label?.trim() || '')
          .filter((label) => label.length > 0);
        const uniqueOutputs = Array.from(new Set(outputs));
        setAudioSettings((prev) => ({
          ...prev,
          isStandalone: false,
          deviceType: prev.deviceType || 'Sistema',
          deviceTypes: ['Sistema'],
          outputDevices: uniqueOutputs,
          outputDeviceName: uniqueOutputs.includes(prev.outputDeviceName)
            ? prev.outputDeviceName
            : uniqueOutputs[0] || '',
        }));
      } catch {
        // Browser denied device enumeration
      }
    }
  };

  // Auto-detect connected audio & MIDI hardware on startup and on hot-plug
  useEffect(() => {
    refreshAudioDevicesRef.current();
    const md = navigator.mediaDevices;
    const onDeviceChange = () => refreshAudioDevicesRef.current();
    if (md && typeof md.addEventListener === 'function') {
      md.addEventListener('devicechange', onDeviceChange);
    }
    return () => {
      if (md && typeof md.removeEventListener === 'function') {
        md.removeEventListener('devicechange', onDeviceChange);
      }
    };
  }, []);

  // Re-scan hardware automatically when Settings opens and poll gently for USB/Bluetooth hot-plug
  useEffect(() => {
    if (!isSettingsOpen) return;
    refreshAudioDevicesRef.current();
    refreshMidiRef.current?.();
    const timer = setInterval(() => {
      if (!audioUpdateInFlightRef.current) {
        refreshAudioDevicesRef.current();
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [isSettingsOpen]);

  const handleUpdateAudioSettings = async (updated: AudioSettingsState) => {
    setAudioSettings(updated);
    if (isNativeJuce() && updated.isStandalone) {
      audioUpdateInFlightRef.current = true;
      try {
        const next = await nativeSetAudioSettings({
          deviceType: updated.deviceType,
          outputDeviceName: updated.outputDeviceName,
          sampleRate: updated.sampleRate,
          bufferSize: updated.bufferSize,
          midiDeviceId: selectedMidiDeviceIdRef.current,
        });
        if (next) {
          applyNativeAudioSnapshot(next);
          if (next.ok === false && next.error) {
            showLoadError(next.error);
          }
        }
      } finally {
        audioUpdateInFlightRef.current = false;
      }
    }
  };

  const handleSelectMidiDevice = (deviceId: string) => {
    setSelectedMidiDeviceId(deviceId);
    if (isNativeJuce()) {
      void nativeSetAudioSettings({ midiDeviceId: deviceId });
    }
  };

  const [loadErrorToast, setLoadErrorToast] = useState<string | null>(null);
  const loadErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showLoadError = (msg: string) => {
    setLoadErrorToast(msg);
    if (loadErrorTimerRef.current) clearTimeout(loadErrorTimerRef.current);
    loadErrorTimerRef.current = setTimeout(() => setLoadErrorToast(null), 6500);
  };

  useEffect(() => {
    return audioEngine.onLoadEvent((ev) => {
      if (ev.status === 'failed' && ev.error) {
        showLoadError(ev.error);
        return;
      }
      if (ev.status === 'loaded' && ev.target === 'channel' && typeof ev.targetIndex === 'number') {
        const chId = `ch${ev.targetIndex + 1}`;
        const fmtTag = (ev.format || '').toUpperCase();
        const extra = ev.has24Bit ? `${fmtTag} 24-bit` : fmtTag;
        const zoneLabel = ev.zoneCount && ev.zoneCount > 1 ? ` · ${ev.zoneCount}z` : '';
        const presetLabel = ev.presetName
          ? `${ev.presetName}${extra ? ` (${extra}${zoneLabel})` : ''}`
          : `${extra}${zoneLabel}`;

        setChannels((prev) =>
          prev.map((c) =>
            c.id === chId
              ? {
                  ...c,
                  presetName: presetLabel || c.presetName,
                }
              : c
          )
        );
      }
    });
  }, []);

  const handleUpdateChannel = (updated: ChannelState) => {
    if (masterMutedRef.current) return;
    setChannels((prev) =>
      prev.map((c) => {
        if (c.id !== updated.id) return c;
        // If channel is disabled, allow only toggling power or turning it OFF; ignore other mutations while OFF
        if (!c.power && !updated.power) return c;
        return updated;
      })
    );
    if (!updated.power) {
      if (pickerChannelId === updated.id) setPickerChannelId(null);
      if (selectedFxChannelId === updated.id && showFxDrawer) setShowFxDrawer(false);
      if (listeningSplit?.channelId === updated.id) setListeningSplit(null);
    }
  };

  // Trigger OS folder picker for the chosen category (appends to existing folders!)
  const handleRequestAddFolder = async (categoryId: TimbreCategoryId) => {
    pendingCategoryRef.current = categoryId;

    if (isNativeJuce()) {
      const res = await nativePickTimbreFolder();
      if (res.cancelled || !res.entries || res.entries.length === 0) return;
      const folderId = `folder-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const entries: TimbreFileEntry[] = res.entries.map((item, idx) => ({
        id: item.id || `${folderId}-file-${idx}`,
        nativeId: item.nativeId || item.id,
        nativePath: item.nativePath,
        name: item.name,
        fileName: item.fileName,
        relativePath: item.relativePath || item.fileName,
        extension: item.extension || 'bin',
        folderId,
        categoryId,
      }));
      const newFolder: TimbreFolder = {
        id: folderId,
        name: res.folderName || `Pasta ${new Date().toLocaleTimeString()}`,
        categoryId,
        files: entries,
        addedAt: Date.now(),
      };
      setTimbreFolders((prev) => [...prev, newFolder]);
      return;
    }

    const dirPicker =
      window.top === window.self
        ? (window as unknown as {
            showDirectoryPicker?: () => Promise<{
              name: string;
              values: () => AsyncIterable<{
                kind: 'file' | 'directory';
                name: string;
                getFile?: () => Promise<File>;
                values?: () => AsyncIterable<unknown>;
              }>;
            }>;
          }).showDirectoryPicker
        : undefined;

    if (typeof dirPicker === 'function') {
      try {
        const dirHandle = await dirPicker();
        const collected: { file: File; rel: string }[] = [];
        const walkDir = async (
          handle: {
            values: () => AsyncIterable<{
              kind: 'file' | 'directory';
              name: string;
              getFile?: () => Promise<File>;
              values?: () => AsyncIterable<unknown>;
            }>;
          },
          prefix: string
        ) => {
          for await (const entry of handle.values()) {
            if (collected.length >= 500) break;
            if (entry.name.startsWith('.')) continue;
            const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
            if (entry.kind === 'file' && entry.getFile) {
              const file = await entry.getFile();
              collected.push({ file, rel });
            } else if (entry.kind === 'directory' && entry.values) {
              await walkDir(
                entry as {
                  values: () => AsyncIterable<{
                    kind: 'file' | 'directory';
                    name: string;
                    getFile?: () => Promise<File>;
                    values?: () => AsyncIterable<unknown>;
                  }>;
                },
                rel
              );
            }
          }
        };
        await walkDir(dirHandle, dirHandle.name);
        if (collected.length === 0) return;

        const matched = collected.filter((c) => {
          const ext = c.file.name.split('.').pop()?.toLowerCase() || '';
          return SUPPORTED_TIMBRE_EXTENSIONS.has(ext);
        });
        const usable = matched.length > 0 ? matched : collected;
        const folderId = `folder-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const entries: TimbreFileEntry[] = usable
          .sort((a, b) => a.file.name.localeCompare(b.file.name))
          .map((c, idx) => {
            const ext = c.file.name.split('.').pop()?.toLowerCase() || '';
            const baseName = ext ? c.file.name.slice(0, -(ext.length + 1)) : c.file.name;
            return {
              id: `${folderId}-file-${idx}`,
              name: baseName,
              fileName: c.file.name,
              relativePath: c.rel,
              extension: ext || 'bin',
              folderId,
              categoryId,
              file: c.file,
            };
          });
        setTimbreFolders((prev) => [
          ...prev,
          {
            id: folderId,
            name: dirHandle.name || `Pasta ${new Date().toLocaleTimeString()}`,
            categoryId,
            files: entries,
            addedAt: Date.now(),
          },
        ]);
        return;
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError') return;
        // Fallback to input below if blocked
      }
    }

    if (folderInputRef.current) {
      folderInputRef.current.value = '';
      folderInputRef.current.click();
    }
  };

  const handleFolderSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const categoryId = pendingCategoryRef.current;
    const filesArray = Array.from(fileList);

    // Filter timbre/sample files first; if folder has no recognized extension, include all files
    const matched = filesArray.filter((f) => {
      const ext = f.name.split('.').pop()?.toLowerCase() || '';
      return SUPPORTED_TIMBRE_EXTENSIONS.has(ext);
    });
    const usable = matched.length > 0 ? matched : filesArray;

    const firstPath = (usable[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    const folderName = firstPath.includes('/')
      ? firstPath.split('/')[0]
      : `Pasta ${new Date().toLocaleTimeString()}`;

    const folderId = `folder-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const entries: TimbreFileEntry[] = usable
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((f, idx) => {
        const ext = f.name.split('.').pop()?.toLowerCase() || '';
        const baseName = ext ? f.name.slice(0, -(ext.length + 1)) : f.name;
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        return {
          id: `${folderId}-file-${idx}`,
          name: baseName,
          fileName: f.name,
          relativePath: rel,
          extension: ext || 'bin',
          folderId,
          categoryId,
          file: f,
        };
      });

    const newFolder: TimbreFolder = {
      id: folderId,
      name: folderName,
      categoryId,
      files: entries,
      addedAt: Date.now(),
    };

    // Append — NEVER replace previous folders in the same category!
    setTimbreFolders((prev) => [...prev, newFolder]);
  };

  // Trigger OS single-file picker for the chosen category ("Adicionar timbre")
  const handleRequestAddFiles = async (categoryId: TimbreCategoryId) => {
    pendingCategoryRef.current = categoryId;

    if (isNativeJuce()) {
      const res = await nativePickTimbreFiles();
      if (res.cancelled || !res.entries || res.entries.length === 0) return;
      const folderId = `single-files-${categoryId}`;
      const stamp = Date.now();
      const newEntries: TimbreFileEntry[] = res.entries.map((item, idx) => ({
        id: item.id || `${folderId}-${stamp}-${idx}`,
        nativeId: item.nativeId || item.id,
        nativePath: item.nativePath,
        name: item.name,
        fileName: item.fileName,
        relativePath: item.relativePath || item.fileName,
        extension: item.extension || 'bin',
        folderId,
        categoryId,
      }));
      setTimbreFolders((prev) => {
        const existing = prev.find((f) => f.id === folderId);
        if (existing) {
          const existingIds = new Set(existing.files.map((x) => x.id));
          const merged = [...existing.files, ...newEntries.filter((x) => !existingIds.has(x.id))];
          return prev.map((f) => (f.id === folderId ? { ...f, files: merged } : f));
        }
        return [
          ...prev,
          {
            id: folderId,
            name: 'Timbres Avulsos',
            categoryId,
            files: newEntries,
            addedAt: stamp,
          },
        ];
      });
      return;
    }

    if (singleFileInputRef.current) {
      singleFileInputRef.current.value = '';
      singleFileInputRef.current.click();
    }
  };

  const handleTimbreFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const categoryId = pendingCategoryRef.current;
    const filesArray = Array.from(fileList);
    const folderId = `single-files-${categoryId}`;
    const stamp = Date.now();

    const newEntries: TimbreFileEntry[] = filesArray
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((f, idx) => {
        const ext = f.name.split('.').pop()?.toLowerCase() || '';
        const baseName = ext ? f.name.slice(0, -(ext.length + 1)) : f.name;
        return {
          id: `${folderId}-${stamp}-${idx}`,
          name: baseName,
          fileName: f.name,
          relativePath: f.name,
          extension: ext || 'bin',
          folderId,
          categoryId,
          file: f,
        };
      });

    setTimbreFolders((prev) => {
      const existing = prev.find((f) => f.id === folderId);
      if (existing) {
        return prev.map((f) =>
          f.id === folderId ? { ...f, files: [...f.files, ...newEntries] } : f
        );
      }
      return [
        ...prev,
        {
          id: folderId,
          name: 'Timbres Avulsos',
          categoryId,
          files: newEntries,
          addedAt: stamp,
        },
      ];
    });
  };

  // Remove ONLY one selected folder (never reset all folders)
  const handleRemoveFolder = (folderId: string) => {
    setTimbreFolders((prev) => prev.filter((f) => f.id !== folderId));
  };

  const getChannelAvailableTimbres = (
    channel: ChannelState,
    foldersList: TimbreFolder[]
  ): TimbreFileEntry[] => {
    if (channel.engineParams.folderId) {
      const exactFolder = foldersList.find((f) => f.id === channel.engineParams.folderId);
      if (exactFolder && exactFolder.files.length > 0) {
        return exactFolder.files;
      }
    }
    if (channel.categoryId) {
      const catFiles = foldersList
        .filter((f) => f.categoryId === channel.categoryId)
        .flatMap((f) => f.files);
      if (catFiles.length > 0) {
        return catFiles;
      }
    }
    if (foldersList.length > 0) {
      return foldersList.flatMap((f) => f.files);
    }
    return [];
  };

  // Load a user timbre onto a channel smoothly without cutting held/sustained notes
  const handleSelectTimbreForChannel = async (channelId: string, entry: TimbreFileEntry) => {
    const target = channelsRef.current.find((c) => c.id === channelId) || channels.find((c) => c.id === channelId);
    if (!target || !target.power) return;

    const categoryMeta = TIMBRE_CATEGORIES.find((c) => c.id === entry.categoryId);

    // Keep sustained / held voices from the previous timbre ringing cleanly (SST)
    audioEngine.beginPresetTransition();

    setChannels((prev) =>
      prev.map((c) =>
        c.id === channelId && c.power
          ? {
              ...c,
              name: entry.name,
              presetName: categoryMeta?.shortLabel || entry.extension.toUpperCase(),
              categoryId: entry.categoryId,
              engineType: 'sample',
              engineParams: {
                ...c.engineParams,
                sampleFile: entry.fileName,
                folderId: entry.folderId,
                timbreId: entry.id,
                nativePath: entry.nativePath,
                imagePath: categoryMeta?.wallpaper,
              },
            }
          : c
      )
    );

    if (entry.nativeId || entry.nativePath) {
      const res = await audioEngine.loadChannelNativeById(
        channelId,
        entry.nativeId || entry.id,
        -1,
        -1,
        entry.nativePath || ''
      );
      if (!res.ok) {
        showLoadError(res.error || `Falha ao carregar ${entry.fileName}.`);
      }
      return;
    }

    const ok = await audioEngine.loadChannelFile(channelId, entry.file);
    if (!ok) {
      const err = audioEngine.getLastLoadError();
      if (err) showLoadError(err);
    }
  };

  // Prevent browser/WebView from navigating away when a file is dragged onto the app window
  useEffect(() => {
    const hasFiles = (e: DragEvent) =>
      Boolean(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));
    const onWindowDragOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const onWindowDrop = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    window.addEventListener('dragover', onWindowDragOver);
    window.addEventListener('drop', onWindowDrop);
    return () => {
      window.removeEventListener('dragover', onWindowDragOver);
      window.removeEventListener('drop', onWindowDrop);
    };
  }, []);

  const handleDropTimbreFilesOnChannel = async (channelId: string, files: File[]) => {
    const target =
      channelsRef.current.find((c) => c.id === channelId) ||
      channels.find((c) => c.id === channelId);
    if (!target || !target.power || masterMutedRef.current) return;

    const validFiles = files.filter((f) => {
      const ext = f.name.split('.').pop()?.toLowerCase() || '';
      return SUPPORTED_TIMBRE_EXTENSIONS.has(ext);
    });

    if (validFiles.length === 0) {
      showLoadError(
        'Formato não suportado. Arraste arquivos .sf2, .sf3, .sfz, .wav, .aif, .aiff, .ogg, .flac, .mp3 ou .m4a.'
      );
      return;
    }

    const categoryId: TimbreCategoryId = target.categoryId || 'pianos';
    const folderId = `single-files-${categoryId}`;
    const stamp = Date.now();

    const newEntries: TimbreFileEntry[] = validFiles.map((f, idx) => {
      const ext = f.name.split('.').pop()?.toLowerCase() || '';
      const baseName = ext ? f.name.slice(0, -(ext.length + 1)) : f.name;
      return {
        id: `${folderId}-${stamp}-${idx}`,
        name: baseName,
        fileName: f.name,
        relativePath: f.name,
        extension: ext || 'bin',
        folderId,
        categoryId,
        file: f,
      };
    });

    setTimbreFolders((prev) => {
      const existing = prev.find((f) => f.id === folderId);
      if (existing) {
        return prev.map((f) =>
          f.id === folderId ? { ...f, files: [...newEntries, ...f.files] } : f
        );
      }
      return [
        ...prev,
        {
          id: folderId,
          name: 'Timbres Avulsos',
          categoryId,
          files: newEntries,
          addedAt: stamp,
        },
      ];
    });

    await handleSelectTimbreForChannel(channelId, newEntries[0]);
  };

  const handleStepChannelTimbre = (channelId: string, direction: -1 | 1) => {
    const ch = channelsRef.current.find((c) => c.id === channelId);
    if (!ch || !ch.power || masterMutedRef.current) return;

    const list = getChannelAvailableTimbres(ch, timbreFoldersRef.current);
    if (list.length === 0) return;

    const curIdx = list.findIndex(
      (entry) =>
        (ch.engineParams.timbreId && entry.id === ch.engineParams.timbreId) ||
        (ch.engineParams.sampleFile && entry.fileName === ch.engineParams.sampleFile)
    );

    const nextIdx =
      curIdx === -1
        ? direction > 0
          ? 0
          : list.length - 1
        : (curIdx + direction + list.length) % list.length;

    const nextEntry = list[nextIdx];
    if (nextEntry) {
      void handleSelectTimbreForChannel(channelId, nextEntry);
    }
  };
  stepChannelTimbreRef.current = handleStepChannelTimbre;

  const handlePickNativeTimbreForChannel = async (channelId: string, categoryId: TimbreCategoryId) => {
    const chIdx = Math.max(0, Math.min(6, (Number(channelId.replace('ch', '')) || 1) - 1));
    audioEngine.beginPresetTransition();
    const res = await nativePickTimbreFile(chIdx);
    if (res.cancelled) return;
    if (!res.ok) {
      showLoadError(res.error || 'Nao foi possivel carregar o timbre selecionado.');
      return;
    }

    const fileName = res.fileName || res.presetName || 'Timbre nativo';
    const ext = (res.format || fileName.split('.').pop() || 'wav').toLowerCase();
    const displayName = res.presetName || fileName.replace(/\.[^/.]+$/, '');
    const categoryMeta = TIMBRE_CATEGORIES.find((c) => c.id === categoryId);
    const libId = res.id || `native-${Date.now()}`;

    const entry: TimbreFileEntry = {
      id: libId,
      nativeId: libId,
      nativePath: res.nativePath,
      name: displayName,
      fileName,
      relativePath: fileName,
      extension: ext,
      folderId: `native-folder-${categoryId}`,
      categoryId,
    };

    setTimbreFolders((prev) => {
      const folderId = `native-folder-${categoryId}`;
      const existing = prev.find((f) => f.id === folderId);
      if (existing) {
        const deduped = existing.files.filter((f) => f.nativeId !== libId);
        return prev.map((f) =>
          f.id === folderId ? { ...f, files: [entry, ...deduped] } : f
        );
      }
      return [
        ...prev,
        {
          id: folderId,
          name: 'Arquivos Nativos',
          categoryId,
          files: [entry],
          addedAt: Date.now(),
        },
      ];
    });

    setChannels((prev) =>
      prev.map((c) =>
        c.id === channelId && c.power
          ? {
              ...c,
              name: displayName,
              presetName: categoryMeta?.shortLabel || ext.toUpperCase(),
              categoryId,
              engineType: 'sample',
              engineParams: {
                ...c.engineParams,
                sampleFile: fileName,
                folderId: `native-folder-${categoryId}`,
                timbreId: libId,
                nativePath: res.nativePath,
                imagePath: categoryMeta?.wallpaper,
              },
            }
          : c
      )
    );
  };

  const handleClearChannel = (channelId: string) => {
    audioEngine.clearChannelBuffer(channelId);
    const channelIdx = Number(channelId.replace('ch', '')) || 1;
    const defaultLetter = STAGE_ON_LETTERS[channelIdx - 1] || `Canal ${channelIdx}`;
    setChannels((prev) =>
      prev.map((c) =>
        c.id === channelId
          ? {
              ...c,
              name: defaultLetter,
              presetName: 'Vazio',
              categoryId: undefined,
              engineParams: {
                ...c.engineParams,
                sampleFile: undefined,
                folderId: undefined,
                timbreId: undefined,
                nativePath: undefined,
                imagePath: undefined,
              },
            }
          : c
      )
    );
  };

  const handleAddChannel = () => {
    if (channels.length >= 7) return;
    setChannels((prev) => [...prev, createEmptyChannel(prev.length + 1)]);
  };

  const handlePanic = () => {
    audioEngine.panic();
    hwMidiNotesRef.current.clear();
    hwPitchBendRef.current = 0.5;
    hwModulationRef.current = 0;
    virtualKeyboardRef.current?.clearExternalNotes();
    virtualKeyboardRef.current?.setExternalPitchBend(0.5);
    virtualKeyboardRef.current?.setExternalModulation(0);
    syncActiveChord();
    setPads((prev) => ({ ...prev, enabled: false }));
  };

  const handleStoreIntoSlot = async (slotNumber: number) => {
    const finalName = presetName.trim() || `Preset ${slotNumber}`;
    setPresetName(finalName);

    let vstRackJson: string | undefined;
    if (isNativeJuce()) {
      try {
        vstRackJson = await nativeSerializePluginRack();
      } catch {
        vstRackJson = undefined;
      }
    }

    const updatedSlots = presetSlots.map((slotItem) =>
      slotItem.slot === slotNumber
        ? {
            ...slotItem,
            name: finalName,
            stored: true,
            channels: cloneChannels(channels),
            pads: clonePads(pads),
            drumPads: cloneDrumPads(drumPads),
            masterVolume,
            masterMuted,
            performanceSettings: clonePerformanceSettings(performanceSettings),
            vstPlugins: cloneVstPlugins(vstPlugins),
            vstRackJson,
            selectedFxChannelId,
          }
        : slotItem
    );

    setPresetSlots(updatedSlots);
    setActivePresetSlot(slotNumber);
    setIsStoring(false);

    writePresetSlotVstRack(slotNumber, vstRackJson);
    try {
      localStorage.setItem(
        PRESET_STORAGE_KEY,
        JSON.stringify(serializePresetSlotsForStorage(updatedSlots))
      );
    } catch {
      // Ignore storage quota errors
    }

    if (storeFeedbackTimerRef.current) {
      clearTimeout(storeFeedbackTimerRef.current);
    }
    setFlashingPresetSlot(null);
    requestAnimationFrame(() => {
      setFlashingPresetSlot(slotNumber);
    });
    storeFeedbackTimerRef.current = setTimeout(() => {
      setFlashingPresetSlot(null);
    }, 950);
  };

  const handleToggleStoreArm = () => {
    setIsStoring((prev) => !prev);
  };

  const handleSelectPresetSlot = async (slotNumber: number) => {
    if (isStoring) {
      await handleStoreIntoSlot(slotNumber);
      return;
    }

    const target = presetSlots.find((s) => s.slot === slotNumber);
    if (!target) return;

    // Detach active channel buses into spillover BEFORE updating state so ringing notes & FX tails don't cut
    audioEngine.beginPresetTransition();

    const restoredChannels = cloneChannels(target.channels);
    const restoredPads = clonePads(target.pads);
    const nextMasterVol = typeof target.masterVolume === 'number' ? target.masterVolume : 0.80;
    const nextMasterMuted = Boolean(target.masterMuted);

    setActivePresetSlot(slotNumber);
    setPresetName(target.name);
    setChannels(restoredChannels);
    setPads(restoredPads);
    if (target.drumPads) {
      setDrumPads(cloneDrumPads(target.drumPads));
    }
    setMasterVolume(nextMasterVol);
    setMasterMuted(nextMasterMuted);
    audioEngine.setMasterVolume(nextMasterVol);
    audioEngine.setMasterMuted(nextMasterMuted);

    if (target.performanceSettings) {
      setPerformanceSettings(clonePerformanceSettings(target.performanceSettings));
    }

    const nextFxChannelId = target.selectedFxChannelId || selectedFxChannelId;
    if (target.selectedFxChannelId) {
      setSelectedFxChannelId(target.selectedFxChannelId);
    }
    const activeFxChannel = restoredChannels.find((c) => c.id === nextFxChannelId);
    if (activeFxChannel && !activeFxChannel.power && showFxDrawer) {
      setShowFxDrawer(false);
    }
    if (pickerChannelId) {
      const pickerCh = restoredChannels.find((c) => c.id === pickerChannelId);
      if (!pickerCh || !pickerCh.power) {
        setPickerChannelId(null);
      }
    }

    // Restore VST3/AU rack state if stored with the preset (skip reload if identical)
    if (isNativeJuce() && typeof target.vstRackJson === 'string') {
      try {
        const currentRackJson = await nativeSerializePluginRack();
        if (currentRackJson !== target.vstRackJson) {
          await nativeRestorePluginRack(target.vstRackJson);
        }
        const list = await nativeGetLoadedPlugins();
        const savedMetaList = target.vstPlugins || [];
        setVstPlugins(
          list.map((p) => {
            const savedMeta = savedMetaList.find((sp) => sp.id === p.id || sp.path === p.path);
            return {
              id: p.id,
              name: p.name,
              fileName: p.path.split(/[\\/]/).pop() || p.name,
              manufacturer: p.manufacturer,
              format: p.format,
              path: p.path,
              hasEditor: p.hasEditor,
              target: savedMeta?.target || 'fxbus',
              bypassed: p.bypassed,
              mix: p.mix,
            };
          })
        );
      } catch {
        // Ignore rack restore failures
      }
    } else if (Array.isArray(target.vstPlugins)) {
      setVstPlugins(cloneVstPlugins(target.vstPlugins));
    }

    // Sync loaded audio buffers with restored preset channels (warns cleanly if any timbre is missing)
    const missingForPreset = await syncChannelAudioBuffers(
      restoredChannels,
      timbreFoldersRef.current,
      `Preset ${slotNumber} (${target.name})`
    );
    if (missingForPreset.length > 0) {
      showLoadError(
        `Timbre(s) não encontrado(s) nas pastas: ${missingForPreset.join(' · ')}`
      );
    }
  };

  handleSelectPresetSlotRef.current = (slotNumber: number) => {
    void handleSelectPresetSlot(slotNumber);
  };

  // Reload Preset 1 native channel timbres from disk when launching inside JUCE desktop host
  const initialPresetTimbresHydratedRef = useRef(false);
  useEffect(() => {
    if (initialPresetTimbresHydratedRef.current) return;
    initialPresetTimbresHydratedRef.current = true;
    if (!isNativeJuce()) return;

    const initialList = channelsRef.current;
    const allEntries = timbreFoldersRef.current.flatMap((f) => f.files);
    void Promise.all(
      initialList.map(async (ch) => {
        const timbreId = ch.engineParams.timbreId;
        const savedNativePath = ch.engineParams.nativePath;
        const sampleFile = ch.engineParams.sampleFile;
        if (!sampleFile && !timbreId && !savedNativePath) return;

        const match: TimbreFileEntry | undefined =
          (timbreId ? allEntries.find((e) => e.id === timbreId || e.nativeId === timbreId) : undefined) ||
          (savedNativePath ? allEntries.find((e) => e.nativePath === savedNativePath) : undefined) ||
          (sampleFile ? allEntries.find((e) => e.fileName === sampleFile) : undefined);

        const resolvedId = match?.nativeId || timbreId || savedNativePath || '';
        const resolvedPath = match?.nativePath || savedNativePath || '';
        if (resolvedId) {
          await audioEngine.loadChannelNativeById(ch.id, resolvedId, -1, -1, resolvedPath);
        }
      })
    );
  }, []);

  const clearMapping = (controlId: string) => {
    setMidiMappings((prev) => {
      if (!prev[controlId]) return prev;
      const next = { ...prev };
      delete next[controlId];
      return next;
    });
  };

  const applyMappedControl = (controlId: string, rawNorm: number, isEdge: boolean) => {
    const norm = Number(Math.max(0, Math.min(1, rawNorm)).toFixed(3));

    if (controlId === 'master:volume') {
      setMasterVolume(norm);
      return;
    }
    if (controlId === 'master:mute') {
      if (isEdge) setMasterMuted((m) => !m);
      return;
    }
    if (controlId === 'pads:toggle') {
      if (isEdge) setShowPads((v) => !v);
      return;
    }
    if (controlId === 'vk:pitchBend') {
      hwPitchBendRef.current = norm;
      virtualKeyboardRef.current?.setExternalPitchBend(norm);
      channelsRef.current.forEach((ch) => {
        if (!ch.power) return;
        audioEngine.setPitchBend(ch.id, norm);
      });
      return;
    }
    if (controlId === 'vk:modulation') {
      hwModulationRef.current = norm;
      virtualKeyboardRef.current?.setExternalModulation(norm);
      channelsRef.current.forEach((ch) => {
        if (!ch.power) return;
        audioEngine.setMidiCC(ch.id, 1, norm);
      });
      return;
    }
    if (controlId === 'drum:volume') {
      setDrumPads((prev) => ({ ...prev, volume: norm }));
      return;
    }

    if (controlId.startsWith('drum:pad:')) {
      if (isEdge && !masterMutedRef.current) {
        const padIdx = Number(controlId.slice('drum:pad:'.length));
        if (Number.isInteger(padIdx) && padIdx >= 0 && padIdx < 16) {
          const velocity = Math.max(1, Math.min(127, Math.round(rawNorm * 127) || 120));
          audioEngine.triggerDrumPad(padIdx, velocity);
          setLastDrumHit({ index: padIdx, ts: Date.now() });
        }
      }
      return;
    }

    if (controlId.startsWith('preset:')) {
      if (isEdge) {
        const slotNum = Number(controlId.slice('preset:'.length));
        if (slotNum >= 1 && slotNum <= 8) {
          handleSelectPresetSlotRef.current?.(slotNum);
        }
      }
      return;
    }

    if (controlId.startsWith('pad:')) {
      if (controlId === 'pad:volume') {
        setPads((prev) => ({ ...prev, volume: norm }));
      } else if (controlId === 'pad:level') {
        setPads((prev) => ({ ...prev, level: norm }));
      } else if (controlId === 'pad:cutoff') {
        const hz = Math.round(200 * Math.pow(8000 / 200, norm));
        setPads((prev) => ({ ...prev, cutoff: hz }));
      } else if (controlId === 'pad:enabled') {
        if (isEdge) {
          setPads((prev) => {
            const enabling = !prev.enabled;
            return {
              ...prev,
              enabled: enabling,
              level: enabling && prev.level <= 0 ? 0.72 : prev.level,
            };
          });
        }
      } else if (controlId === 'pad:plusFifth') {
        if (isEdge) setPads((prev) => ({ ...prev, plusFifth: !prev.plusFifth }));
      } else if (controlId === 'pad:plusOctave') {
        if (isEdge) setPads((prev) => ({ ...prev, plusOctave: !prev.plusOctave }));
      } else if (controlId === 'pad:octaveDown') {
        if (isEdge) {
          setPads((prev) => ({ ...prev, octave: Math.max(-3, (prev.octave ?? 0) - 1) }));
        }
      } else if (controlId === 'pad:octaveUp') {
        if (isEdge) {
          setPads((prev) => ({ ...prev, octave: Math.min(3, (prev.octave ?? 0) + 1) }));
        }
      } else if (controlId.startsWith('pad:note:')) {
        if (isEdge) {
          const note = controlId.slice('pad:note:'.length);
          setPads((prev) => ({
            ...prev,
            activeNotes: prev.activeNotes.includes(note) ? [] : [note],
          }));
        }
      }
      return;
    }

    if (controlId.startsWith('ch:')) {
      const parts = controlId.split(':');
      const chId = parts[1];
      const prop = parts[2];

      if (masterMutedRef.current) return;

      if (prop === 'timbrePrev' || prop === 'timbreNext') {
        if (isEdge) {
          stepChannelTimbreRef.current?.(chId, prop === 'timbrePrev' ? -1 : 1);
        }
        return;
      }

      setChannels((prev) =>
        prev.map((ch) => {
          if (ch.id !== chId) return ch;

          if (prop === 'power') {
            if (!isEdge) return ch;
            return { ...ch, power: !ch.power };
          }

          if (!ch.power) return ch;

          if (prop === 'mute') {
            return isEdge ? { ...ch, mute: !ch.mute } : ch;
          }
          if (prop === 'solo') {
            return isEdge ? { ...ch, solo: !ch.solo } : ch;
          }
          if (prop === 'plusOctave') {
            if (!isEdge) return ch;
            const shift =
              typeof ch.plusOctaveShift === 'number' && ch.plusOctaveShift !== 0
                ? ch.plusOctaveShift
                : 1;
            return { ...ch, plusOctave: !ch.plusOctave, plusOctaveShift: shift };
          }
          if (prop === 'vst3Enabled') {
            return isEdge ? { ...ch, vst3Enabled: !(ch.vst3Enabled ?? false) } : ch;
          }
          if (prop === 'volume') {
            return { ...ch, volume: norm };
          }
          if (prop === 'knobTarget') {
            if (!isEdge) return ch;
            const targets: Array<'reverb' | 'delay' | 'comp' | 'cutoff' | 'magic1' | 'magic2'> = [
              'reverb',
              'delay',
              'comp',
              'cutoff',
              'magic1',
              'magic2',
            ];
            const curr = ch.knobTarget || 'reverb';
            const next = targets[(targets.indexOf(curr) + 1) % targets.length];
            return { ...ch, knobTarget: next };
          }
          if (prop === 'knob') {
            const target = ch.knobTarget || 'reverb';
            if (target === 'reverb') {
              return {
                ...ch,
                fxChain: { ...ch.fxChain, reverb: { ...ch.fxChain.reverb, enabled: norm > 0, dryWet: norm } },
              };
            }
            if (target === 'delay') {
              return {
                ...ch,
                fxChain: { ...ch.fxChain, delay: { ...ch.fxChain.delay, enabled: norm > 0, dryWet: norm } },
              };
            }
            if (target === 'comp') {
              return {
                ...ch,
                fxChain: { ...ch.fxChain, comp: { ...ch.fxChain.comp, enabled: norm > 0, amount: norm } },
              };
            }
            if (target === 'magic1') {
              return {
                ...ch,
                fxChain: { ...ch.fxChain, magic1: { enabled: true, amount: norm } },
              };
            }
            if (target === 'magic2') {
              return {
                ...ch,
                fxChain: { ...ch.fxChain, magic2: { enabled: true, amount: norm } },
              };
            }
            const cutoffHz = Math.round(200 * Math.pow(12000 / 200, norm));
            return {
              ...ch,
              engineParams: { ...ch.engineParams, cutoff: cutoffHz },
            };
          }

          if (prop === 'fx') {
            const fxSub = parts[3];
            const fxParam = parts[4];
            const fx = ch.fxChain;

            if (fxSub === 'enabled') {
              return isEdge ? { ...ch, fxChain: { ...fx, enabled: !fx.enabled } } : ch;
            }
            if (fxSub === 'mod1') {
              if (fxParam === 'enabled' && isEdge) {
                return { ...ch, fxChain: { ...fx, mod1: { ...fx.mod1, enabled: !fx.mod1.enabled } } };
              }
              if (fxParam === 'type' && isEdge) {
                const nextType = MOD1_TYPES[(MOD1_TYPES.indexOf(fx.mod1.type) + 1) % MOD1_TYPES.length];
                return { ...ch, fxChain: { ...fx, mod1: { ...fx.mod1, type: nextType } } };
              }
              if (fxParam === 'rate') {
                return { ...ch, fxChain: { ...fx, mod1: { ...fx.mod1, rate: norm } } };
              }
              if (fxParam === 'amount') {
                return {
                  ...ch,
                  fxChain: {
                    ...fx,
                    mod1: { ...fx.mod1, enabled: norm > 0 ? true : fx.mod1.enabled, amount: norm },
                  },
                };
              }
            }
            if (fxSub === 'ampEq') {
              if (fxParam === 'enabled' && isEdge) {
                return { ...ch, fxChain: { ...fx, ampEq: { ...fx.ampEq, enabled: !fx.ampEq.enabled } } };
              }
              if (fxParam === 'model' && isEdge) {
                const nextModel = AMP_MODELS[(AMP_MODELS.indexOf(fx.ampEq.model) + 1) % AMP_MODELS.length];
                return { ...ch, fxChain: { ...fx, ampEq: { ...fx.ampEq, model: nextModel } } };
              }
              if (fxParam === 'drive') {
                return { ...ch, fxChain: { ...fx, ampEq: { ...fx.ampEq, drive: norm } } };
              }
              if (fxParam === 'midFreq') {
                return { ...ch, fxChain: { ...fx, ampEq: { ...fx.ampEq, midFreq: norm } } };
              }
            }
            if (fxSub === 'delay') {
              if (fxParam === 'enabled' && isEdge) {
                return { ...ch, fxChain: { ...fx, delay: { ...fx.delay, enabled: !fx.delay.enabled } } };
              }
              if (fxParam === 'delayMs') {
                return {
                  ...ch,
                  fxChain: { ...fx, delay: { ...fx.delay, delayMs: Math.round(20 + norm * (1900 - 20)) } },
                };
              }
              if (fxParam === 'feedback') {
                return {
                  ...ch,
                  fxChain: { ...fx, delay: { ...fx.delay, feedback: Number((norm * 0.88).toFixed(2)) } },
                };
              }
              if (fxParam === 'pingPong' && isEdge) {
                return { ...ch, fxChain: { ...fx, delay: { ...fx.delay, pingPong: !fx.delay.pingPong } } };
              }
            }
            if (fxSub === 'mod2') {
              if (fxParam === 'enabled' && isEdge) {
                return { ...ch, fxChain: { ...fx, mod2: { ...fx.mod2, enabled: !fx.mod2.enabled } } };
              }
              if (fxParam === 'type' && isEdge) {
                const nextType = MOD2_TYPES[(MOD2_TYPES.indexOf(fx.mod2.type) + 1) % MOD2_TYPES.length];
                return { ...ch, fxChain: { ...fx, mod2: { ...fx.mod2, type: nextType } } };
              }
              if (fxParam === 'rate') {
                return { ...ch, fxChain: { ...fx, mod2: { ...fx.mod2, rate: norm } } };
              }
              if (fxParam === 'amount') {
                return {
                  ...ch,
                  fxChain: {
                    ...fx,
                    mod2: { ...fx.mod2, enabled: norm > 0 ? true : fx.mod2.enabled, amount: norm },
                  },
                };
              }
            }
            if (fxSub === 'comp') {
              if (fxParam === 'enabled' && isEdge) {
                return { ...ch, fxChain: { ...fx, comp: { ...fx.comp, enabled: !fx.comp.enabled } } };
              }
              if (fxParam === 'amount') {
                return {
                  ...ch,
                  fxChain: {
                    ...fx,
                    comp: { ...fx.comp, enabled: norm > 0 ? true : fx.comp.enabled, amount: norm },
                  },
                };
              }
              if (fxParam === 'fast' && isEdge) {
                return { ...ch, fxChain: { ...fx, comp: { ...fx.comp, fast: !fx.comp.fast } } };
              }
            }
            if (fxSub === 'reverb') {
              if (fxParam === 'enabled' && isEdge) {
                return { ...ch, fxChain: { ...fx, reverb: { ...fx.reverb, enabled: !fx.reverb.enabled } } };
              }
              if (fxParam === 'type' && isEdge) {
                const nextType = REVERB_TYPES[(REVERB_TYPES.indexOf(fx.reverb.type) + 1) % REVERB_TYPES.length];
                return { ...ch, fxChain: { ...fx, reverb: { ...fx.reverb, type: nextType } } };
              }
              if (fxParam === 'dryWet') {
                return {
                  ...ch,
                  fxChain: {
                    ...fx,
                    reverb: { ...fx.reverb, enabled: norm > 0 ? true : fx.reverb.enabled, dryWet: norm },
                  },
                };
              }
              if (fxParam === 'bright' && isEdge) {
                return { ...ch, fxChain: { ...fx, reverb: { ...fx.reverb, bright: !fx.reverb.bright } } };
              }
            }
            if (fxSub === 'magic1') {
              if (fxParam === 'enabled' && isEdge) {
                return {
                  ...ch,
                  fxChain: {
                    ...fx,
                    magic1: { enabled: !(fx.magic1?.enabled ?? true), amount: fx.magic1?.amount ?? 0 },
                  },
                };
              }
              if (fxParam === 'amount') {
                return {
                  ...ch,
                  fxChain: {
                    ...fx,
                    magic1: { enabled: norm > 0 ? true : (fx.magic1?.enabled ?? true), amount: norm },
                  },
                };
              }
            }
            if (fxSub === 'magic2') {
              if (fxParam === 'enabled' && isEdge) {
                return {
                  ...ch,
                  fxChain: {
                    ...fx,
                    magic2: { enabled: !(fx.magic2?.enabled ?? true), amount: fx.magic2?.amount ?? 0 },
                  },
                };
              }
              if (fxParam === 'amount') {
                return {
                  ...ch,
                  fxChain: {
                    ...fx,
                    magic2: { enabled: norm > 0 ? true : (fx.magic2?.enabled ?? true), amount: norm },
                  },
                };
              }
            }
          }

          return ch;
        })
      );
    }
  };

  applyMappedControlRef.current = applyMappedControl;

  const handleToggleSplitListen = (channelId: string, bound: 'lo' | 'hi') => {
    if (masterMutedRef.current) return;
    const ch = channelsRef.current.find((c) => c.id === channelId);
    if (!ch || !ch.power) return;
    setListeningSplit((prev) =>
      prev && prev.channelId === channelId && prev.bound === bound ? null : { channelId, bound }
    );
  };

  const handleCaptureSplitNote = (midiNote: number) => {
    const targetSplit = listeningSplitRef.current;
    if (!targetSplit) return;

    const noteName = midiToNoteName(midiNote);
    setChannels((prev) =>
      prev.map((ch) => {
        if (ch.id !== targetSplit.channelId || !ch.power) return ch;
        if (targetSplit.bound === 'lo') {
          const currentHi = noteNameToMidi(ch.splitHi);
          return {
            ...ch,
            splitLo: noteName,
            splitHi: midiNote > currentHi ? noteName : ch.splitHi,
          };
        } else {
          const currentLo = noteNameToMidi(ch.splitLo);
          return {
            ...ch,
            splitHi: noteName,
            splitLo: midiNote < currentLo ? noteName : ch.splitLo,
          };
        }
      })
    );
    setListeningSplit(null);
  };

  // Real Web MIDI Controller listener for device discovery, split key capture ("de - até"), and live playback
  useEffect(() => {
    const navWithMidi = navigator as Navigator & {
      requestMIDIAccess?: (options?: { sysex?: boolean }) => Promise<MIDIAccess>;
    };
    if (!navWithMidi.requestMIDIAccess) {
      setMidiAccessStatus('unsupported');
      return;
    }

    let midiAccess: MIDIAccess | null = null;
    const activeMidiNotes = new Map<
      number,
      Array<{ voiceId: string | null; channelId: string; playedMidi: number }>
    >();

    const onMidiMessage = (event: MIDIMessageEvent) => {
      const inputId = (event.currentTarget as MIDIInput | null)?.id;
      if (
        selectedMidiDeviceIdRef.current !== 'all' &&
        inputId &&
        inputId !== selectedMidiDeviceIdRef.current
      ) {
        return;
      }

      const data = event.data;
      if (!data || data.length < 2) return;

      const status = data[0];
      const command = status & 0xf0;
      const midiCh = (status & 0x0f) + 1;
      const d1 = data[1];
      const d2 = data.length > 2 ? data[2] : 0;

      const bindLearnMapping = (
        sourceType: MidiMapping['sourceType'],
        number: number,
        norm: number,
        isEdge: boolean
      ) => {
        const target = armedTargetRef.current;
        if (!target) return false;
        const newMapping: MidiMapping = {
          controlId: target.controlId,
          label: target.label,
          kind: target.kind,
          sourceType,
          midiChannel: midiCh,
          number,
          deviceId: inputId,
        };
        setMidiMappings((prev) => {
          const existing = prev[target.controlId];
          const nextMapping: MidiMapping =
            existing?.ccMode && sourceType === 'cc'
              ? { ...newMapping, ccMode: existing.ccMode }
              : newMapping;
          return { ...prev, [target.controlId]: nextMapping };
        });
        setArmedTarget(null);
        setLastMappedControlId(target.controlId);
        if (mappedFlashTimerRef.current) clearTimeout(mappedFlashTimerRef.current);
        mappedFlashTimerRef.current = setTimeout(() => setLastMappedControlId(null), 1100);
        applyMappedControlRef.current?.(target.controlId, norm, isEdge);
        return true;
      };

      // Control Change (CC 0..127)
      if (command === 0xb0) {
        const cc = d1;
        const norm = d2 / 127;
        const ccKey = `${inputId || 'any'}:${midiCh}:${cc}`;
        const prevVal = lastCcValuesRef.current.get(ccKey) ?? 0;
        lastCcValuesRef.current.set(ccKey, d2);
        const isRisingEdge = d2 >= 64 && prevVal < 64;
        const isFallingEdge = d2 < 64 && prevVal >= 64;
        const isAnyEdge = isRisingEdge || isFallingEdge;
        const isHigh = d2 >= 64;

        if (midiLearnActiveRef.current && armedTargetRef.current) {
          bindLearnMapping('cc', cc, norm, isRisingEdge || isHigh);
          return;
        }

        const matched = Object.values(midiMappingsRef.current).filter(
          (m) => m.sourceType === 'cc' && m.midiChannel === midiCh && m.number === cc
        );
        matched.forEach((m) => {
          const mode: MidiCcButtonMode = m.ccMode ?? 'rising';
          const isEdge =
            mode === 'toggle'
              ? isAnyEdge
              : mode === 'pulse'
                ? isHigh
                : isRisingEdge;
          applyMappedControlRef.current?.(m.controlId, norm, isEdge);
        });

        // Always forward unmapped core live performance CCs to the native C++ engine (Sustain, Modulation, Expression)
        if (matched.length === 0 && (cc === 64 || cc === 1 || cc === 11)) {
          if (cc === 1) {
            hwModulationRef.current = norm;
            virtualKeyboardRef.current?.setExternalModulation(norm);
          }
          channelsRef.current.forEach((ch) => {
            if (!ch.power) return;
            if (ch.midiChannel !== 'omni' && ch.midiChannel !== midiCh) return;
            audioEngine.setMidiCC(ch.id, cc, norm);
          });
        }
        return;
      }

      // Pitch Bend (14-bit continuous)
      if (command === 0xe0) {
        const norm = ((d2 << 7) | d1) / 16383;
        if (midiLearnActiveRef.current && armedTargetRef.current) {
          if (Math.abs(norm - 0.5) > 0.03) {
            bindLearnMapping('pitchbend', 0, norm, false);
          }
          return;
        }
        const matched = Object.values(midiMappingsRef.current).filter(
          (m) => m.sourceType === 'pitchbend' && m.midiChannel === midiCh
        );
        if (matched.length > 0) {
          matched.forEach((m) => applyMappedControlRef.current?.(m.controlId, norm, false));
        } else {
          hwPitchBendRef.current = norm;
          virtualKeyboardRef.current?.setExternalPitchBend(norm);
          channelsRef.current.forEach((ch) => {
            if (!ch.power) return;
            if (ch.midiChannel !== 'omni' && ch.midiChannel !== midiCh) return;
            audioEngine.setPitchBend(ch.id, norm);
          });
        }
        return;
      }

      // Program Change (Preset / Trigger)
      if (command === 0xc0) {
        const program = d1;
        if (midiLearnActiveRef.current && armedTargetRef.current) {
          bindLearnMapping('program', program, 1, true);
          return;
        }
        const matched = Object.values(midiMappingsRef.current).filter(
          (m) => m.sourceType === 'program' && m.midiChannel === midiCh && m.number === program
        );
        matched.forEach((m) => applyMappedControlRef.current?.(m.controlId, 1, true));
        return;
      }

      const note = d1;
      const velocity = d2;
      const isNoteOn = command === 0x90 && velocity > 0;
      const isNoteOff = command === 0x80 || (command === 0x90 && velocity === 0);

      if (isNoteOn) {
        if (listeningSplitRef.current) {
          handleCaptureSplitNote(note);
          return;
        }

        // Allow mapping drum pads / MIDI buttons sending Note On to toggles & triggers
        if (
          midiLearnActiveRef.current &&
          armedTargetRef.current &&
          armedTargetRef.current.kind !== 'continuous'
        ) {
          bindLearnMapping('note', note, velocity / 127, true);
          return;
        }

        const mappedNoteTargets = Object.values(midiMappingsRef.current).filter(
          (m) => m.sourceType === 'note' && m.midiChannel === midiCh && m.number === note
        );
        if (mappedNoteTargets.length > 0) {
          mappedNoteTargets.forEach((m) =>
            applyMappedControlRef.current?.(m.controlId, velocity / 127, true)
          );
          return;
        }

        if (masterMutedRef.current) return;

        const currentChannels = channelsRef.current;
        const soloActive = currentChannels.some((c) => c.solo && c.power);
        const started: Array<{ voiceId: string | null; channelId: string; playedMidi: number }> = [];

        currentChannels.forEach((ch) => {
          const audible = ch.power && !ch.mute && (!soloActive || ch.solo);
          if (!audible) return;
          if (ch.midiChannel !== 'omni' && ch.midiChannel !== midiCh) return;
          if (!isMidiInChannelSplit(note, ch.splitLo, ch.splitHi)) return;

          const freq = 440 * Math.pow(2, (note - 69) / 12);
          const voiceId = audioEngine.noteOn(
            ch.id,
            note,
            freq,
            velocity,
            ch.engineType,
            ch.engineParams as Record<string, unknown>,
            { volume: ch.volume, pan: ch.pan, audible: true }
          );
          started.push({ voiceId, channelId: ch.id, playedMidi: note });
        });

        if (started.length > 0) {
          activeMidiNotes.set(note, started);
          hwMidiNotesRef.current.add(note);
          virtualKeyboardRef.current?.setExternalNote(note, true);
          syncActiveChord();
        }
      } else if (isNoteOff) {
        const started = activeMidiNotes.get(note);
        if (started) {
          started.forEach(({ voiceId, channelId, playedMidi }) => {
            audioEngine.noteOffVoice(voiceId, channelId, playedMidi);
          });
          activeMidiNotes.delete(note);
        }
        virtualKeyboardRef.current?.setExternalNote(note, false);
        if (hwMidiNotesRef.current.delete(note)) {
          syncActiveChord();
        }
      }
    };

    const syncDevicesAndBind = (access: MIDIAccess) => {
      const devices: ConnectedMidiDevice[] = [];
      access.inputs.forEach((input) => {
        input.onmidimessage = onMidiMessage;
        devices.push({
          id: input.id,
          name: input.name || 'Controlador MIDI',
          manufacturer: input.manufacturer || '',
          state: input.state === 'connected' ? 'connected' : 'disconnected',
        });
      });
      setMidiDevices(devices);
      setMidiAccessStatus('ready');
    };

    const scanMidi = () => {
      navWithMidi
        .requestMIDIAccess?.()
        .then((access) => {
          midiAccess = access;
          syncDevicesAndBind(access);
          access.onstatechange = () => syncDevicesAndBind(access);
        })
        .catch(() => {
          setMidiAccessStatus('denied');
        });
    };

    refreshMidiRef.current = scanMidi;
    scanMidi();

    return () => {
      refreshMidiRef.current = null;
      if (midiAccess) {
        midiAccess.inputs.forEach((input) => {
          input.onmidimessage = null;
        });
        midiAccess.onstatechange = null;
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (storeFeedbackTimerRef.current) {
        clearTimeout(storeFeedbackTimerRef.current);
      }
      if (mappedFlashTimerRef.current) {
        clearTimeout(mappedFlashTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (armedTarget) setArmedTarget(null);
        else if (midiLearnActive) setMidiLearnActive(false);
        else if (isStoring) setIsStoring(false);
        else if (listeningSplit) setListeningSplit(null);
        else if (isVst3Open) setIsVst3Open(false);
        else if (pickerChannelId) setPickerChannelId(null);
        else if (isTimbreManagerOpen) setIsTimbreManagerOpen(false);
        else if (showFxDrawer) setShowFxDrawer(false);
        else if (showPads) setShowPads(false);
        else handlePanic();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [armedTarget, midiLearnActive, isStoring, listeningSplit, isVst3Open, pickerChannelId, isTimbreManagerOpen, showFxDrawer, showPads]);

  const selectedChannel = channels.find((c) => c.id === selectedFxChannelId) || channels[0];
  const pickerChannel = channels.find((c) => c.id === pickerChannelId) || null;
  const anySolo = channels.some((c) => c.solo && c.power);
  const mappedCount = Object.keys(midiMappings).length;

  return (
    <MidiLearnProvider
      value={{
        midiLearnActive,
        armedTarget,
        mappings: midiMappings,
        lastMappedControlId,
        armTarget: (target) => setArmedTarget(target),
        clearMapping,
      }}
    >
    <div className="flex flex-col h-screen w-screen overflow-hidden fluid-stage-bg text-slate-100">
      <SharedKnobSvgDefs />
      {/* Hidden OS Folder Picker (supports selecting folders via webkitdirectory) */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        onChange={handleFolderSelected}
        className="hidden"
        {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
      />

      {/* Hidden OS Single Timbre File Picker ("Adicionar timbre") */}
      <input
        ref={singleFileInputRef}
        type="file"
        multiple
        accept=".sf2,.sf3,.sfz,.npno,.nsmp,.nsmp3,.nsmp4,.wav,.aif,.aiff,.ogg,.flac,.mp3,.m4a"
        onChange={handleTimbreFilesSelected}
        className="hidden"
      />

      {/* Top Bar */}
      <Header
        presetName={presetName}
        onChangePresetName={setPresetName}
        activePresetSlot={activePresetSlot}
        presetSlots={presetSlots}
        onSelectPresetSlot={(slot) => void handleSelectPresetSlot(slot)}
        onToggleStoreArm={handleToggleStoreArm}
        isStoring={isStoring}
        flashingPresetSlot={flashingPresetSlot}
        showSidebar={showSidebar}
        onToggleSidebar={() => setShowSidebar((v) => !v)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onPanic={handlePanic}
        midiLearnActive={midiLearnActive}
        setMidiLearnActive={setMidiLearnActive}
        showKeyboard={showKeyboard}
        onToggleKeyboard={() => setShowKeyboard((v) => !v)}
        showPads={showPads}
        onTogglePads={() => setShowPads((v) => !v)}
        showFxDrawer={showFxDrawer}
        onToggleFxDrawer={() => {
          if (masterMuted) return;
          setShowFxDrawer((v) => !v);
        }}
        onAddChannel={handleAddChannel}
        canAddChannel={channels.length < 7}
        theme={appTheme}
        onChangeTheme={setAppTheme}
        masterBoost={masterBoost}
        onToggleMasterBoost={() => setMasterBoost((b) => !b)}
      />

      {/* Flowchart Signal Lines from Piano Keys Icon to every Channel Card & MASTER */}
      <FlowchartLines
        channels={channels}
        showSidebar={showSidebar}
        containerRef={stageMainRef}
        masterActive={!masterMuted}
      />

      {/* Main Stage Area: Toggleable Sidebar + 7 Channels (S-T-A-G-E-O-N) + Fixed 8th MASTER Card */}
      <div className="flex-1 min-h-0 flex gap-3.5 px-4 pb-4 pt-5 overflow-hidden">
        {showSidebar && (
          <Sidebar
            folders={timbreFolders}
            onAddFolder={handleRequestAddFolder}
            onManageTimbres={() => setIsTimbreManagerOpen(true)}
          />
        )}

        <main
          ref={stageMainRef}
          className="flex-1 min-w-0 flex gap-2.5 lg:gap-3 overflow-x-auto overflow-y-hidden fluid-scroll items-stretch"
        >
          {channels.map((channel) => {
            const isAudible = !masterMuted && channel.power && !channel.mute && (!anySolo || channel.solo);
            const availableTimbres = getChannelAvailableTimbres(channel, timbreFolders);
            return (
              <ChannelStrip
                key={channel.id}
                channel={channel}
                isAudible={isAudible}
                masterMuted={masterMuted}
                availableTimbres={availableTimbres}
                onSelectTimbre={(id, entry) => void handleSelectTimbreForChannel(id, entry)}
                onDropTimbreFiles={(id, files) => void handleDropTimbreFilesOnChannel(id, files)}
                onStepTimbre={handleStepChannelTimbre}
                onUpdate={handleUpdateChannel}
                onOpenTimbrePicker={(id) => {
                  if (masterMuted || !channel.power) return;
                  setPickerChannelId(id);
                }}
                onSelectFx={(id) => {
                  if (masterMuted || !channel.power) return;
                  if (selectedFxChannelId === id && showFxDrawer) {
                    setShowFxDrawer(false);
                  } else {
                    setSelectedFxChannelId(id);
                    setShowFxDrawer(true);
                  }
                }}
                isFxSelected={showFxDrawer && selectedFxChannelId === channel.id}
                listeningSplitBound={
                  listeningSplit?.channelId === channel.id ? listeningSplit.bound : null
                }
                onToggleSplitListen={handleToggleSplitListen}
              />
            );
          })}

          {/* Fixed 8th Card: MASTER */}
          <MasterStrip
            masterVolume={masterVolume}
            masterMuted={masterMuted}
            masterBoost={masterBoost}
            onChangeMasterVolume={setMasterVolume}
            onToggleMasterMute={() => setMasterMuted((m) => !m)}
            onOpenVst3={() => setIsVst3Open(true)}
            vstPlugins={vstPlugins}
            activeChordName={activeChordName}
          />
        </main>
      </div>

      {/* Collapsible Virtual Keyboard */}
      {showKeyboard && (
        <div className="shrink-0 relative z-30">
          <VirtualKeyboard
            ref={virtualKeyboardRef}
            channels={channels}
            anySolo={anySolo}
            masterMuted={masterMuted}
            isLearningSplit={Boolean(listeningSplit)}
            onCaptureSplitNote={handleCaptureSplitNote}
            onActiveNotesChange={handleVirtualActiveNotesChange}
          />
        </div>
      )}

      {/* Floating MIDI Learn Action Bar (only visible while MIDI Mapping mode is active) */}
      {midiLearnActive && (
        <div data-theme-surface="midi-banner" className="fixed top-[74px] left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 px-3.5 py-1.5 rounded-xl bg-[#070f1e]/[0.98] border border-amber-400/55 shadow-[0_8px_28px_rgba(0,0,0,0.65),0_0_16px_rgba(245,158,11,0.22)] text-xs select-none">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              armedTarget ? 'bg-amber-400 animate-ping' : 'bg-amber-400'
            }`}
          />
          <span className="font-medium text-amber-100 whitespace-nowrap">
            {armedTarget
              ? `Movimente o controle no controlador MIDI para: ${armedTarget.label}`
              : 'Mapeamento MIDI ativo — clique em qualquer controle para mapear'}
          </span>

          {armedTarget && midiMappings[armedTarget.controlId] && (() => {
            const mapping = midiMappings[armedTarget.controlId];
            const showCcMode =
              mapping.sourceType === 'cc' && mapping.kind !== 'continuous';
            const activeMode: MidiCcButtonMode = mapping.ccMode ?? 'rising';
            const modeOptions: Array<{ id: MidiCcButtonMode; label: string; title: string }> = [
              { id: 'rising', label: 'Momentary', title: 'Dispara só ao subir (0 → 127)' },
              { id: 'toggle', label: 'Toggle', title: 'Dispara em cada clique (127 e 0)' },
              { id: 'pulse', label: 'Pulso', title: 'Dispara em todo valor ≥ 64 (mesmo repetido)' },
            ];
            return (
              <>
                {showCcMode && (
                  <div className="flex items-center rounded-md bg-black/40 border border-white/[0.12] p-0.5 gap-0.5">
                    {modeOptions.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setMidiMappings((prev) => {
                            const curr = prev[armedTarget.controlId];
                            if (!curr) return prev;
                            return {
                              ...prev,
                              [armedTarget.controlId]: { ...curr, ccMode: opt.id },
                            };
                          });
                        }}
                        title={opt.title}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                          activeMode === opt.id
                            ? 'bg-amber-400/90 text-slate-950'
                            : 'text-slate-300 hover:text-white hover:bg-white/[0.08]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    clearMapping(armedTarget.controlId);
                    setArmedTarget(null);
                  }}
                  className="px-2 py-0.5 rounded-md bg-red-500/20 hover:bg-red-500/35 border border-red-400/45 text-red-200 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  Remover ({formatMidiMappingBadge(mapping)})
                </button>
              </>
            );
          })()}

          {mappedCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setMidiMappings({});
                setArmedTarget(null);
              }}
              className="px-2 py-0.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] text-slate-300 hover:text-white text-[11px] cursor-pointer whitespace-nowrap"
            >
              Limpar ({mappedCount})
            </button>
          )}

          <button
            type="button"
            onClick={() => setMidiLearnActive(false)}
            className="px-2.5 py-0.5 rounded-md bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-[11px] cursor-pointer whitespace-nowrap"
          >
            Concluir
          </button>
        </div>
      )}

      {/* Centered Continuos Drum Pads (2 em 1) Modal Card */}
      {showPads && (
        <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-40">
          <ContinuousPadStrip
            pads={pads}
            drumPads={drumPads}
            masterMuted={masterMuted}
            lastDrumHit={lastDrumHit}
            onUpdate={setPads}
            onUpdateDrumPads={setDrumPads}
            onClose={() => setShowPads(false)}
          />
        </div>
      )}

      {/* Floating Layer FX & Engine Editor Drawer */}
      <EffectsDrawer
        channel={selectedChannel}
        channels={channels}
        masterMuted={masterMuted}
        onSelectChannel={(id) => setSelectedFxChannelId(id)}
        onUpdateChannel={handleUpdateChannel}
        isOpen={showFxDrawer}
        onClose={() => setShowFxDrawer(false)}
      />

      {/* Dedicated Gerenciar Timbres Modal (NO audio settings) */}
      <TimbreManagerModal
        isOpen={isTimbreManagerOpen}
        onClose={() => setIsTimbreManagerOpen(false)}
        folders={timbreFolders}
        onAddFolder={handleRequestAddFolder}
        onAddFiles={handleRequestAddFiles}
        onRemoveFolder={handleRemoveFolder}
      />

      {/* Channel '+' Timbre Picker Modal */}
      <TimbrePickerModal
        isOpen={Boolean(pickerChannel)}
        onClose={() => setPickerChannelId(null)}
        channelName={pickerChannel?.name || ''}
        initialCategory={pickerChannel?.categoryId}
        folders={timbreFolders}
        onSelectTimbre={(entry) => {
          if (pickerChannel) {
            handleSelectTimbreForChannel(pickerChannel.id, entry);
          }
        }}
        onAddFolder={handleRequestAddFolder}
        onAddFiles={handleRequestAddFiles}
        onPickNativeFile={
          isNativeJuce()
            ? (catId) => {
                if (pickerChannel) {
                  handlePickNativeTimbreForChannel(pickerChannel.id, catId);
                }
              }
            : undefined
        }
        onClearChannel={() => {
          if (pickerChannel) {
            handleClearChannel(pickerChannel.id);
          }
        }}
      />

      {/* Audio / MIDI / Stage Settings Modal (accessed exclusively by the gear icon) */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        audioSettings={audioSettings}
        onUpdateAudioSettings={(next) => void handleUpdateAudioSettings(next)}
        performanceSettings={performanceSettings}
        onUpdatePerformanceSettings={setPerformanceSettings}
        onPanic={handlePanic}
        onExportBackup={() => void handleExportBackup()}
        onImportBackup={(file) => void handleImportBackup(file)}
        onOpenNativeImport={() => void handleOpenNativeImport()}
        setlistName={setlistName}
        onChangeSetlistName={setSetlistName}
        backupFeedback={backupFeedback}
        channels={channels}
        onUpdateChannel={handleUpdateChannel}
        midiDevices={midiDevices}
        selectedMidiDeviceId={selectedMidiDeviceId}
        onSelectMidiDevice={handleSelectMidiDevice}
        midiAccessStatus={midiAccessStatus}
        onRefreshMidi={() => {
          refreshMidiRef.current?.();
          refreshAudioDevicesRef.current();
        }}
        onRefreshAudio={() => refreshAudioDevicesRef.current()}
        onOpenNativeAudioSettings={() => void nativeOpenAudioSettings()}
        onOpenAudioControlPanel={() => void nativeOpenAudioControlPanel()}
        isNativeApp={isNativeJuce()}
      />

      {/* VST3 / AU Host Rack Modal (opened from the MASTER card VST3 button) */}
      <Vst3Modal
        isOpen={isVst3Open}
        onClose={() => setIsVst3Open(false)}
        vstPlugins={vstPlugins}
        channels={channels}
        onUpdateChannel={handleUpdateChannel}
        onAddVstPlugin={(plugin) => setVstPlugins((prev) => [...prev, plugin])}
        onToggleBypass={(id) =>
          setVstPlugins((prev) =>
            prev.map((p) => {
              if (p.id !== id) return p;
              const nextBypass = !p.bypassed;
              nativeSetPluginParams(p.id, nextBypass, p.mix);
              return { ...p, bypassed: nextBypass };
            })
          )
        }
        onChangeMix={(id, mix) =>
          setVstPlugins((prev) =>
            prev.map((p) => {
              if (p.id !== id) return p;
              nativeSetPluginParams(p.id, p.bypassed, mix);
              return { ...p, mix };
            })
          )
        }
        onRemoveVstPlugin={(id) => {
          void nativeRemovePlugin(id);
          setVstPlugins((prev) => prev.filter((p) => p.id !== id));
        }}
      />
      {loadErrorToast && (
        <div
          role="alert"
          data-theme-surface="error-toast"
          className="fixed bottom-4 right-4 z-[80] max-w-md px-4 py-3 rounded-xl bg-[#1a0b12]/95 border border-red-400/50 text-red-100 text-xs shadow-2xl flex items-start gap-3"
        >
          <span className="leading-relaxed flex-1">{loadErrorToast}</span>
          <button
            onClick={() => setLoadErrorToast(null)}
            className="text-red-300 hover:text-white font-semibold shrink-0"
          >
            OK
          </button>
        </div>
      )}
    </div>
    </MidiLearnProvider>
  );
}
