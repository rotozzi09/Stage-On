import React from 'react';
import { ChannelState } from '../types';
import { X, ChevronUp, ChevronDown } from 'lucide-react';
import { FxFocusIcon } from './Icons';
import { FxKnob } from './FxKnob';
import { MidiMappable } from '../MidiLearnContext';
import { audioEngine, ChannelPresetState } from '../audioEngine';

interface EffectsDrawerProps {
  channel: ChannelState | undefined;
  channels: ChannelState[];
  masterMuted?: boolean;
  onSelectChannel: (channelId: string) => void;
  onUpdateChannel: (updated: ChannelState) => void;
  isOpen: boolean;
  onClose: () => void;
}

const CHANNEL_SELECTOR_STYLE: Record<
  string,
  { letter: string; primary: string; glow: string }
> = {
  ch1: { letter: 'S', primary: '#3b82f6', glow: 'rgba(59, 130, 246, 0.55)' },
  ch2: { letter: 'T', primary: '#f97316', glow: 'rgba(249, 115, 22, 0.55)' },
  ch3: { letter: 'A', primary: '#a855f7', glow: 'rgba(168, 85, 247, 0.55)' },
  ch4: { letter: 'G', primary: '#eab308', glow: 'rgba(234, 179, 8, 0.55)' },
  ch5: { letter: 'E', primary: '#06d6f0', glow: 'rgba(6, 214, 240, 0.55)' },
  ch6: { letter: 'O', primary: '#ec4899', glow: 'rgba(236, 72, 153, 0.55)' },
  ch7: { letter: 'N', primary: '#ef4444', glow: 'rgba(239, 68, 68, 0.55)' },
};

const DELAY_MIN_MS = 20;
const DELAY_MAX_MS = 1900;
const FEEDBACK_MAX = 0.88;

export const EffectsDrawer: React.FC<EffectsDrawerProps> = ({
  channel,
  channels,
  masterMuted = false,
  onSelectChannel,
  onUpdateChannel,
  isOpen,
  onClose,
}) => {
  const [presetState, setPresetState] = React.useState<ChannelPresetState | null>(() =>
    channel ? audioEngine.getChannelPresetState(channel.id) : null
  );

  React.useEffect(() => {
    if (!channel) {
      setPresetState(null);
      return;
    }
    const chId = channel.id;
    setPresetState(audioEngine.getChannelPresetState(chId));
    const unsub = audioEngine.onLoadEvent((ev) => {
      if (ev.target === 'channel' && ev.status === 'loaded') {
        setPresetState(audioEngine.getChannelPresetState(chId));
      }
    });
    return unsub;
  }, [channel?.id]);

  if (!isOpen || !channel || !channel.power || masterMuted) {
    return null;
  }

  const fx = channel.fxChain;

  const updateFx = (updatedFx: typeof fx) => {
    onUpdateChannel({ ...channel, fxChain: updatedFx });
  };

  const chPrefix = `ch:${channel.id}:fx`;
  const chLabel = channel.name;

  return (
    <div data-theme-surface="effects" className="fixed left-4 right-4 bottom-4 z-40 h-[314px] rounded-2xl bg-[#070f1e]/95 border border-white/[0.14] backdrop-blur-2xl shadow-[0_-12px_48px_rgba(0,0,0,0.75)] flex flex-col overflow-hidden select-none">
      {/* Drawer Header */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-5 py-2.5 bg-[#091428]/90 border-b border-white/[0.06] shrink-0">
        <div className="flex items-center gap-2 min-w-0 overflow-hidden">
          <span className="text-xs font-semibold text-white tracking-wide truncate">
            {channel.name}
          </span>
          <span className="text-[11px] text-slate-400 shrink-0">·</span>
          <span className="text-[11px] text-cyan-300 truncate">{channel.presetName}</span>
        </div>

        {/* Fixed Center Channel Switcher: S T A G E O N */}
        <div className="flex items-center justify-center gap-2 sm:gap-3 shrink-0 justify-self-center">
          {channels.map((ch, idx) => {
            const meta = CHANNEL_SELECTOR_STYLE[ch.id] || {
              letter: `${idx + 1}`,
              primary: '#22d3ee',
              glow: 'rgba(34, 211, 238, 0.55)',
            };
            const isSelected = ch.id === channel.id;
            const isEnabled = ch.power;
            return (
              <button
                key={ch.id}
                type="button"
                disabled={!isEnabled}
                onClick={() => {
                  if (!isEnabled) return;
                  onSelectChannel(ch.id);
                }}
                className={`w-[34px] h-[30px] sm:w-[36px] sm:h-[32px] rounded-[8px] text-[13px] font-bold tracking-wider border flex items-center justify-center transition-colors shrink-0 ${
                  !isEnabled
                    ? 'bg-white/[0.02] text-slate-600 border-white/[0.06] opacity-45 cursor-not-allowed'
                    : isSelected
                    ? 'text-slate-950 border-white/80 cursor-pointer'
                    : 'bg-white/[0.06] hover:bg-white/[0.14] text-slate-200 border-white/[0.14] hover:border-white/[0.3] cursor-pointer'
                }`}
                style={
                  isEnabled && isSelected
                    ? {
                        backgroundColor: meta.primary,
                        boxShadow: `0 0 14px ${meta.glow}`,
                      }
                    : isEnabled
                    ? { borderColor: `${meta.primary}45` }
                    : undefined
                }
                title={
                  isEnabled
                    ? `Editar efeitos de ${meta.letter} (${ch.name})`
                    : `${meta.letter} · Canal desligado`
                }
              >
                {meta.letter}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0 justify-self-end">
          <label
            className="flex items-center gap-1.5 shrink-0"
            title="Canal MIDI recebido por este canal (use canais diferentes para controladores diferentes)"
          >
            <span className="text-[10px] font-mono font-semibold tracking-wider text-slate-400">
              MIDI
            </span>
            <select
              value={channel.midiChannel}
              onChange={(e) => {
                const val = e.target.value;
                onUpdateChannel({
                  ...channel,
                  midiChannel: val === 'omni' ? 'omni' : Number(val),
                });
              }}
              className="w-[70px] bg-[#050b16] text-cyan-200 border border-white/[0.14] hover:border-cyan-400/50 focus:border-cyan-400/70 rounded-lg px-2 py-1 text-[11px] font-mono font-semibold cursor-pointer focus:outline-none transition-colors"
            >
              <option value="omni">Omni</option>
              {Array.from({ length: 16 }, (_, i) => i + 1).map((num) => (
                <option key={num} value={num}>
                  Ch {num}
                </option>
              ))}
            </select>
          </label>

          <div className="hidden sm:flex px-3 py-1 text-xs font-medium rounded-lg bg-cyan-500/20 text-cyan-300 border border-cyan-400/35 items-center gap-1.5">
            <FxFocusIcon className="w-3.5 h-3.5" />
            <span>Layer FX</span>
          </div>

          <button
            onClick={onClose}
            className="ml-1 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
            title="Fechar painel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Dedicated Routing & Effect VST3 Sub-bar (never clipped on narrow screens) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-5 py-1.5 bg-[#060e1d]/95 border-b border-white/[0.08] shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <MidiMappable
            controlId={`${chPrefix}:enabled`}
            label={`${chLabel} · FX Global`}
            kind="toggle"
            className="shrink-0"
            badgeClassName="-top-2 -right-2"
          >
            <button
              type="button"
              onClick={() => updateFx({ ...fx, enabled: !fx.enabled })}
              className={`px-2.5 py-1 rounded-md text-[10.5px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                fx.enabled
                  ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/45'
                  : 'bg-white/[0.04] text-slate-400 border-white/[0.1] hover:text-white'
              }`}
            >
              {fx.enabled ? 'FX ON' : 'FX BYPASS'}
            </button>
          </MidiMappable>

          <MidiMappable
            controlId={`ch:${channel.id}:vst3Enabled`}
            label={`${chLabel} · Effect VST3/AU`}
            kind="toggle"
            className="shrink-0"
            badgeClassName="-top-2 -right-2"
          >
            <button
              type="button"
              onClick={() => onUpdateChannel({ ...channel, vst3Enabled: !(channel.vst3Enabled ?? false) })}
              className={`px-3 py-1 rounded-md text-[10.5px] font-bold tracking-wide border transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                channel.vst3Enabled
                  ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/70 shadow-[0_0_12px_rgba(52,211,153,0.32)]'
                  : 'bg-white/[0.06] text-slate-200 border-white/[0.18] hover:text-emerald-200 hover:border-emerald-400/50 hover:bg-emerald-500/10'
              }`}
              title="Envia este canal pelos plugins VST3 / AU carregados no rack (ex.: Strymon BigSky)"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  channel.vst3Enabled ? 'bg-emerald-300 shadow-[0_0_6px_rgba(52,211,153,0.9)]' : 'bg-slate-500'
                }`}
              />
              <span>{channel.vst3Enabled ? 'EFFECT VST3 ON' : 'EFFECT VST3'}</span>
            </button>
          </MidiMappable>

          {channel.vst3Enabled ? (
            <div className="flex items-center gap-2 ml-1">
              <span className="text-[10px] font-mono font-semibold text-emerald-300/90">SEND</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={channel.vst3Send ?? 1}
                onChange={(e) =>
                  onUpdateChannel({ ...channel, vst3Send: Number(e.target.value) })
                }
                className="w-24 accent-emerald-400 cursor-pointer"
                title="Nivel de envio deste canal para o rack VST3 / AU"
              />
              <span className="text-[10px] font-mono tabular-nums text-emerald-200 w-8 text-right">
                {Math.round((channel.vst3Send ?? 1) * 100)}%
              </span>
            </div>
          ) : (
            <span className="hidden md:inline text-[10.5px] text-slate-400">
              Ative para enviar apenas este canal aos plugins VST3 / AU
            </span>
          )}

          <div className="h-4 w-px bg-white/[0.1] mx-0.5 hidden sm:block" />

          {/* Dobrar Oitava Layer Toggle */}
          {(() => {
            const octShift =
              typeof channel.plusOctaveShift === 'number' && channel.plusOctaveShift !== 0
                ? channel.plusOctaveShift
                : 1;
            const decShift = octShift === 1 ? -1 : Math.max(-3, octShift - 1);
            const incShift = octShift === -1 ? 1 : Math.min(3, octShift + 1);
            return (
              <>
                <label
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[10.5px] font-semibold cursor-pointer transition-all whitespace-nowrap ${
                    channel.plusOctave
                      ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200 shadow-[0_0_10px_rgba(52,211,153,0.22)]'
                      : 'bg-white/[0.06] border-white/[0.14] text-slate-300 hover:border-white/[0.28]'
                  }`}
                  title="Soma uma oitava acima ou abaixo mantendo a tecla original (ex.: C2 toca C2 + C3 ou C2 + C1)"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(channel.plusOctave)}
                    onChange={(e) =>
                      onUpdateChannel({
                        ...channel,
                        plusOctave: e.target.checked,
                        plusOctaveShift: octShift,
                      })
                    }
                    className="accent-emerald-400 rounded cursor-pointer"
                  />
                  <span>Dobrar Oitava</span>
                </label>

                {/* Layered Octave Offset Arrows (-3..-1, +1..+3) */}
                <div
                  className="flex items-center rounded-md bg-[#050b16] border border-white/[0.14] overflow-hidden shrink-0"
                  title="Escolher oitava somada à nota tocada (-3 a +3, sem alterar a tecla original)"
                >
                  <button
                    type="button"
                    disabled={octShift <= -3}
                    onClick={() =>
                      onUpdateChannel({
                        ...channel,
                        plusOctaveShift: decShift,
                      })
                    }
                    className="px-1.5 py-1 text-slate-300 hover:text-white hover:bg-white/[0.08] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    title="Diminuir 1 oitava na camada somada"
                    aria-label="Diminuir 1 oitava na camada somada"
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateChannel({ ...channel, plusOctaveShift: 1 })}
                    className={`min-w-[30px] px-1 py-1 text-[10.5px] font-mono font-bold tabular-nums border-x border-white/[0.1] transition-colors cursor-pointer ${
                      channel.plusOctave
                        ? 'text-emerald-300 bg-emerald-500/10'
                        : 'text-cyan-300 hover:text-white'
                    }`}
                    title="Oitava somada junto com a nota (clique para voltar a +1)"
                  >
                    {octShift > 0 ? `+${octShift}` : octShift}
                  </button>
                  <button
                    type="button"
                    disabled={octShift >= 3}
                    onClick={() =>
                      onUpdateChannel({
                        ...channel,
                        plusOctaveShift: incShift,
                      })
                    }
                    className="px-1.5 py-1 text-slate-300 hover:text-white hover:bg-white/[0.08] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    title="Aumentar 1 oitava na camada somada"
                    aria-label="Aumentar 1 oitava na camada somada"
                  >
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                </div>
              </>
            );
          })()}
        </div>

        {presetState && presetState.availablePresets.length > 0 && (
          <select
            aria-label="Selecionar Bank e Preset SoundFont"
            value={`${presetState.bank}:${presetState.preset}`}
            onChange={(e) => {
              const [bStr, pStr] = e.target.value.split(':');
              const b = Number(bStr);
              const p = Number(pStr);
              if (Number.isFinite(b) && Number.isFinite(p)) {
                audioEngine.selectChannelPreset(channel.id, b, p);
              }
            }}
            className="max-w-[240px] px-2.5 py-1 rounded-md bg-[#0a162a] border border-cyan-400/35 text-[10.5px] text-cyan-200 focus:outline-none focus:border-cyan-300 truncate shrink-0"
            title={presetState.bankName || 'Selecionar Bank / Preset'}
          >
            {presetState.availablePresets.map((p) => (
              <option key={`${p.bank}:${p.preset}`} value={`${p.bank}:${p.preset}`}>
                B{String(p.bank).padStart(3, '0')} P{String(p.preset).padStart(3, '0')} · {p.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Drawer Content */}
      <div className="flex-1 overflow-y-auto fluid-scroll p-3.5 text-slate-200 text-xs font-mono">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {/* 01. MOD 1 */}
          <div className="bg-[#0a162a]/85 p-3 rounded-xl border border-white/[0.08] flex flex-col justify-between gap-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-cyan-300 text-[11px]">01. MOD 1</span>
                <MidiMappable
                  controlId={`${chPrefix}:mod1:enabled`}
                  label={`${chLabel} · MOD 1 On/Off`}
                  kind="toggle"
                  badgeClassName="-top-2 -right-1"
                >
                  <button
                    type="button"
                    onClick={() => updateFx({ ...fx, mod1: { ...fx.mod1, enabled: !fx.mod1.enabled } })}
                    className={`px-1.5 min-w-[34px] h-[22px] rounded-md text-[9.5px] font-bold tracking-wider border transition-all shrink-0 cursor-pointer flex items-center justify-center ${
                      fx.mod1.enabled
                        ? 'bg-cyan-400 text-slate-950 border-white/55 shadow-[0_0_10px_rgba(34,211,238,0.35)]'
                        : 'bg-black/75 text-slate-300 border-white/25 hover:text-white hover:border-white/45'
                    }`}
                  >
                    {fx.mod1.enabled ? 'ON' : 'OFF'}
                  </button>
                </MidiMappable>
              </div>
              <MidiMappable
                controlId={`${chPrefix}:mod1:type`}
                label={`${chLabel} · MOD 1 Tipo`}
                kind="trigger"
              >
                <select
                  value={fx.mod1.type}
                  onChange={(e) => updateFx({ ...fx, mod1: { ...fx.mod1, type: e.target.value as any } })}
                  className="w-full bg-[#050b16] text-slate-200 rounded-lg border border-white/[0.08] px-2 py-1 text-[11px]"
                >
                  <option value="rm">Ring Mod</option>
                  <option value="trem">Tremolo</option>
                  <option value="apan">Auto-Pan</option>
                  <option value="awah">Auto-Wah</option>
                  <option value="wah">Wah</option>
                  <option value="pump">Pump</option>
                </select>
              </MidiMappable>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <MidiMappable
                controlId={`${chPrefix}:mod1:rate`}
                label={`${chLabel} · MOD 1 Rate`}
                kind="continuous"
                className="flex justify-center py-0.5"
              >
                <FxKnob
                  label="Rate"
                  valueDisplay={`${Math.round(fx.mod1.rate * 100)}%`}
                  norm={fx.mod1.rate}
                  defaultNorm={0.2}
                  onChangeNorm={(val) => updateFx({ ...fx, mod1: { ...fx.mod1, rate: val } })}
                />
              </MidiMappable>
              <MidiMappable
                controlId={`${chPrefix}:mod1:amount`}
                label={`${chLabel} · MOD 1 Amount`}
                kind="continuous"
                className="flex justify-center py-0.5"
              >
                <FxKnob
                  label="Amount"
                  valueDisplay={`${Math.round(fx.mod1.amount * 100)}%`}
                  norm={fx.mod1.amount}
                  defaultNorm={0}
                  onChangeNorm={(val) =>
                    updateFx({ ...fx, mod1: { ...fx.mod1, enabled: val > 0 ? true : fx.mod1.enabled, amount: val } })
                  }
                />
              </MidiMappable>
            </div>
          </div>

          {/* 02. AMP / EQ */}
          <div className="bg-[#0a162a]/85 p-3 rounded-xl border border-white/[0.08] flex flex-col justify-between gap-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-cyan-300 text-[11px]">02. AMP / EQ</span>
                <MidiMappable
                  controlId={`${chPrefix}:ampEq:enabled`}
                  label={`${chLabel} · AMP/EQ On/Off`}
                  kind="toggle"
                  badgeClassName="-top-2 -right-1"
                >
                  <button
                    type="button"
                    onClick={() => updateFx({ ...fx, ampEq: { ...fx.ampEq, enabled: !fx.ampEq.enabled } })}
                    className={`px-1.5 min-w-[34px] h-[22px] rounded-md text-[9.5px] font-bold tracking-wider border transition-all shrink-0 cursor-pointer flex items-center justify-center ${
                      fx.ampEq.enabled
                        ? 'bg-cyan-400 text-slate-950 border-white/55 shadow-[0_0_10px_rgba(34,211,238,0.35)]'
                        : 'bg-black/75 text-slate-300 border-white/25 hover:text-white hover:border-white/45'
                    }`}
                  >
                    {fx.ampEq.enabled ? 'ON' : 'OFF'}
                  </button>
                </MidiMappable>
              </div>
              <MidiMappable
                controlId={`${chPrefix}:ampEq:model`}
                label={`${chLabel} · AMP/EQ Modelo`}
                kind="trigger"
              >
                <select
                  value={fx.ampEq.model}
                  onChange={(e) => updateFx({ ...fx, ampEq: { ...fx.ampEq, model: e.target.value as any } })}
                  className="w-full bg-[#050b16] text-slate-200 rounded-lg border border-white/[0.08] px-2 py-1 text-[11px]"
                >
                  <option value="small">SMALL</option>
                  <option value="jc">JC</option>
                  <option value="twin">TWIN</option>
                  <option value="rotary">ROTARY</option>
                  <option value="lp">LP SVF</option>
                  <option value="hp">HP SVF</option>
                </select>
              </MidiMappable>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <MidiMappable
                controlId={`${chPrefix}:ampEq:drive`}
                label={`${chLabel} · AMP Drive`}
                kind="continuous"
                className="flex justify-center py-0.5"
              >
                <FxKnob
                  label="Drive"
                  valueDisplay={`${Math.round(fx.ampEq.drive * 100)}%`}
                  norm={fx.ampEq.drive}
                  defaultNorm={0}
                  onChangeNorm={(val) => updateFx({ ...fx, ampEq: { ...fx.ampEq, drive: val } })}
                />
              </MidiMappable>
              <MidiMappable
                controlId={`${chPrefix}:ampEq:midFreq`}
                label={`${chLabel} · AMP Mid/Cut`}
                kind="continuous"
                className="flex justify-center py-0.5"
              >
                <FxKnob
                  label="Mid/Cut"
                  valueDisplay={`${Math.round(fx.ampEq.midFreq * 100)}%`}
                  norm={fx.ampEq.midFreq}
                  defaultNorm={0.5}
                  onChangeNorm={(val) => updateFx({ ...fx, ampEq: { ...fx.ampEq, midFreq: val } })}
                />
              </MidiMappable>
            </div>
          </div>

          {/* 03. DELAY */}
          <div className="bg-[#0a162a]/85 p-3 rounded-xl border border-white/[0.08] flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-cyan-300 text-[11px]">03. DELAY</span>
              <MidiMappable
                controlId={`${chPrefix}:delay:enabled`}
                label={`${chLabel} · DELAY On/Off`}
                kind="toggle"
                badgeClassName="-top-2 -right-1"
              >
                <button
                  type="button"
                  onClick={() => updateFx({ ...fx, delay: { ...fx.delay, enabled: !fx.delay.enabled } })}
                  className={`px-1.5 min-w-[34px] h-[22px] rounded-md text-[9.5px] font-bold tracking-wider border transition-all shrink-0 cursor-pointer flex items-center justify-center ${
                    fx.delay.enabled
                      ? 'bg-cyan-400 text-slate-950 border-white/55 shadow-[0_0_10px_rgba(34,211,238,0.35)]'
                      : 'bg-black/75 text-slate-300 border-white/25 hover:text-white hover:border-white/45'
                  }`}
                >
                  {fx.delay.enabled ? 'ON' : 'OFF'}
                </button>
              </MidiMappable>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <MidiMappable
                controlId={`${chPrefix}:delay:delayMs`}
                label={`${chLabel} · DELAY Time`}
                kind="continuous"
                className="flex justify-center py-0.5"
              >
                <FxKnob
                  label="Time"
                  valueDisplay={`${Math.round(fx.delay.delayMs)}ms`}
                  norm={(fx.delay.delayMs - DELAY_MIN_MS) / (DELAY_MAX_MS - DELAY_MIN_MS)}
                  defaultNorm={(350 - DELAY_MIN_MS) / (DELAY_MAX_MS - DELAY_MIN_MS)}
                  onChangeNorm={(n) =>
                    updateFx({
                      ...fx,
                      delay: {
                        ...fx.delay,
                        delayMs: Math.round(DELAY_MIN_MS + n * (DELAY_MAX_MS - DELAY_MIN_MS)),
                      },
                    })
                  }
                />
              </MidiMappable>
              <MidiMappable
                controlId={`${chPrefix}:delay:feedback`}
                label={`${chLabel} · DELAY Feedback`}
                kind="continuous"
                className="flex justify-center py-0.5"
              >
                <FxKnob
                  label="Feedback"
                  valueDisplay={`${Math.round(fx.delay.feedback * 100)}%`}
                  norm={fx.delay.feedback / FEEDBACK_MAX}
                  defaultNorm={0.32 / FEEDBACK_MAX}
                  onChangeNorm={(n) =>
                    updateFx({
                      ...fx,
                      delay: { ...fx.delay, feedback: Number((n * FEEDBACK_MAX).toFixed(2)) },
                    })
                  }
                />
              </MidiMappable>
            </div>

            <MidiMappable
              controlId={`${chPrefix}:delay:pingPong`}
              label={`${chLabel} · DELAY Ping-Pong`}
              kind="toggle"
              className="px-1 py-0.5"
            >
              <label className="flex items-center gap-2 text-[10px] text-slate-300 cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={fx.delay.pingPong}
                  onChange={(e) => updateFx({ ...fx, delay: { ...fx.delay, pingPong: e.target.checked } })}
                  className="accent-cyan-400 rounded cursor-pointer"
                />
                <span>Ping-Pong</span>
              </label>
            </MidiMappable>
          </div>

          {/* 04. MOD 2 */}
          <div className="bg-[#0a162a]/85 p-3 rounded-xl border border-white/[0.08] flex flex-col justify-between gap-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-cyan-300 text-[11px]">04. MOD 2</span>
                <MidiMappable
                  controlId={`${chPrefix}:mod2:enabled`}
                  label={`${chLabel} · MOD 2 On/Off`}
                  kind="toggle"
                  badgeClassName="-top-2 -right-1"
                >
                  <button
                    type="button"
                    onClick={() => updateFx({ ...fx, mod2: { ...fx.mod2, enabled: !fx.mod2.enabled } })}
                    className={`px-1.5 min-w-[34px] h-[22px] rounded-md text-[9.5px] font-bold tracking-wider border transition-all shrink-0 cursor-pointer flex items-center justify-center ${
                      fx.mod2.enabled
                        ? 'bg-cyan-400 text-slate-950 border-white/55 shadow-[0_0_10px_rgba(34,211,238,0.35)]'
                        : 'bg-black/75 text-slate-300 border-white/25 hover:text-white hover:border-white/45'
                    }`}
                  >
                    {fx.mod2.enabled ? 'ON' : 'OFF'}
                  </button>
                </MidiMappable>
              </div>
              <MidiMappable
                controlId={`${chPrefix}:mod2:type`}
                label={`${chLabel} · MOD 2 Tipo`}
                kind="trigger"
              >
                <select
                  value={fx.mod2.type}
                  onChange={(e) => updateFx({ ...fx, mod2: { ...fx.mod2, type: e.target.value as any } })}
                  className="w-full bg-[#050b16] text-slate-200 rounded-lg border border-white/[0.08] px-2 py-1 text-[11px]"
                >
                  <option value="chor">CHOR</option>
                  <option value="flang">FLANG</option>
                  <option value="phas">PHAS</option>
                  <option value="vibe">VIBE</option>
                  <option value="ens">ENS</option>
                  <option value="spin">SPIN</option>
                </select>
              </MidiMappable>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <MidiMappable
                controlId={`${chPrefix}:mod2:rate`}
                label={`${chLabel} · MOD 2 Rate`}
                kind="continuous"
                className="flex justify-center py-0.5"
              >
                <FxKnob
                  label="Rate"
                  valueDisplay={`${Math.round(fx.mod2.rate * 100)}%`}
                  norm={fx.mod2.rate}
                  defaultNorm={0.3}
                  onChangeNorm={(val) => updateFx({ ...fx, mod2: { ...fx.mod2, rate: val } })}
                />
              </MidiMappable>
              <MidiMappable
                controlId={`${chPrefix}:mod2:amount`}
                label={`${chLabel} · MOD 2 Amount`}
                kind="continuous"
                className="flex justify-center py-0.5"
              >
                <FxKnob
                  label="Amount"
                  valueDisplay={`${Math.round(fx.mod2.amount * 100)}%`}
                  norm={fx.mod2.amount}
                  defaultNorm={0}
                  onChangeNorm={(val) =>
                    updateFx({ ...fx, mod2: { ...fx.mod2, enabled: val > 0 ? true : fx.mod2.enabled, amount: val } })
                  }
                />
              </MidiMappable>
            </div>
          </div>

          {/* 05. COMP */}
          <div className="bg-[#0a162a]/85 p-3 rounded-xl border border-white/[0.08] flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-cyan-300 text-[11px]">05. COMP</span>
              <MidiMappable
                controlId={`${chPrefix}:comp:enabled`}
                label={`${chLabel} · COMP On/Off`}
                kind="toggle"
                badgeClassName="-top-2 -right-1"
              >
                <button
                  type="button"
                  onClick={() => updateFx({ ...fx, comp: { ...fx.comp, enabled: !fx.comp.enabled } })}
                  className={`px-1.5 min-w-[34px] h-[22px] rounded-md text-[9.5px] font-bold tracking-wider border transition-all shrink-0 cursor-pointer flex items-center justify-center ${
                    fx.comp.enabled
                      ? 'bg-cyan-400 text-slate-950 border-white/55 shadow-[0_0_10px_rgba(34,211,238,0.35)]'
                      : 'bg-black/75 text-slate-300 border-white/25 hover:text-white hover:border-white/45'
                  }`}
                >
                  {fx.comp.enabled ? 'ON' : 'OFF'}
                </button>
              </MidiMappable>
            </div>

            <div className="flex items-center justify-center">
              <MidiMappable
                controlId={`${chPrefix}:comp:amount`}
                label={`${chLabel} · COMP Amount`}
                kind="continuous"
                className="flex justify-center p-1"
              >
                <FxKnob
                  label="Amount"
                  valueDisplay={`${Math.round(fx.comp.amount * 100)}%`}
                  norm={fx.comp.amount}
                  defaultNorm={0}
                  onChangeNorm={(val) =>
                    updateFx({ ...fx, comp: { ...fx.comp, enabled: val > 0 ? true : fx.comp.enabled, amount: val } })
                  }
                />
              </MidiMappable>
            </div>

            <MidiMappable
              controlId={`${chPrefix}:comp:fast`}
              label={`${chLabel} · COMP Fast`}
              kind="toggle"
              className="px-1 py-0.5"
            >
              <label className="flex items-center gap-2 text-[10px] text-slate-300 cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={fx.comp.fast}
                  onChange={(e) => updateFx({ ...fx, comp: { ...fx.comp, fast: e.target.checked } })}
                  className="accent-cyan-400 rounded cursor-pointer"
                />
                <span>Fast (2.5ms)</span>
              </label>
            </MidiMappable>
          </div>

          {/* 06. REVERB */}
          <div className="bg-[#0a162a]/85 p-3 rounded-xl border border-white/[0.08] flex flex-col justify-between gap-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-cyan-300 text-[11px]">06. REVERB</span>
                <MidiMappable
                  controlId={`${chPrefix}:reverb:enabled`}
                  label={`${chLabel} · REVERB On/Off`}
                  kind="toggle"
                  badgeClassName="-top-2 -right-1"
                >
                  <button
                    type="button"
                    onClick={() => updateFx({ ...fx, reverb: { ...fx.reverb, enabled: !fx.reverb.enabled } })}
                    className={`px-1.5 min-w-[34px] h-[22px] rounded-md text-[9.5px] font-bold tracking-wider border transition-all shrink-0 cursor-pointer flex items-center justify-center ${
                      fx.reverb.enabled
                        ? 'bg-cyan-400 text-slate-950 border-white/55 shadow-[0_0_10px_rgba(34,211,238,0.35)]'
                        : 'bg-black/75 text-slate-300 border-white/25 hover:text-white hover:border-white/45'
                    }`}
                  >
                    {fx.reverb.enabled ? 'ON' : 'OFF'}
                  </button>
                </MidiMappable>
              </div>
              <MidiMappable
                controlId={`${chPrefix}:reverb:type`}
                label={`${chLabel} · REVERB Tipo`}
                kind="trigger"
              >
                <select
                  value={fx.reverb.type}
                  onChange={(e) => updateFx({ ...fx, reverb: { ...fx.reverb, type: e.target.value as any } })}
                  className="w-full bg-[#050b16] text-slate-200 rounded-lg border border-white/[0.08] px-2 py-1 text-[11px]"
                >
                  <option value="room">ROOM</option>
                  <option value="booth">BOOTH</option>
                  <option value="spring">SPRING</option>
                  <option value="stage">STAGE</option>
                  <option value="hall">HALL</option>
                  <option value="cath">CATH</option>
                </select>
              </MidiMappable>
            </div>

            <div className="flex items-center justify-around gap-2">
              <MidiMappable
                controlId={`${chPrefix}:reverb:dryWet`}
                label={`${chLabel} · REVERB Dry/Wet`}
                kind="continuous"
                className="flex justify-center py-0.5"
              >
                <FxKnob
                  label="Dry/Wet"
                  valueDisplay={`${Math.round(fx.reverb.dryWet * 100)}%`}
                  norm={fx.reverb.dryWet}
                  defaultNorm={0}
                  onChangeNorm={(val) =>
                    updateFx({
                      ...fx,
                      reverb: { ...fx.reverb, enabled: val > 0 ? true : fx.reverb.enabled, dryWet: val },
                    })
                  }
                />
              </MidiMappable>
              <MidiMappable
                controlId={`${chPrefix}:reverb:bright`}
                label={`${chLabel} · REVERB Bright`}
                kind="toggle"
                className="px-1 py-0.5"
              >
                <label className="flex items-center gap-1.5 text-[10px] text-slate-300 cursor-pointer pt-2">
                  <input
                    type="checkbox"
                    checked={fx.reverb.bright}
                    onChange={(e) => updateFx({ ...fx, reverb: { ...fx.reverb, bright: e.target.checked } })}
                    className="accent-cyan-400 rounded cursor-pointer"
                  />
                  <span>Bright</span>
                </label>
              </MidiMappable>
            </div>
          </div>

          {/* 07. MAGIC FX 1 (Pulse) */}
          <div className="bg-[#0a162a]/85 p-3 rounded-xl border border-amber-400/20 flex flex-col justify-between gap-2">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-amber-300 text-[11px]">07. MAGIC FX 1</span>
                <MidiMappable
                  controlId={`${chPrefix}:magic1:enabled`}
                  label={`${chLabel} · MAGIC FX 1 On/Off`}
                  kind="toggle"
                  badgeClassName="-top-2 -right-1"
                >
                  <button
                    type="button"
                    onClick={() =>
                      updateFx({
                        ...fx,
                        magic1: {
                          enabled: !(fx.magic1?.enabled ?? true),
                          amount: fx.magic1?.amount ?? 0,
                        },
                      })
                    }
                    className={`px-1.5 min-w-[34px] h-[22px] rounded-md text-[9.5px] font-bold tracking-wider border transition-all shrink-0 cursor-pointer flex items-center justify-center ${
                      (fx.magic1?.enabled ?? true)
                        ? 'bg-amber-400 text-slate-950 border-white/55 shadow-[0_0_10px_rgba(251,191,36,0.35)]'
                        : 'bg-black/75 text-slate-300 border-white/25 hover:text-white hover:border-white/45'
                    }`}
                  >
                    {(fx.magic1?.enabled ?? true) ? 'ON' : 'OFF'}
                  </button>
                </MidiMappable>
              </div>
              <p className="text-[10px] text-slate-400 leading-snug">Pulse acelerado (1.5–14 Hz) + pan estéreo</p>
            </div>
            <div className="flex justify-center pt-1">
              <MidiMappable
                controlId={`${chPrefix}:magic1:amount`}
                label={`${chLabel} · MAGIC FX 1 Amount`}
                kind="continuous"
                className="flex justify-center py-0.5"
              >
                <FxKnob
                  label="Pulse"
                  valueDisplay={`${Math.round((fx.magic1?.amount ?? 0) * 100)}%`}
                  norm={fx.magic1?.amount ?? 0}
                  defaultNorm={0}
                  onChangeNorm={(val) =>
                    updateFx({
                      ...fx,
                      magic1: { enabled: val > 0 ? true : (fx.magic1?.enabled ?? true), amount: val },
                    })
                  }
                />
              </MidiMappable>
            </div>
          </div>

          {/* 08. MAGIC FX 2 (Speed / Arp) */}
          <div className="bg-[#0a162a]/85 p-3 rounded-xl border border-amber-400/20 flex flex-col justify-between gap-2">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-amber-300 text-[11px]">08. MAGIC FX 2</span>
                <MidiMappable
                  controlId={`${chPrefix}:magic2:enabled`}
                  label={`${chLabel} · MAGIC FX 2 On/Off`}
                  kind="toggle"
                  badgeClassName="-top-2 -right-1"
                >
                  <button
                    type="button"
                    onClick={() =>
                      updateFx({
                        ...fx,
                        magic2: {
                          enabled: !(fx.magic2?.enabled ?? true),
                          amount: fx.magic2?.amount ?? 0,
                        },
                      })
                    }
                    className={`px-1.5 min-w-[34px] h-[22px] rounded-md text-[9.5px] font-bold tracking-wider border transition-all shrink-0 cursor-pointer flex items-center justify-center ${
                      (fx.magic2?.enabled ?? true)
                        ? 'bg-amber-400 text-slate-950 border-white/55 shadow-[0_0_10px_rgba(251,191,36,0.35)]'
                        : 'bg-black/75 text-slate-300 border-white/25 hover:text-white hover:border-white/45'
                    }`}
                  >
                    {(fx.magic2?.enabled ?? true) ? 'ON' : 'OFF'}
                  </button>
                </MidiMappable>
              </div>
              <p className="text-[10px] text-slate-400 leading-snug">Speed / Arp shimmer (0, +7, +12 st)</p>
            </div>
            <div className="flex justify-center pt-1">
              <MidiMappable
                controlId={`${chPrefix}:magic2:amount`}
                label={`${chLabel} · MAGIC FX 2 Amount`}
                kind="continuous"
                className="flex justify-center py-0.5"
              >
                <FxKnob
                  label="Speed/Arp"
                  valueDisplay={`${Math.round((fx.magic2?.amount ?? 0) * 100)}%`}
                  norm={fx.magic2?.amount ?? 0}
                  defaultNorm={0}
                  onChangeNorm={(val) =>
                    updateFx({
                      ...fx,
                      magic2: { enabled: val > 0 ? true : (fx.magic2?.enabled ?? true), amount: val },
                    })
                  }
                />
              </MidiMappable>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
