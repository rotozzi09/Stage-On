#pragma once

#include <juce_audio_basics/juce_audio_basics.h>
#include <juce_audio_formats/juce_audio_formats.h>

#include <cstdint>
#include <memory>
#include <vector>

namespace stageon
{
struct Sf2PresetInfo
{
    int bank = 0;
    int preset = 0;
    juce::String name;
};

struct SampleBufferAsset
{
    juce::AudioBuffer<float> buffer;
    double sampleRate = 44100.0;
    juce::String fileName;

    size_t memoryBytes() const
    {
        return static_cast<size_t>(buffer.getNumChannels())
             * static_cast<size_t>(buffer.getNumSamples())
             * sizeof(float);
    }
};

struct InstrumentZone
{
    int keyLo = 0;
    int keyHi = 127;
    int velLo = 0;
    int velHi = 127;

    int rootKey = 60;
    float coarseTune = 0.0f;     // semitones
    float fineTune = 0.0f;       // cents
    float scaleTuning = 100.0f;  // cents per semitone

    float gain = 1.0f;           // linear zone gain
    float pan = 0.0f;            // -1..1

    bool loopEnabled = false;
    int loopStart = 0;           // sample frame inside asset->buffer
    int loopEnd = 0;             // sample frame inside asset->buffer

    float delaySec = 0.0f;
    float attackSec = 0.002f;
    float holdSec = 0.0f;
    float decaySec = 0.05f;
    float sustainLevel = 1.0f;   // 0..1
    float releaseSec = 0.22f;

    float filterCutoffHz = -1.0f; // <= 0 means no zone filter

    std::shared_ptr<const SampleBufferAsset> asset;
};

struct LoadedInstrument
{
    juce::String fileName;
    juce::String format;     // "wav", "aiff", "flac", "ogg", "mp3", "sf2", "sf3", "sfz"
    juce::String bankName;
    juce::String presetName;
    int bank = 0;
    int preset = 0;
    bool has24BitExtension = false;
    std::vector<Sf2PresetInfo> availablePresets;
    std::vector<InstrumentZone> zones;
    size_t estimatedBytes = 0;
};

struct InstrumentLoadResult
{
    juce::String status = "failed"; // "loaded" | "failed"
    std::shared_ptr<const LoadedInstrument> instrument;
    juce::String errorMessage;

    bool ok() const { return status == "loaded" && instrument != nullptr && !instrument->zones.empty(); }
};

class SoundFontLoader
{
public:
    static bool isProprietaryNordFormat(const juce::String& extensionLower);
    static bool isSupportedExtension(const juce::String& extensionLower);

    static InstrumentLoadResult loadFromFile(const juce::File& file,
                                             juce::AudioFormatManager& formatManager,
                                             int targetBank = -1,
                                             int targetPreset = -1);

    static InstrumentLoadResult loadFromMemory(const void* data,
                                               size_t sizeBytes,
                                               const juce::String& fileName,
                                               juce::AudioFormatManager& formatManager,
                                               int targetBank = -1,
                                               int targetPreset = -1);
};
} // namespace stageon
