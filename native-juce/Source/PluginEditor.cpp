#include "PluginEditor.h"
#include "BinaryData.h"
#include "StandaloneAudioHooks.h"

#include <cstddef>
#include <cstring>
#include <vector>

namespace
{
std::unique_ptr<juce::ZipFile> openEmbeddedWebUiZip()
{
    auto stream = std::make_unique<juce::MemoryInputStream>(
        BinaryData::webui_zip,
        static_cast<size_t>(BinaryData::webui_zipSize),
        false);
    return std::make_unique<juce::ZipFile>(std::move(stream));
}
} // namespace

StageOnAudioProcessorEditor::StageOnAudioProcessorEditor(StageOnAudioProcessor& p)
    : AudioProcessorEditor(&p),
      audioProcessor(p),
      webUiZip(openEmbeddedWebUiZip()),
      webView(buildWebViewOptions())
{
    const bool isStandalone = StageOnStandaloneHooks::isStandaloneAvailable();

    int initialWidth = 1280;
    int initialHeight = 760;

    if (const auto* display = juce::Desktop::getInstance().getDisplays().getPrimaryDisplay())
    {
        const auto userArea = display->userArea;
        const int maxInitialW = juce::jmax(640, static_cast<int>(userArea.getWidth() * 0.86));
        const int maxInitialH = juce::jmax(420, static_cast<int>(userArea.getHeight() * 0.84));
        initialWidth = juce::jmin(1360, maxInitialW);
        initialHeight = juce::jmin(780, maxInitialH);
    }

    setResizable(true, !isStandalone);
    setResizeLimits(640, 420, 4096, 2560);
    setSize(initialWidth, initialHeight);

    addAndMakeVisible(webView);
    webView.setBounds(getLocalBounds());
    webView.goToURL(juce::WebBrowserComponent::getResourceProviderRoot());

    if (isStandalone)
    {
        juce::Component::SafePointer<StageOnAudioProcessorEditor> safeThis(this);
        juce::MessageManager::callAsync([safeThis, initialWidth, initialHeight]()
        {
            if (safeThis == nullptr)
                return;

            if (auto* topWin = dynamic_cast<juce::DocumentWindow*>(safeThis->getTopLevelComponent()))
            {
#if JUCE_MAC
                const bool buttonsOnLeft = true;
#else
                const bool buttonsOnLeft = false;
#endif
                topWin->setFullScreen(false);
                topWin->setResizable(true, false);
                topWin->setResizeLimits(640, 420, 4096, 2560);
                topWin->setTitleBarButtonsRequired(juce::DocumentWindow::allButtons, buttonsOnLeft);

                if (const auto* display = juce::Desktop::getInstance().getDisplays().getPrimaryDisplay())
                {
                    const auto userArea = display->userArea;
                    const auto bounds = topWin->getBounds();
                    const bool fillsOrOverflows =
                        bounds.getWidth() >= userArea.getWidth() - 8
                        || bounds.getHeight() >= userArea.getHeight() - 8
                        || !userArea.contains(bounds);

                    if (fillsOrOverflows)
                        topWin->centreWithSize(initialWidth, initialHeight);
                }
            }
        });
    }
}

juce::WebBrowserComponent::Options StageOnAudioProcessorEditor::buildWebViewOptions()
{
    auto opts = juce::WebBrowserComponent::Options{}
        .withKeepPageLoadedWhenBrowserIsHidden()
        .withNativeIntegrationEnabled()
        .withResourceProvider([this](const juce::String& url)
        {
            return serveZipResource(url);
        })
        .withNativeFunction("stageon_getAudioState",
            [](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                complete(StageOnStandaloneHooks::getAudioDeviceStateJson());
            })
        .withNativeFunction("stageon_openAudioSettings",
            [](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                StageOnStandaloneHooks::showAudioSettings();
                complete(StageOnStandaloneHooks::isStandaloneAvailable());
            })
        .withNativeFunction("stageon_beginPresetTransition",
            [this](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                audioProcessor.getSampleEngine().beginPresetTransition();
                complete(true);
            })
        .withNativeFunction("stageon_noteOn",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 2)
                {
                    const int ch = static_cast<int>(args[0]);
                    const int note = static_cast<int>(args[1]);
                    const float vel = args.size() >= 3 ? static_cast<float>(args[2]) : 0.85f;
                    audioProcessor.getSampleEngine().noteOnChannel(ch, note, vel);
                }
                complete(true);
            })
        .withNativeFunction("stageon_noteOff",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 2)
                {
                    const int ch = static_cast<int>(args[0]);
                    const int note = static_cast<int>(args[1]);
                    audioProcessor.getSampleEngine().noteOffChannel(ch, note);
                }
                complete(true);
            })
        .withNativeFunction("stageon_panic",
            [this](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                audioProcessor.getSampleEngine().panic();
                complete(true);
            })
        .withNativeFunction("stageon_saveUiState",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 1)
                    audioProcessor.setSerializedUiState(args[0].toString());
                complete(true);
            });

#if JUCE_WINDOWS
    opts = opts
        .withBackend(juce::WebBrowserComponent::Options::Backend::webview2)
        .withWinWebView2Options(
            juce::WebBrowserComponent::Options::WinWebView2{}
                .withUserDataFolder(
                    juce::File::getSpecialLocation(juce::File::tempDirectory)
                        .getChildFile("StageOnWebView2"))
                .withBuiltInErrorPageDisabled()
                .withStatusBarDisabled()
                .withBackgroundColour(juce::Colour(0xff050b16)));
#endif

    return opts;
}

juce::String StageOnAudioProcessorEditor::getMimeTypeForExtension(const juce::String& ext)
{
    const auto lower = ext.toLowerCase();
    if (lower == "html" || lower == "htm") return "text/html; charset=utf-8";
    if (lower == "js" || lower == "mjs")   return "application/javascript; charset=utf-8";
    if (lower == "css")                    return "text/css; charset=utf-8";
    if (lower == "svg")                    return "image/svg+xml";
    if (lower == "png")                    return "image/png";
    if (lower == "jpg" || lower == "jpeg") return "image/jpeg";
    if (lower == "webp")                   return "image/webp";
    if (lower == "json")                   return "application/json; charset=utf-8";
    if (lower == "woff2")                  return "font/woff2";
    if (lower == "woff")                   return "font/woff";
    if (lower == "wasm")                   return "application/wasm";
    if (lower == "wav")                    return "audio/wav";
    return "application/octet-stream";
}

std::optional<juce::WebBrowserComponent::Resource> StageOnAudioProcessorEditor::serveZipResource(
    const juce::String& url)
{
    const juce::ScopedLock lock(zipLock);
    if (webUiZip == nullptr)
        return std::nullopt;

    auto cleanPath = url.upToFirstOccurrenceOf("?", false, false)
                        .upToFirstOccurrenceOf("#", false, false)
                        .replaceCharacter('\\', '/')
                        .trimCharactersAtStart("/");

    if (cleanPath.isEmpty())
        cleanPath = "index.html";

    auto findEntry = [this](const juce::String& candidate) -> int
    {
        for (int i = 0; i < webUiZip->getNumEntries(); ++i)
        {
            if (const auto* entry = webUiZip->getEntry(i))
            {
                const auto entryPath = entry->filename.replaceCharacter('\\', '/').trimCharactersAtStart("/");
                if (entryPath.equalsIgnoreCase(candidate))
                    return i;
            }
        }
        return -1;
    };

    int entryIndex = findEntry(cleanPath);
    if (entryIndex < 0 && !cleanPath.contains("."))
    {
        cleanPath = "index.html";
        entryIndex = findEntry(cleanPath);
    }

    if (entryIndex < 0)
        return std::nullopt;

    std::unique_ptr<juce::InputStream> stream(webUiZip->createStreamForEntry(entryIndex));
    if (stream == nullptr)
        return std::nullopt;

    juce::MemoryBlock mb;
    stream->readIntoMemoryBlock(mb);

    std::vector<std::byte> bytes(mb.getSize());
    if (!bytes.empty())
        std::memcpy(bytes.data(), mb.getData(), bytes.size());

    const auto ext = cleanPath.fromLastOccurrenceOf(".", false, false);
    return juce::WebBrowserComponent::Resource { std::move(bytes), getMimeTypeForExtension(ext) };
}

void StageOnAudioProcessorEditor::paint(juce::Graphics& g)
{
    g.fillAll(juce::Colour(0xff050b16));
}

void StageOnAudioProcessorEditor::resized()
{
    webView.setBounds(getLocalBounds());
}
