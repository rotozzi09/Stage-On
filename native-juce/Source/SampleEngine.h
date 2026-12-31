#pragma once

#include "SoundFontLoader.h"
#include "PluginHostRack.h"

#include <juce_audio_basics/juce_audio_basics.h>
#include <juce_audio_formats/juce_audio_formats.h>
#include <juce_core/juce_core.h>
#include <juce_dsp/juce_dsp.h>

#include <array>
#include <atomic>
#include <cstdint>
#include <deque>
#include <list>
#include <map>
#include <memory>
#include <vector>

namespace stageon
{
struct ChannelConfig
{
    bool power = true;
    bool mute = false;
    bool solo = false;
    float volume = 0.76f;
    float pan = 0.0f;
    float cutoffHz = 12000.0f;
    float resonance = 1.0f;
    int midiChannel = 0; // 0 = Omni, 1..16
    int splitLo = 21;
    int splitHi = 108;
    int octave = 0;
    bool plusOctave = false;
    int plusOctaveShift = 1; // -3..+3 octaves layered alongside the original note
    int transpose = 0;
    bool fxEnabled = true;
    int mod1Type = 1;           // 0=rm, 1=trem, 2=apan, 3=awah, 4=wah, 5=pump
    float mod1Rate = 0.2f;
    float mod1Amount = 0.0f;
    int ampModel = 0;           // 0=small, 1=jc, 2=twin, 3=rotary, 4=lp, 5=hp
    float drive = 0.0f;
    float ampBass = 0.5f;
    float ampMid = 0.5f;
    float ampTreble = 0.5f;
    float ampMidFreq = 0.5f;
    float delayWet = 0.0f;
    float delayMs = 350.0f;
    float delayFeedback = 0.32f;
    bool delayPingPong = true;
    float delayFilter = 0.0f;
    float delayAnalog = 0.0f;
    int mod2Type = 0;           // 0=chor, 1=flang, 2=phas, 3=vibe, 4=ens, 5=spin
    float mod2Rate = 0.3f;
    float chorusWet = 0.0f;
    float compAmount = 0.0f;
    bool compFast = false;
    int reverbType = 4;         // 0=room, 1=booth, 2=spring, 3=stage, 4=hall, 5=cath
    bool reverbBright = false;
    float reverbWet = 0.0f;
    float magic1Amount = 0.0f; // Pulse acceleration (0..1)
    float magic2Amount = 0.0f; // Speed / Arpeggio shimmer (0..1)
    bool magic1Sync = false;   // Sync Magic FX 1 pulse rate to global BPM
    bool vst3Enabled = false;  // Route channel through loaded VST3/AU Effect Bus
    float vst3Send = 1.0f;     // Send level into VST3/AU Effect Bus (0..1)
};

struct LoadSummary
{
    bool ok = false;
    juce::String status = "failed"; // "loading" | "loaded" | "failed"
    juce::String target;            // "channel" | "drum" | "pad"
    int targetIndex = -1;
    juce::String libraryId;
    juce::String fileName;
    juce::String format;
    juce::String bankName;
    juce::String presetName;
    int bank = 0;
    int preset = 0;
    bool has24Bit = false;
    int zoneCount = 0;
    std::vector<Sf2PresetInfo> availablePresets;
    juce::String error;
};

class SampleEngine final : private juce::Thread
{
public:
    static constexpr int kNumChannels = 7;
    static constexpr int kNumDrumPads = 16;
    static constexpr int kMaxVoices = 128;
    static constexpr size_t kMaxLruCacheBytes = 512ull * 1024ull * 1024ull; // 512 MB

    SampleEngine();
    ~SampleEngine() override;

    void prepare(double sampleRate, int maxBlockSize);
    void release();

    // Asynchronous background-thread loading (never blocks message or audio threads)
    void registerLibraryFile(const juce::String& libraryId, const juce::File& file);
    void requestLoadChannelFile(int channelIndex, const juce::String& libraryId, const juce::File& file,
                                int targetBank = -1, int targetPreset = -1);
    void requestLoadChannelByLibraryId(int channelIndex, const juce::String& libraryId,
                                       int targetBank = -1, int targetPreset = -1);
    void requestLoadChannelFromMemory(int channelIndex, juce::MemoryBlock data, const juce::String& fileName);

    void requestLoadDrumPadFile(int padIndex, const juce::File& file);
    void requestLoadDrumPadFromMemory(int padIndex, juce::MemoryBlock data, const juce::String& fileName);
    void requestLoadContinuousPadFile(const juce::File& file);
    void requestLoadContinuousPadFromMemory(juce::MemoryBlock data, const juce::String& fileName);

    std::vector<LoadSummary> drainLoadEvents();

    void clearChannelAudio(int channelIndex);
    void clearDrumPadAudio(int padIndex);
    void clearContinuousPadAudio();
    void setContinuousPadState(bool enabled, int rootMidiNote, float volume01, float cutoffHz, float shimmer01, int toneMode);

    void setChannelConfig(int channelIndex, const ChannelConfig& cfg);
    void setChannelMix(int channelIndex, bool power, bool mute, bool solo, float volume, float pan) noexcept;
    void setChannelGain(int channelIndex, float volume, float pan) noexcept;
    void setMasterVolume(float volume);
    void setMasterMuted(bool muted);
    void setMasterBoost(bool enabled);
    void setMasterEq(float lowDb, float midDb, float highDb);
    void setGlobalBpm(float bpm);
    void setDrumVolume(float volume);

    void setMidiControllerForChannel(int channelIndex, int ccNumber, float value01);
    void setPitchBendForChannel(int channelIndex, float norm01);
    void handleIncomingMidiController(int midiChannel, int ccNumber, int ccValue);
    void handleIncomingPitchBend(int midiChannel, int pitchWheelValue);

    void beginPresetTransition();
    void noteOnChannel(int channelIndex, int midiNote, float velocity01);
    void noteOffChannel(int channelIndex, int midiNote);
    void handleIncomingMidiNoteOn(int midiChannel, int midiNote, float velocity01);
    void handleIncomingMidiNoteOff(int midiChannel, int midiNote);
    void triggerDrumPad(int padIndex, float velocity01);
    void panic();

    void process(juce::AudioBuffer<float>& output, const juce::MidiBuffer& midiMessages);

    std::pair<float, float> getChannelLevels(int channelIndex) const;
    std::pair<float, float> getMasterLevels() const;
    std::pair<float, float> getDrumLevels() const;
    std::pair<float, float> getPadLevels() const;
    float getDspCpuPercent() const noexcept { return dspCpuPercent.load(std::memory_order_relaxed); }
    int getProcessMemoryMb();

    juce::AudioFormatManager& getFormatManager() { return formatManager; }
    PluginHostRack& getPluginHost() noexcept { return pluginHost; }
    const PluginHostRack& getPluginHost() const noexcept { return pluginHost; }

private:
    enum class JobKind { File, LibraryPreset, Memory };
    enum class JobTarget { Channel, Drum, Pad };

    struct LoadJob
    {
        JobKind kind = JobKind::File;
        JobTarget target = JobTarget::Channel;
        int index = 0;
        juce::String libraryId;
        juce::File file;
        juce::String fileName;
        juce::MemoryBlock bytes;
        int targetBank = -1;
        int targetPreset = -1;
    };

    struct LruEntry
    {
        juce::String key;
        std::shared_ptr<const LoadedInstrument> instrument;
        size_t bytes = 0;
    };

    enum class EnvStage
    {
        Delay,
        Attack,
        Hold,
        Decay,
        Sustain,
        Release
    };

    struct Voice
    {
        bool active = false;
        bool isDrum = false;
        bool sustainedByPedal = false;
        int channelIndex = 0;
        int generation = 0;
        int midiNote = 60;
        double position = 0.0;
        double increment = 1.0;

        bool loopEnabled = false;
        int loopStart = 0;
        int loopEnd = 0;

        float velocityGain = 1.0f;
        float zoneGain = 1.0f;
        float panL = 1.0f;
        float panR = 1.0f;

        EnvStage stage = EnvStage::Attack;
        float envGain = 0.0f;
        int delaySamplesRemaining = 0;
        int holdSamplesRemaining = 0;
        float attackStep = 0.01f;
        float decayCoeff = 0.9995f;
        float sustainLevel = 1.0f;
        float releaseCoeff = 0.9995f;

        uint64_t ageCounter = 0;
        float lastOutL = 0.0f;
        float lastOutR = 0.0f;
        bool useZoneFilter = false;
        float zoneLpCoeff = 1.0f;
        float zoneLpL = 0.0f;
        float zoneLpR = 0.0f;
        std::shared_ptr<const SampleBufferAsset> asset;
    };

    struct PadVoice
    {
        bool active = false;
        double position = 0.0;
        double increment = 1.0;
        float gain = 0.35f;
    };

    struct ChannelBusDsp
    {
        juce::dsp::StateVariableTPTFilter<float> filter;
        juce::dsp::Compressor<float> compressor;
        juce::dsp::Chorus<float> chorus;
        juce::Reverb reverb;
        std::unique_ptr<juce::dsp::DelayLine<float, juce::dsp::DelayLineInterpolationTypes::Linear>> delayL;
        std::unique_ptr<juce::dsp::DelayLine<float, juce::dsp::DelayLineInterpolationTypes::Linear>> delayR;
        std::atomic<bool> delayReady { false };
        juce::AudioBuffer<float> scratch;
        juce::AudioBuffer<float> magic2Buf;
        std::atomic<bool> magic2Ready { false };
        bool filterBypass = false;
        uint32_t appliedEqGen = 0;
        int magic2WritePos = 0;
        double magic1Phase = 0.0;
        double magic2StepPhase = 0.0;
        double magic2GrainPhase = 0.0;
        int magic2StepIndex = 0;
        float magic1LpL = 0.0f;
        float magic1LpR = 0.0f;
        double mod1Phase = 0.0;
        float mod1Env = 0.0f;
        juce::dsp::StateVariableTPTFilter<float> mod1WahFilter;
        juce::dsp::IIR::Filter<float> ampLowL, ampLowR;
        juce::dsp::IIR::Filter<float> ampMidL, ampMidR;
        juce::dsp::IIR::Filter<float> ampHighL, ampHighR;
        bool ampEqActive = false;
        double rotaryPhase = 0.0;
        float delayLpL = 0.0f;
        float delayLpR = 0.0f;
        double delayWowPhase = 0.0;
        double mod2Phase = 0.0;
        std::array<float, 4> phaserL {};
        std::array<float, 4> phaserR {};
        bool chorusWasActive = false;
        bool reverbWasActive = false;
        bool delayWasActive = false;
        bool magic1WasActive = false;
        bool magic2WasActive = false;
        bool mod1WasActive = false;
        bool mod2WasActive = false;
        bool sustainDown = false;
        float expressionGain = 1.0f;
        float modWheel = 0.0f;
        float pitchBendRatio = 1.0f;
        float lastGainL = 0.0f;
        float lastGainR = 0.0f;
        float stealTailL = 0.0f;
        float stealTailR = 0.0f;

        // Cached DSP state to avoid redundant coefficient/parameter updates
        bool dspParamsInitialized = false;
        float lastCutoffHz = -1.0f;
        float lastResonance = -1.0f;
        float lastCompAmt = -1.0f;
        bool lastCompFast = false;
        bool lastEqFxEnabled = false;
        int lastAmpModel = -1;
        float lastAmpBass = -1.0f;
        float lastAmpMid = -1.0f;
        float lastAmpTreble = -1.0f;
        float lastAmpMidFreq = -1.0f;
        int lastMod2Type = -1;
        float lastMod2Rate = -1.0f;
        float lastChorusWet = -1.0f;
        int lastRevType = -1;
        bool lastRevBright = false;
        float lastRevWet = -1.0f;
        float lastDelayMs = -1.0f;
        float lastDelayWet = -1.0f;
        bool lastDelayPingPong = false;

        int quietBlocks = 0;
        bool scratchDirty = true;
        std::atomic<float> peakL { 0.0f };
        std::atomic<float> peakR { 0.0f };
    };

    struct AtomicChannelMix
    {
        std::atomic<bool> power { true };
        std::atomic<bool> mute { false };
        std::atomic<bool> solo { false };
        std::atomic<float> volume { 0.76f };
        std::atomic<float> pan { 0.0f };
    };

    void run() override;
    void enqueueJob(LoadJob job);
    void processJob(const LoadJob& job);
    void pushLoadEvent(LoadSummary summary);
    std::shared_ptr<const LoadedInstrument> cacheLookupLocked(const juce::String& key);
    void cacheInsertLocked(const juce::String& key, std::shared_ptr<const LoadedInstrument> inst);
    void collectRetiredAssets();

    void spawnInstrumentVoices(int channelIndex,
                               int midiNoteForOff,
                               int pitchMidiNote,
                               float velocity01,
                               const std::shared_ptr<const LoadedInstrument>& instrument,
                               bool retriggerExisting = true);
    Voice* allocateVoiceSlot();
    struct AmpEqKey
    {
        double sampleRate = 0.0;
        bool fxEnabled = false;
        int ampModel = -1;
        float bass = -1.0f;
        float mid = -1.0f;
        float treble = -1.0f;
        float midFreq = -1.0f;

        bool matches(const ChannelConfig& cfg, double sr) const noexcept
        {
            return sampleRate == sr
                && fxEnabled == cfg.fxEnabled
                && ampModel == cfg.ampModel
                && bass == cfg.ampBass
                && mid == cfg.ampMid
                && treble == cfg.ampTreble
                && midFreq == cfg.ampMidFreq;
        }
    };

    struct AmpEqCoeffs
    {
        bool active = false;
        juce::dsp::IIR::Coefficients<float>::Ptr low;
        juce::dsp::IIR::Coefficients<float>::Ptr mid;
        juce::dsp::IIR::Coefficients<float>::Ptr high;
    };

    struct PendingChannelSnapshot
    {
        ChannelConfig cfg;
        AmpEqCoeffs eq;
        uint32_t eqGen = 0;
    };

    struct ChannelPendingMailbox
    {
        std::array<PendingChannelSnapshot, 3> slots {};
        std::atomic<int> sharedSlot { 0 }; // bit 0x10 = dirty, bits 0x03 = slot index
        int msgWriteIdx = 1;
        int audioReadIdx = 2;
    };

    static AmpEqCoeffs computeAmpEqCoeffs(const ChannelConfig& cfg, double sampleRate);

    void applyChannelDspParams(int ch, const AmpEqCoeffs* precomputedEq = nullptr);
    void updateMasterEqCoeffs();
    void rebuildPadVoicesLocked();
    void retireAssetRT(std::shared_ptr<const SampleBufferAsset>& asset);
    void retireCoeffRT(juce::dsp::IIR::Coefficients<float>::Ptr& coeff);
    void absorbStealTailLocked(const Voice& v) noexcept;

    struct UiMidiEvent
    {
        uint8_t type = 0; // 1=noteOn, 2=noteOff, 3=drum, 4=cc, 5=pitchBend
        uint8_t index = 0;
        uint8_t note = 0;
        float velocity = 0.0f;
        uint32_t panicGen = 0;
    };
    void pushUiMidiEvent(uint8_t type, uint8_t index, uint8_t note, float velocity) noexcept;
    void handleUiNoteOnLocked(int channelIndex, int midiNote, float velocity01);
    void handleUiNoteOffLocked(int channelIndex, int midiNote);
    void handleUiDrumPadLocked(int padIndex, float velocity01);
    void handleUiControllerLocked(int channelIndex, int ccNumber, float value01);
    void handleUiPitchBendLocked(int channelIndex, float norm01);

    std::atomic<double> activeSampleRate { 44100.0 };
    std::atomic<int> activeBlockSize { 512 };
    double currentSampleRate = 44100.0;
    int currentBlockSize = 512;
    uint64_t voiceAgeSeq = 0;
    double modVibratoPhase = 0.0;

    juce::AudioFormatManager formatManager;
    juce::SpinLock stateLock;
    juce::SpinLock msgConfigLock;

    // Background loader & LRU cache
    juce::CriticalSection jobLock;
    std::deque<LoadJob> jobQueue;
    juce::CriticalSection eventLock;
    std::vector<LoadSummary> loadEvents;

    juce::CriticalSection cacheLock;
    std::map<juce::String, juce::File> libraryFiles;
    std::list<LruEntry> lruList;
    std::map<juce::String, std::list<LruEntry>::iterator> lruIndex;
    size_t lruTotalBytes = 0;

    // Fixed ring buffers to move expired shared_ptrs & IIR coeff objects OFF the audio thread
    static constexpr size_t kRetireCapacity = 256;
    std::array<std::shared_ptr<const SampleBufferAsset>, kRetireCapacity> retireQueue;
    size_t retireWriteIdx = 0;

    static constexpr size_t kRetireCoeffCapacity = 128;
    std::array<juce::dsp::IIR::Coefficients<float>::Ptr, kRetireCoeffCapacity> retireCoeffQueue;
    size_t retireCoeffWriteIdx = 0;

    // Lock-free SPSC queue from MessageManager (virtual keyboard / drum pads) to audio thread
    static constexpr int kUiMidiQueueSize = 256;
    juce::AbstractFifo uiMidiFifo { kUiMidiQueueSize };
    std::array<UiMidiEvent, kUiMidiQueueSize> uiMidiBuffer {};
    std::atomic<uint32_t> uiPanicCounter { 0 };

    std::array<ChannelConfig, kNumChannels> configs;
    std::array<AtomicChannelMix, kNumChannels> mixState;
    std::array<AmpEqKey, kNumChannels> msgAmpEqKeys;
    std::array<AmpEqCoeffs, kNumChannels> msgLatestEq;
    std::array<uint32_t, kNumChannels> msgEqVersions {};
    std::array<ChannelPendingMailbox, kNumChannels> channelMailboxes;
    std::array<std::shared_ptr<const LoadedInstrument>, kNumChannels> channelInstruments;
    std::array<std::shared_ptr<const SampleBufferAsset>, kNumDrumPads> drumAssets;

    // Continuous Pad state (lock-free hot parameters)
    std::shared_ptr<const SampleBufferAsset> continuousPadAsset;
    int continuousPadRootKey = 60;
    std::atomic<bool> padEnabledAtomic { false };
    std::atomic<int> padRootMidiAtomic { 60 };
    std::atomic<float> padVolumeAtomic { 0.72f };
    std::atomic<float> padCutoffAtomic { 2400.0f };
    std::atomic<float> padShimmerAtomic { 0.25f };
    std::atomic<int> padToneModeAtomic { 0 };
    float lastAppliedPadCutoff = -1.0f;
    float padEnvGain = 0.0f;
    std::array<PadVoice, 4> padVoices;
    juce::dsp::StateVariableTPTFilter<float> padFilter;
    juce::AudioBuffer<float> padScratch;
    bool padScratchDirty = true;

    std::array<Voice, kMaxVoices> voices;
    std::array<ChannelBusDsp, kNumChannels> channelBuses;
    juce::AudioBuffer<float> drumScratch;
    bool drumScratchDirty = true;
    float drumStealTailL = 0.0f;
    float drumStealTailR = 0.0f;
    float lastDrumGain = 0.0f;
    juce::AudioBuffer<float> fxBusScratch;
    bool fxBusScratchDirty = true;
    PluginHostRack pluginHost;
    juce::dsp::IIR::Filter<float> masterSubHpL, masterSubHpR;
    juce::dsp::IIR::Filter<float> masterLowL, masterLowR;
    juce::dsp::IIR::Filter<float> masterMidL, masterMidR;
    juce::dsp::IIR::Filter<float> masterHighL, masterHighR;
    std::atomic<float> masterEqLowDb { 0.0f };
    std::atomic<float> masterEqMidDb { 0.0f };
    std::atomic<float> masterEqHighDb { 0.0f };
    std::atomic<bool> masterEqDirty { true };
    std::atomic<float> globalBpm { 120.0f };
    juce::dsp::Limiter<float> masterLimiter;

    std::atomic<int> presetGeneration { 1 };
    std::atomic<float> masterVolume { 0.80f };
    std::atomic<bool> masterMuted { false };
    std::atomic<bool> masterBoost { false };
    float lastMasterGain = 0.0f;
    std::atomic<float> drumVolume { 0.80f };
    std::atomic<float> masterPeakL { 0.0f };
    std::atomic<float> masterPeakR { 0.0f };
    std::atomic<float> drumPeakL { 0.0f };
    std::atomic<float> drumPeakR { 0.0f };
    std::atomic<float> padPeakL { 0.0f };
    std::atomic<float> padPeakR { 0.0f };
    std::atomic<float> dspCpuPercent { 0.0f };
    float cpuEma = 0.0f;
    uint32_t lastRamPollMs = 0;
    int cachedRamMb = 0;
};
} // namespace stageon
