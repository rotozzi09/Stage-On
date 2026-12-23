#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_gui_extra/juce_gui_extra.h>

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
    juce::WebBrowserComponent::Options buildWebViewOptions();
    std::optional<juce::WebBrowserComponent::Resource> serveZipResource(const juce::String& url);
    static juce::String getMimeTypeForExtension(const juce::String& ext);

    StageOnAudioProcessor& audioProcessor;
    juce::CriticalSection zipLock;
    std::unique_ptr<juce::ZipFile> webUiZip;
    juce::WebBrowserComponent webView;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(StageOnAudioProcessorEditor)
};
