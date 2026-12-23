#pragma once

#include <juce_audio_basics/juce_audio_basics.h>
#include <juce_audio_formats/juce_audio_formats.h>
#include <juce_dsp/juce_dsp.h>

#include <array>
#include <atomic>
#include <memory>
#include <vector>

namespace stageon
{
struct SampleBufferAsset
{
    juce::AudioBuffer<float> buffer;
    double sampleRate = 44100.0;
    juce::String fileName;
};

struct ChannelConfig
{
    bool power = true;
    bool mute = false;
    bool solo = false;
    float volume = 0.72f;
    float pan = 0.0f;
    float cutoffHz = 12000.0f;
    float resonance = 1.0f;
    int midiChannel = 0; // 0 = Omni, 1..16
    int splitLo = 21;
    int splitHi = 108;
    int octave = 0;
    int transpose = 0;
    bool fxEnabled = true;
    float reverbWet = 0.0f;
    float delayWet = 0.0f;
    float delayMs = 350.0f;
    float delayFeedback = 0.32f;
    bool delayPingPong = true;
    float compAmount = 0.0f;
    bool compFast = false;
    float drive = 0.0f;
    float chorusWet = 0.0f;
};

class SampleEngine
{
public:
    static constexpr int kNumChannels = 7;
    static constexpr int kNumDrumPads = 16;
    static constexpr int kMaxVoices = 64;

    SampleEngine();

    void prepare(double sampleRate, int maxBlockSize);
    void release();

    bool loadChannelAudioFile(int channelIndex, const juce::File& file);
    void clearChannelAudio(int channelIndex);

    bool loadDrumPadAudioFile(int padIndex, const juce::File& file);
    void clearDrumPadAudio(int padIndex);

    bool loadContinuousPadAudioFile(const juce::File& file);
    void clearContinuousPadAudio();

    void setChannelConfig(int channelIndex, const ChannelConfig& cfg);
    void setMasterVolume(float volume);
    void setMasterMuted(bool muted);
    void setDrumVolume(float volume);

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

private:
    struct Voice
    {
        bool active = false;
        bool releasing = false;
        bool isDrum = false;
        int channelIndex = 0;
        int generation = 0;
        int midiNote = 60;
        double position = 0.0;
        double increment = 1.0;
        float velocityGain = 1.0f;
        float envGain = 0.0f;
        float releaseStep = 0.0001f;
        std::shared_ptr<const SampleBufferAsset> asset;
    };

    struct ChannelBusDsp
    {
        juce::dsp::StateVariableTPTFilter<float> filter;
        juce::dsp::Compressor<float> compressor;
        juce::dsp::Chorus<float> chorus;
        juce::dsp::Reverb reverb;
        juce::dsp::DelayLine<float, juce::dsp::DelayLineInterpolationTypes::Linear> delayL { 96000 };
        juce::dsp::DelayLine<float, juce::dsp::DelayLineInterpolationTypes::Linear> delayR { 96000 };
        juce::AudioBuffer<float> scratch;
        std::atomic<float> peakL { 0.0f };
        std::atomic<float> peakR { 0.0f };
    };

    std::shared_ptr<const SampleBufferAsset> decodeFileToAsset(const juce::File& file);
    void applyChannelDspParams(int ch);

    double currentSampleRate = 44100.0;
    int currentBlockSize = 512;

    juce::AudioFormatManager formatManager;
    juce::SpinLock stateLock;

    std::array<ChannelConfig, kNumChannels> configs;
    std::array<std::shared_ptr<const SampleBufferAsset>, kNumChannels> channelAssets;
    std::array<std::shared_ptr<const SampleBufferAsset>, kNumDrumPads> drumAssets;
    std::shared_ptr<const SampleBufferAsset> continuousPadAsset;

    std::array<Voice, kMaxVoices> voices;
    std::array<ChannelBusDsp, kNumChannels> channelBuses;
    juce::AudioBuffer<float> drumScratch;
    juce::dsp::Limiter<float> masterLimiter;

    std::atomic<int> presetGeneration { 1 };
    std::atomic<float> masterVolume { 0.85f };
    std::atomic<bool> masterMuted { false };
    std::atomic<float> drumVolume { 0.85f };
    std::atomic<float> masterPeakL { 0.0f };
    std::atomic<float> masterPeakR { 0.0f };
};
} // namespace stageon
