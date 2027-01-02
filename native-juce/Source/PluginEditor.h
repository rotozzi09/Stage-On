#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_gui_extra/juce_gui_extra.h>

#include <atomic>
#include <map>
#include <memory>
#include <optional>

#include "PluginProcessor.h"

class StageOnAudioProcessorEditor final : public juce::AudioProcessorEditor,
                                            private juce::Timer
{
public:
    explicit StageOnAudioProcessorEditor(StageOnAudioProcessor&);
    ~StageOnAudioProcessorEditor() override;

    void paint(juce::Graphics&) override;
    void resized() override;
    void parentHierarchyChanged() override;
    void visibilityChanged() override;
    void mouseUp(const juce::MouseEvent&) override;

private:
    class StageOnWebView;
    friend class StageOnWebView;

    struct PendingUpload
    {
        juce::String fileName;
        juce::MemoryBlock data;
    };

    void timerCallback() override;
    void tryStartWebViewIfReady();
    void initializeWebView();
    void runWindowsWebView2Probe();
    void handleWebPageFinished(const juce::String& url);
    bool handleWebPageNetworkError(const juce::String& errorInfo);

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
    std::unique_ptr<StageOnWebView> webView;

    bool webViewStartAttempted = false;
    bool webViewSupported = true;
    bool webViewCreated = false;
    std::atomic<bool> servedIndex { false };
    std::atomic<bool> pageLoaded { false };
    std::atomic<bool> uiMounted { false };
    bool diagnosticActive = false;
    bool probeRan = false;
    bool softwareMode = false;
    bool triedSoftwareFallback = false;
    int watchdogTicks = 0;
    int zipEntryCount = 0;
    std::atomic<int> assetsServedCount { 0 };
    juce::String lastRequestedUrl;
    juce::String networkError;
    juce::String resolvedWebViewDataDir;
    juce::String webViewRuntimeVersion;
    juce::String webViewProbeResult;

    juce::Rectangle<int> retryButtonBounds;
    juce::Rectangle<int> safeModeButtonBounds;
    juce::Rectangle<int> downloadButtonBounds;
    juce::Rectangle<int> forceShowButtonBounds;

    std::unique_ptr<juce::FileChooser> activeChooser;
    juce::CriticalSection uploadLock;
    std::map<juce::String, PendingUpload> pendingUploads;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(StageOnAudioProcessorEditor)
};
