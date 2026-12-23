#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_gui_extra/juce_gui_extra.h>

#include <map>
#include <memory>
#include <optional>

#include "PluginProcessor.h"

class StageOnAudioProcessorEditor final : public juce::AudioProcessorEditor
{
public:
    explicit StageOnAudioProcessorEditor(StageOnAudioProcessor&);
    ~StageOnAudioProcessorEditor() override = default;

    void paint(juce::Graphics&) override;
    void resized() override;

private:
    struct PendingUpload
    {
        juce::String fileName;
        juce::MemoryBlock data;
    };

    juce::WebBrowserComponent::Options buildWebViewOptions();
    std::optional<juce::WebBrowserComponent::Resource> serveZipResource(const juce::String& url);
    static juce::String getMimeTypeForExtension(const juce::String& ext);
    static juce::String summaryToJson(const stageon::LoadSummary& summary,
                                      const juce::String& libraryId = {},
                                      const juce::String& fileName = {},
                                      bool cancelled = false);

    StageOnAudioProcessor& audioProcessor;
    juce::CriticalSection zipLock;
    std::unique_ptr<juce::ZipFile> webUiZip;
    juce::WebBrowserComponent webView;

    std::unique_ptr<juce::FileChooser> activeChooser;
    juce::CriticalSection uploadLock;
    std::map<juce::String, PendingUpload> pendingUploads;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(StageOnAudioProcessorEditor)
};
