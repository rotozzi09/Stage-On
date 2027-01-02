#pragma once

#include <juce_audio_basics/juce_audio_basics.h>
#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_gui_basics/juce_gui_basics.h>

#include <atomic>
#include <cstdint>
#include <memory>
#include <vector>

namespace stageon
{
struct InstalledPluginEntry
{
    juce::String name;
    juce::String format; // "VST3" | "AU"
    juce::String path;
};

struct LoadedPluginInfo
{
    juce::String id;
    juce::String name;
    juce::String manufacturer;
    juce::String format; // "VST3" | "AU"
    juce::String path;
    bool bypassed = false;
    float mix = 1.0f;
    bool hasEditor = false;
};

class PluginHostRack
{
public:
    PluginHostRack();
    ~PluginHostRack();

    void prepare(double sampleRate, int maxBlockSize);
    void release();

    // Real-time safe (uses ScopedTryLock and pre-allocated dry scratch buffer; zero heap allocation).
    void processBus(juce::AudioBuffer<float>& fxBus, int numSamples);

    // Message-thread management API
    std::vector<InstalledPluginEntry> listInstalledPlugins() const;
    LoadedPluginInfo loadPluginFromPath(const juce::String& filePath, juce::String& outError,
                                        const juce::String& initialStateBase64 = {});
    bool removePlugin(const juce::String& id);
    bool setPluginParams(const juce::String& id, bool bypassed, float mix);
    bool openPluginEditor(const juce::String& id, juce::String& outError);
    std::vector<LoadedPluginInfo> getLoadedPlugins() const;
    juce::String serializeStateJson() const;
    bool restoreStateJson(const juce::String& json, juce::String& outError);
    bool hasActivePlugins() const noexcept { return activeCount.load(std::memory_order_relaxed) > 0; }

private:
    class PluginEditorWindow;

    struct HostedSlot
    {
        juce::String id;
        juce::String name;
        juce::String manufacturer;
        juce::String format;
        juce::String path;
        std::unique_ptr<juce::AudioPluginInstance> instance;
        std::unique_ptr<PluginEditorWindow> editorWindow;
        std::atomic<bool> bypassed { false };
        std::atomic<float> mix { 1.0f };
        bool hasEditor = false;
    };

    void updateActiveCountLocked();

    juce::AudioPluginFormatManager formatManager;
    mutable juce::SpinLock audioLock;
    std::vector<std::unique_ptr<HostedSlot>> slots;
    juce::AudioBuffer<float> dryScratch;
    juce::MidiBuffer emptyMidi;

    double currentSampleRate = 48000.0;
    int currentBlockSize = 512;
    int silentBlocks = 0;
    bool rackSleeping = false;
    std::atomic<int> activeCount { 0 };
    std::atomic<uint64_t> idSeq { 1 };
};
} // namespace stageon
