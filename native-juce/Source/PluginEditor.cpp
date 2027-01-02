#include "PluginEditor.h"
#include "BinaryData.h"
#include "StandaloneAudioHooks.h"

#include <algorithm>
#include <atomic>
#include <cstddef>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <string>
#include <vector>

#if JUCE_WINDOWS && defined(STAGEON_HAS_WEBVIEW2_HEADER) && STAGEON_HAS_WEBVIEW2_HEADER
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <objbase.h>
#include <WebView2.h>
#endif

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

bool getBoolProp(const juce::var& obj, const char* key, bool fallback)
{
    if (auto* d = obj.getDynamicObject())
    {
        const auto& v = d->getProperty(key);
        if (!v.isVoid())
            return static_cast<bool>(v);
    }
    return fallback;
}

float getFloatProp(const juce::var& obj, const char* key, float fallback)
{
    if (auto* d = obj.getDynamicObject())
    {
        const auto& v = d->getProperty(key);
        if (!v.isVoid())
            return static_cast<float>(v);
    }
    return fallback;
}

int getIntProp(const juce::var& obj, const char* key, int fallback)
{
    if (auto* d = obj.getDynamicObject())
    {
        const auto& v = d->getProperty(key);
        if (!v.isVoid())
            return static_cast<int>(v);
    }
    return fallback;
}

juce::String getStringProp(const juce::var& obj, const char* key, const juce::String& fallback)
{
    if (auto* d = obj.getDynamicObject())
    {
        const auto& v = d->getProperty(key);
        if (v.isString())
            return v.toString();
    }
    return fallback;
}

int parseMod1Type(const juce::String& s)
{
    if (s == "rm")   return 0;
    if (s == "trem") return 1;
    if (s == "apan") return 2;
    if (s == "awah") return 3;
    if (s == "wah")  return 4;
    if (s == "pump") return 5;
    return 1;
}

int parseAmpModel(const juce::String& s)
{
    if (s == "small")  return 0;
    if (s == "jc")     return 1;
    if (s == "twin")   return 2;
    if (s == "rotary") return 3;
    if (s == "lp")     return 4;
    if (s == "hp")     return 5;
    return 0;
}

int parseMod2Type(const juce::String& s)
{
    if (s == "chor")  return 0;
    if (s == "flang") return 1;
    if (s == "phas")  return 2;
    if (s == "vibe")  return 3;
    if (s == "ens")   return 4;
    if (s == "spin")  return 5;
    return 0;
}

int parseReverbType(const juce::String& s)
{
    if (s == "room")   return 0;
    if (s == "booth")  return 1;
    if (s == "spring") return 2;
    if (s == "stage")  return 3;
    if (s == "hall")   return 4;
    if (s == "cath")   return 5;
    return 4;
}

juce::var summaryToVar(const stageon::LoadSummary& summary,
                       const juce::String& libraryIdOverride = {},
                       const juce::String& fileNameOverride = {},
                       bool cancelled = false,
                       const juce::String& nativePath = {})
{
    auto* obj = new juce::DynamicObject();
    obj->setProperty("cancelled", cancelled);
    obj->setProperty("ok", summary.ok);
    obj->setProperty("status", cancelled ? "cancelled" : summary.status);
    obj->setProperty("target", summary.target);
    obj->setProperty("targetIndex", summary.targetIndex);
    obj->setProperty("format", summary.format);
    obj->setProperty("bankName", summary.bankName);
    obj->setProperty("presetName", summary.presetName);
    obj->setProperty("bank", summary.bank);
    obj->setProperty("preset", summary.preset);
    obj->setProperty("has24Bit", summary.has24Bit);
    obj->setProperty("zoneCount", summary.zoneCount);
    obj->setProperty("error", summary.error);

    const auto libId = libraryIdOverride.isNotEmpty() ? libraryIdOverride : summary.libraryId;
    if (libId.isNotEmpty())
        obj->setProperty("id", libId);

    const auto fName = fileNameOverride.isNotEmpty() ? fileNameOverride : summary.fileName;
    if (fName.isNotEmpty())
        obj->setProperty("fileName", fName);

    if (nativePath.isNotEmpty())
        obj->setProperty("nativePath", nativePath);

    if (!summary.availablePresets.empty())
    {
        juce::Array<juce::var> presetArr;
        for (const auto& p : summary.availablePresets)
        {
            auto* pObj = new juce::DynamicObject();
            pObj->setProperty("bank", p.bank);
            pObj->setProperty("preset", p.preset);
            pObj->setProperty("name", p.name);
            presetArr.add(juce::var(pObj));
        }
        obj->setProperty("availablePresets", presetArr);
    }

    return juce::var(obj);
}
#if JUCE_WINDOWS && defined(STAGEON_HAS_WEBVIEW2_HEADER) && STAGEON_HAS_WEBVIEW2_HEADER
class WebView2CtrlProbeHandler final : public ICoreWebView2CreateCoreWebView2ControllerCompletedHandler
{
public:
    WebView2CtrlProbeHandler(HRESULT envHrIn, bool hasEnvIn, std::function<void(HRESULT, bool, HRESULT)> cb)
        : envHr(envHrIn), hasEnv(hasEnvIn), callback(std::move(cb))
    {
    }

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppvObject) override
    {
        if (ppvObject == nullptr)
            return E_POINTER;
        if (IsEqualIID(riid, __uuidof(IUnknown)) || IsEqualIID(riid, __uuidof(ICoreWebView2CreateCoreWebView2ControllerCompletedHandler)))
        {
            *ppvObject = static_cast<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler*>(this);
            AddRef();
            return S_OK;
        }
        *ppvObject = nullptr;
        return E_NOINTERFACE;
    }

    ULONG STDMETHODCALLTYPE AddRef() override { return static_cast<ULONG>(++refCount); }

    ULONG STDMETHODCALLTYPE Release() override
    {
        const auto next = --refCount;
        if (next == 0)
            delete this;
        return static_cast<ULONG>(next);
    }

    HRESULT STDMETHODCALLTYPE Invoke(HRESULT ctrlHr, ICoreWebView2Controller* controller) override
    {
        if (controller != nullptr)
            controller->Close();
        if (callback)
            callback(envHr, hasEnv, ctrlHr);
        return S_OK;
    }

private:
    std::atomic<ULONG> refCount { 1 };
    HRESULT envHr = S_OK;
    bool hasEnv = false;
    std::function<void(HRESULT, bool, HRESULT)> callback;
};

class WebView2EnvProbeHandler final : public ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler
{
public:
    WebView2EnvProbeHandler(HWND hwnd, std::function<void(HRESULT, bool, HRESULT)> cb)
        : hostHwnd(hwnd), callback(std::move(cb))
    {
    }

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppvObject) override
    {
        if (ppvObject == nullptr)
            return E_POINTER;
        if (IsEqualIID(riid, __uuidof(IUnknown)) || IsEqualIID(riid, __uuidof(ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler)))
        {
            *ppvObject = static_cast<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler*>(this);
            AddRef();
            return S_OK;
        }
        *ppvObject = nullptr;
        return E_NOINTERFACE;
    }

    ULONG STDMETHODCALLTYPE AddRef() override { return static_cast<ULONG>(++refCount); }

    ULONG STDMETHODCALLTYPE Release() override
    {
        const auto next = --refCount;
        if (next == 0)
            delete this;
        return static_cast<ULONG>(next);
    }

    HRESULT STDMETHODCALLTYPE Invoke(HRESULT envHr, ICoreWebView2Environment* env) override
    {
        const bool hasEnv = (env != nullptr);
        if (SUCCEEDED(envHr) && hasEnv && hostHwnd != nullptr)
        {
            auto* ctrlHandler = new WebView2CtrlProbeHandler(envHr, true, callback);
            const HRESULT callHr = env->CreateCoreWebView2Controller(hostHwnd, ctrlHandler);
            ctrlHandler->Release();
            if (SUCCEEDED(callHr))
                return S_OK;
            if (callback)
                callback(envHr, true, callHr);
            return S_OK;
        }

        if (callback)
            callback(envHr, hasEnv, S_FALSE);
        return S_OK;
    }

private:
    std::atomic<ULONG> refCount { 1 };
    HWND hostHwnd = nullptr;
    std::function<void(HRESULT, bool, HRESULT)> callback;
};
#endif
} // namespace

class StageOnAudioProcessorEditor::StageOnWebView final : public juce::WebBrowserComponent
{
public:
    StageOnWebView(StageOnAudioProcessorEditor& ownerRef, const Options& options)
        : juce::WebBrowserComponent(options),
          owner(ownerRef)
    {
    }

    void pageFinishedLoading(const juce::String& url) override
    {
        owner.handleWebPageFinished(url);
    }

    bool pageLoadHadNetworkError(const juce::String& errorInfo) override
    {
        return owner.handleWebPageNetworkError(errorInfo);
    }

private:
    StageOnAudioProcessorEditor& owner;
    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(StageOnWebView)
};

StageOnAudioProcessorEditor::StageOnAudioProcessorEditor(StageOnAudioProcessor& p)
    : AudioProcessorEditor(&p),
      audioProcessor(p),
      webUiZip(openEmbeddedWebUiZip())
{
    if (webUiZip != nullptr)
        zipEntryCount = webUiZip->getNumEntries();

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

    initializeWebView();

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

juce::String StageOnAudioProcessorEditor::summaryToJson(const stageon::LoadSummary& summary,
                                                        const juce::String& libraryId,
                                                        const juce::String& fileName,
                                                        bool cancelled)
{
    return juce::JSON::toString(summaryToVar(summary, libraryId, fileName, cancelled), true);
}

StageOnAudioProcessorEditor::~StageOnAudioProcessorEditor()
{
    stopTimer();
    webView.reset();
}

void StageOnAudioProcessorEditor::tryStartWebViewIfReady()
{
    if (webViewStartAttempted)
        return;

    if (!isShowing() || getPeer() == nullptr || getWidth() <= 0 || getHeight() <= 0)
        return;

    webViewStartAttempted = true;
    initializeWebView();
}

void StageOnAudioProcessorEditor::initializeWebView()
{
    stopTimer();
    webView.reset();
    webViewStartAttempted = true;
    webViewCreated = false;
    servedIndex = false;
    pageLoaded = false;
    uiMounted = false;
    diagnosticActive = false;
    watchdogTicks = 0;
    assetsServedCount = 0;
    networkError.clear();

#if JUCE_WINDOWS
    _putenv_s("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "FF050B16");
    if (softwareMode)
    {
        _putenv_s("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                  "--disable-gpu --disable-gpu-compositing --disable-gpu-sandbox "
                  "--no-proxy-server --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,Translate "
                  "--disable-background-timer-throttling --disable-renderer-backgrounding");
    }
    else
    {
        _putenv_s("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                  "--disable-gpu-sandbox --no-proxy-server "
                  "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,Translate "
                  "--disable-background-timer-throttling --disable-renderer-backgrounding");
    }

    const auto exeFile = juce::File::getSpecialLocation(juce::File::currentExecutableFile);
    if (exeFile.existsAsFile())
    {
        const auto strayDir = exeFile.getParentDirectory().getChildFile(exeFile.getFileName() + ".WebView2");
        if (strayDir.isDirectory())
            strayDir.deleteRecursively();
    }

#if defined(STAGEON_HAS_WEBVIEW2_HEADER) && STAGEON_HAS_WEBVIEW2_HEADER
    {
        LPWSTR verStr = nullptr;
        const HRESULT verHr = ::GetAvailableCoreWebView2BrowserVersionString(nullptr, &verStr);
        if (SUCCEEDED(verHr) && verStr != nullptr)
        {
            webViewRuntimeVersion = juce::String(verStr);
            ::CoTaskMemFree(verStr);
        }
        else
        {
            webViewRuntimeVersion = "erro 0x" + juce::String::toHexString(static_cast<juce::int64>(static_cast<juce::uint32>(verHr))).toUpperCase();
        }
    }
#endif
#endif

    auto opts = buildWebViewOptions();
    webViewSupported = juce::WebBrowserComponent::areOptionsSupported(opts);

    if (!webViewSupported)
    {
        diagnosticActive = true;
        networkError = "Microsoft Edge WebView2 Runtime nao detectado ou indisponivel neste sistema Windows.";
        runWindowsWebView2Probe();
        repaint();
        return;
    }

    webView = std::make_unique<StageOnWebView>(*this, opts);
    webViewCreated = (webView != nullptr);

    if (!webViewCreated)
    {
        diagnosticActive = true;
        networkError = "Falha ao instanciar WebBrowserComponent.";
        runWindowsWebView2Probe();
        repaint();
        return;
    }

    addAndMakeVisible(*webView);
    webView->setBounds(getLocalBounds());

    juce::Component::SafePointer<StageOnAudioProcessorEditor> safeEditor(this);
    juce::MessageManager::callAsync([safeEditor]()
    {
        if (safeEditor == nullptr || safeEditor->webView == nullptr)
            return;
        safeEditor->webView->setBounds(safeEditor->getLocalBounds());
        safeEditor->webView->goToURL(juce::WebBrowserComponent::getResourceProviderRoot());
    });

    startTimer(1500);
}

void StageOnAudioProcessorEditor::runWindowsWebView2Probe()
{
    if (probeRan)
        return;
    probeRan = true;

#if JUCE_WINDOWS && defined(STAGEON_HAS_WEBVIEW2_HEADER) && STAGEON_HAS_WEBVIEW2_HEADER
    webViewProbeResult = "Probe iniciada...";
    juce::Component::SafePointer<StageOnAudioProcessorEditor> safeEditor(this);

    // Always use an isolated probe folder so we never contend on the live WebView2 profile lock.
    juce::File probeDir;
    if (resolvedWebViewDataDir.isNotEmpty())
        probeDir = juce::File(resolvedWebViewDataDir).getSiblingFile("WebView2_Probe");
    else
        probeDir = juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("StageOnWebView2_Probe");

    probeDir.createDirectory();
    const std::wstring wideDir(probeDir.getFullPathName().toWideCharPointer());

    if (wideDir.empty())
    {
        webViewProbeResult = "Pasta de probe nao definida";
        return;
    }

    const HWND hostHwnd = (getPeer() != nullptr) ? static_cast<HWND>(getPeer()->getNativeHandle()) : nullptr;
    auto* handler = new WebView2EnvProbeHandler(hostHwnd, [safeEditor](HRESULT envHr, bool hasEnv, HRESULT ctrlHr)
    {
        juce::MessageManager::callAsync([safeEditor, envHr, hasEnv, ctrlHr]()
        {
            if (safeEditor == nullptr)
                return;
            safeEditor->webViewProbeResult =
                "Env=0x" + juce::String::toHexString(static_cast<juce::int64>(static_cast<juce::uint32>(envHr))).toUpperCase()
                + " (" + (hasEnv ? "OK" : "NULL") + ")"
                + " | Ctrl=0x" + juce::String::toHexString(static_cast<juce::int64>(static_cast<juce::uint32>(ctrlHr))).toUpperCase();
            safeEditor->repaint();
        });
    });

    const HRESULT startHr = ::CreateCoreWebView2EnvironmentWithOptions(
        nullptr,
        wideDir.c_str(),
        nullptr,
        handler);
    handler->Release();

    if (FAILED(startHr))
    {
        webViewProbeResult = "CreateEnv falhou: 0x"
            + juce::String::toHexString(static_cast<juce::int64>(static_cast<juce::uint32>(startHr))).toUpperCase();
    }
#else
    if (webViewRuntimeVersion.isEmpty())
        webViewRuntimeVersion = "N/A";
    webViewProbeResult = "Header WebView2 nao disponivel para probe";
#endif
}

void StageOnAudioProcessorEditor::timerCallback()
{
    if (!webViewStartAttempted)
    {
        tryStartWebViewIfReady();
        return;
    }

    if (uiMounted.load(std::memory_order_acquire))
    {
        stopTimer();
        diagnosticActive = false;
        if (webView != nullptr && !webView->isVisible())
            webView->setVisible(true);
        repaint();
        return;
    }

    // Do not penalize WebView2 before the native window peer exists and is visible.
    if (!isShowing() || getPeer() == nullptr)
        return;

    ++watchdogTicks;

    if (servedIndex.load(std::memory_order_acquire) || pageLoaded.load(std::memory_order_acquire))
    {
        // Internal web assets are loading/loaded cleanly; keep browser visible
        if (webView != nullptr && !webView->isVisible())
            webView->setVisible(true);
        if (watchdogTicks >= 20) // After 30 seconds, stop the timer
            stopTimer();
        return;
    }

    // If normal GPU-accelerated Edge WebView2 stalls before serving index.html (12s after peer ready),
    // automatically retry once in Safe (CPU / no-GPU) mode with an isolated profile.
    if (!servedIndex.load(std::memory_order_acquire) && !softwareMode && !triedSoftwareFallback && watchdogTicks >= 8)
    {
        triedSoftwareFallback = true;
        softwareMode = true;
        probeRan = false;
        initializeWebView();
        return;
    }

    if (!servedIndex.load(std::memory_order_acquire) && watchdogTicks >= 16)
    {
        stopTimer();
        diagnosticActive = true;
        if (networkError.isEmpty())
            networkError = "O Edge WebView2 travou antes de carregar a interface (mesmo em modo sem GPU).";
        webView.reset();
        webViewCreated = false;
        runWindowsWebView2Probe();
        repaint();
    }
}

void StageOnAudioProcessorEditor::handleWebPageFinished(const juce::String& url)
{
    pageLoaded.store(true, std::memory_order_release);
    {
        const juce::ScopedLock lock(zipLock);
        lastRequestedUrl = url;
    }
    if (networkError.isEmpty() && servedIndex.load(std::memory_order_acquire))
    {
        diagnosticActive = false;
        if (webView != nullptr && !webView->isVisible())
            webView->setVisible(true);
        repaint();
    }
}

bool StageOnAudioProcessorEditor::handleWebPageNetworkError(const juce::String& errorInfo)
{
    networkError = errorInfo.isNotEmpty() ? errorInfo : "Erro de navegacao ao carregar interface local.";
    diagnosticActive = true;
    stopTimer();
    runWindowsWebView2Probe();
    if (webView != nullptr)
        webView->setVisible(false);
    repaint();
    return false;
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
        .withNativeFunction("stageon_isNative",
            [](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                complete(true);
            })
        .withNativeFunction("stageon_uiReady",
            [this](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                uiMounted = true;
                diagnosticActive = false;
                stopTimer();
                if (webView != nullptr && !webView->isVisible())
                    webView->setVisible(true);
                repaint();
                complete(true);
            })
        .withNativeFunction("stageon_getAudioState",
            [](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (StageOnStandaloneHooks::isStandaloneAvailable())
                {
                    complete(StageOnStandaloneHooks::getAudioDeviceStateJson());
                    return;
                }
                auto* obj = new juce::DynamicObject();
                obj->setProperty("isStandalone", false);
                juce::Array<juce::var> midiInputsArr;
                for (const auto& info : juce::MidiInput::getAvailableDevices())
                {
                    auto* mObj = new juce::DynamicObject();
                    mObj->setProperty("id", info.identifier);
                    mObj->setProperty("name", info.name);
                    mObj->setProperty("enabled", true);
                    midiInputsArr.add(juce::var(mObj));
                }
                obj->setProperty("midiInputs", midiInputsArr);
                complete(juce::JSON::toString(juce::var(obj)));
            })
        .withNativeFunction("stageon_setAudioSettings",
            [](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                const auto json = args.size() >= 1
                    ? (args[0].isString() ? args[0].toString() : juce::JSON::toString(args[0]))
                    : juce::String("{}");
                complete(StageOnStandaloneHooks::setAudioDeviceSettings(json));
            })
        .withNativeFunction("stageon_openAudioSettings",
            [](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                StageOnStandaloneHooks::showAudioSettings();
                complete(StageOnStandaloneHooks::isStandaloneAvailable());
            })
        .withNativeFunction("stageon_openAudioControlPanel",
            [](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                complete(StageOnStandaloneHooks::openControlPanel());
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
        .withNativeFunction("stageon_clearChannel",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 1)
                    audioProcessor.getSampleEngine().clearChannelAudio(static_cast<int>(args[0]));
                complete(true);
            })
        .withNativeFunction("stageon_clearDrumPad",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 1)
                    audioProcessor.getSampleEngine().clearDrumPadAudio(static_cast<int>(args[0]));
                complete(true);
            })
        .withNativeFunction("stageon_clearPad",
            [this](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                audioProcessor.getSampleEngine().clearContinuousPadAudio();
                complete(true);
            })
        .withNativeFunction("stageon_setChannelParams",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 2)
                {
                    const int ch = static_cast<int>(args[0]);
                    const juce::var parsed = args[1].isString() ? juce::JSON::parse(args[1].toString()) : args[1];
                    stageon::ChannelConfig cfg;
                    cfg.power = getBoolProp(parsed, "power", true);
                    cfg.mute = getBoolProp(parsed, "mute", false);
                    cfg.solo = getBoolProp(parsed, "solo", false);
                    cfg.volume = getFloatProp(parsed, "volume", 0.76f);
                    cfg.pan = getFloatProp(parsed, "pan", 0.0f);
                    cfg.cutoffHz = getFloatProp(parsed, "cutoffHz", 12000.0f);
                    cfg.resonance = getFloatProp(parsed, "resonance", 1.0f);
                    cfg.midiChannel = getIntProp(parsed, "midiChannel", 0);
                    cfg.splitLo = getIntProp(parsed, "splitLo", 12);
                    cfg.splitHi = getIntProp(parsed, "splitHi", 96);
                    cfg.octave = getIntProp(parsed, "octave", 0);
                    cfg.plusOctave = getBoolProp(parsed, "plusOctave", false);
                    cfg.plusOctaveShift = juce::jlimit(-3, 3, getIntProp(parsed, "plusOctaveShift", 1));
                    cfg.transpose = getIntProp(parsed, "transpose", 0);
                    cfg.fxEnabled = getBoolProp(parsed, "fxEnabled", true);
                    cfg.mod1Type = parseMod1Type(getStringProp(parsed, "mod1Type", "trem"));
                    cfg.mod1Rate = getFloatProp(parsed, "mod1Rate", 0.2f);
                    cfg.mod1Amount = getFloatProp(parsed, "mod1Amount", 0.0f);
                    cfg.ampModel = parseAmpModel(getStringProp(parsed, "ampModel", "small"));
                    cfg.drive = getFloatProp(parsed, "drive", 0.0f);
                    cfg.ampBass = getFloatProp(parsed, "ampBass", 0.5f);
                    cfg.ampMid = getFloatProp(parsed, "ampMid", 0.5f);
                    cfg.ampTreble = getFloatProp(parsed, "ampTreble", 0.5f);
                    cfg.ampMidFreq = getFloatProp(parsed, "ampMidFreq", 0.5f);
                    cfg.delayWet = getFloatProp(parsed, "delayWet", 0.0f);
                    cfg.delayMs = getFloatProp(parsed, "delayMs", 350.0f);
                    cfg.delayFeedback = getFloatProp(parsed, "delayFeedback", 0.32f);
                    cfg.delayPingPong = getBoolProp(parsed, "delayPingPong", true);
                    cfg.delayFilter = getFloatProp(parsed, "delayFilter", 0.0f);
                    cfg.delayAnalog = getFloatProp(parsed, "delayAnalog", 0.0f);
                    cfg.mod2Type = parseMod2Type(getStringProp(parsed, "mod2Type", "chor"));
                    cfg.mod2Rate = getFloatProp(parsed, "mod2Rate", 0.3f);
                    cfg.chorusWet = getFloatProp(parsed, "chorusWet", 0.0f);
                    cfg.compAmount = getFloatProp(parsed, "compAmount", 0.0f);
                    cfg.compFast = getBoolProp(parsed, "compFast", false);
                    cfg.reverbType = parseReverbType(getStringProp(parsed, "reverbType", "hall"));
                    cfg.reverbBright = getBoolProp(parsed, "reverbBright", false);
                    cfg.reverbWet = getFloatProp(parsed, "reverbWet", 0.0f);
                    cfg.magic1Amount = getFloatProp(parsed, "magic1Amount", 0.0f);
                    cfg.magic2Amount = getFloatProp(parsed, "magic2Amount", 0.0f);
                    cfg.magic1Sync = getBoolProp(parsed, "magic1Sync", false);
                    cfg.vst3Enabled = getBoolProp(parsed, "vst3Enabled", false);
                    cfg.vst3Send = getFloatProp(parsed, "vst3Send", 1.0f);
                    audioProcessor.getSampleEngine().setChannelConfig(ch, cfg);
                }
                complete(true);
            })
        .withNativeFunction("stageon_setChannelMix",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 6)
                {
                    audioProcessor.getSampleEngine().setChannelMix(
                        static_cast<int>(args[0]),
                        static_cast<bool>(args[1]),
                        static_cast<bool>(args[2]),
                        static_cast<bool>(args[3]),
                        static_cast<float>(args[4]),
                        static_cast<float>(args[5]));
                }
                complete(true);
            })
        .withNativeFunction("stageon_setChannelGain",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 3)
                {
                    audioProcessor.getSampleEngine().setChannelGain(
                        static_cast<int>(args[0]),
                        static_cast<float>(args[1]),
                        static_cast<float>(args[2]));
                }
                complete(true);
            })
        .withNativeFunction("stageon_setMaster",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 1)
                    audioProcessor.getSampleEngine().setMasterVolume(static_cast<float>(args[0]));
                if (args.size() >= 2)
                    audioProcessor.getSampleEngine().setMasterMuted(static_cast<bool>(args[1]));
                if (args.size() >= 3)
                    audioProcessor.getSampleEngine().setMasterBoost(static_cast<bool>(args[2]));
                complete(true);
            })
        .withNativeFunction("stageon_setMasterEq",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 3)
                {
                    audioProcessor.getSampleEngine().setMasterEq(
                        static_cast<float>(args[0]),
                        static_cast<float>(args[1]),
                        static_cast<float>(args[2]));
                }
                complete(true);
            })
        .withNativeFunction("stageon_setGlobalBpm",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 1)
                    audioProcessor.getSampleEngine().setGlobalBpm(static_cast<float>(args[0]));
                complete(true);
            })
        .withNativeFunction("stageon_setMidiCC",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 3)
                {
                    audioProcessor.getSampleEngine().setMidiControllerForChannel(
                        static_cast<int>(args[0]),
                        static_cast<int>(args[1]),
                        static_cast<float>(args[2]));
                }
                complete(true);
            })
        .withNativeFunction("stageon_setPitchBend",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 2)
                {
                    audioProcessor.getSampleEngine().setPitchBendForChannel(
                        static_cast<int>(args[0]),
                        static_cast<float>(args[1]));
                }
                complete(true);
            })
        .withNativeFunction("stageon_setDrumVolume",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 1)
                    audioProcessor.getSampleEngine().setDrumVolume(static_cast<float>(args[0]));
                complete(true);
            })
        .withNativeFunction("stageon_triggerDrumPad",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 1)
                {
                    const int padIdx = static_cast<int>(args[0]);
                    const float vel = args.size() >= 2 ? static_cast<float>(args[1]) : 0.9f;
                    audioProcessor.getSampleEngine().triggerDrumPad(padIdx, vel);
                }
                complete(true);
            })
        .withNativeFunction("stageon_setContinuousPad",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 6)
                {
                    audioProcessor.getSampleEngine().setContinuousPadState(
                        static_cast<bool>(args[0]),
                        static_cast<int>(args[1]),
                        static_cast<float>(args[2]),
                        static_cast<float>(args[3]),
                        static_cast<float>(args[4]),
                        static_cast<int>(args[5]));
                }
                complete(true);
            })
        .withNativeFunction("stageon_getLevels",
            [this](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                auto& engine = audioProcessor.getSampleEngine();
                const auto m = engine.getMasterLevels();
                const auto d = engine.getDrumLevels();
                const auto p = engine.getPadLevels();
                const float cpu = engine.getDspCpuPercent();
                const int ram = engine.getProcessMemoryMb();

                juce::String json;
                json.preallocateBytes(320);
                json << "{\"master\":[" << juce::String(static_cast<double>(m.first), 3) << ','
                     << juce::String(static_cast<double>(m.second), 3)
                     << "],\"drum\":[" << juce::String(static_cast<double>(d.first), 3) << ','
                     << juce::String(static_cast<double>(d.second), 3)
                     << "],\"pad\":[" << juce::String(static_cast<double>(p.first), 3) << ','
                     << juce::String(static_cast<double>(p.second), 3)
                     << "],\"channels\":[";

                for (int i = 0; i < stageon::SampleEngine::kNumChannels; ++i)
                {
                    const auto c = engine.getChannelLevels(i);
                    if (i > 0)
                        json << ',';
                    json << '[' << juce::String(static_cast<double>(c.first), 3) << ','
                         << juce::String(static_cast<double>(c.second), 3) << ']';
                }

                json << "],\"cpu\":" << juce::String(static_cast<double>(cpu), 1)
                     << ",\"ram\":" << juce::String(ram) << '}';
                complete(json);
            })
        .withNativeFunction("stageon_pollLoadEvents",
            [this](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                const auto events = audioProcessor.getSampleEngine().drainLoadEvents();
                juce::Array<juce::var> arr;
                for (const auto& ev : events)
                    arr.add(summaryToVar(ev));
                complete(juce::JSON::toString(juce::var(arr), true));
            })
        .withNativeFunction("stageon_loadChannelByLibraryId",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() < 2)
                {
                    complete(summaryToJson({}));
                    return;
                }
                const int ch = static_cast<int>(args[0]);
                const auto libId = args[1].toString();
                const int bank = args.size() >= 3 ? static_cast<int>(args[2]) : -1;
                const int preset = args.size() >= 4 ? static_cast<int>(args[3]) : -1;
                const auto nativePath = args.size() >= 5 ? args[4].toString() : juce::String();

                auto& engine = audioProcessor.getSampleEngine();
                if (nativePath.isNotEmpty())
                {
                    const juce::File f(nativePath);
                    if (f.existsAsFile())
                        engine.registerLibraryFile(libId, f);
                }

                engine.requestLoadChannelByLibraryId(ch, libId, bank, preset);

                stageon::LoadSummary queued;
                queued.ok = true;
                queued.status = "loading";
                queued.target = "channel";
                queued.targetIndex = ch;
                queued.libraryId = libId;
                complete(summaryToJson(queued, libId));
            })
        .withNativeFunction("stageon_pickTimbreFile",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                const int ch = args.size() >= 1 ? static_cast<int>(args[0]) : -1;
                const auto libId = args.size() >= 2 ? args[1].toString() : juce::String();
                auto completionHolder = std::make_shared<juce::WebBrowserComponent::NativeFunctionCompletion>(std::move(complete));

                activeChooser = std::make_unique<juce::FileChooser>(
                    "Selecionar timbre nativo (.sf2, .sf3, .sfz, .wav, .aiff, .flac, .ogg, .mp3)",
                    juce::File::getSpecialLocation(juce::File::userHomeDirectory),
                    "*.sf2;*.sf3;*.sfz;*.wav;*.aif;*.aiff;*.flac;*.ogg;*.mp3;*.npno;*.nsmp;*.nsmp3;*.nsmp4");

                juce::Component::SafePointer<StageOnAudioProcessorEditor> safeThis(this);
                const auto flags = juce::FileBrowserComponent::openMode | juce::FileBrowserComponent::canSelectFiles;
                activeChooser->launchAsync(flags, [safeThis, ch, libId, completionHolder](const juce::FileChooser& chooser)
                {
                    if (safeThis == nullptr)
                    {
                        (*completionHolder)(summaryToJson({}, {}, {}, true));
                        return;
                    }
                    const auto file = chooser.getResult();
                    if (!file.existsAsFile())
                    {
                        (*completionHolder)(summaryToJson({}, {}, {}, true));
                        return;
                    }

                    const auto finalId = libId.isNotEmpty()
                                       ? libId
                                       : ("native-" + juce::String::toHexString(file.getFullPathName().hashCode64()));

                    // Dispatches straight to the background loader thread (zero disk I/O on UI/audio threads!)
                    safeThis->audioProcessor.getSampleEngine().requestLoadChannelFile(ch, finalId, file);

                    stageon::LoadSummary queued;
                    queued.ok = true;
                    queued.status = "loading";
                    queued.target = "channel";
                    queued.targetIndex = ch;
                    queued.libraryId = finalId;
                    queued.fileName = file.getFileName();
                    (*completionHolder)(juce::JSON::toString(
                        summaryToVar(queued, finalId, file.getFileName(), false, file.getFullPathName()), true));
                });
            })
        .withNativeFunction("stageon_pickTimbreFolder",
            [this](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                auto completionHolder = std::make_shared<juce::WebBrowserComponent::NativeFunctionCompletion>(std::move(complete));
                activeChooser = std::make_unique<juce::FileChooser>(
                    "Selecionar pasta de timbres",
                    juce::File::getSpecialLocation(juce::File::userHomeDirectory));

                juce::Component::SafePointer<StageOnAudioProcessorEditor> safeThis(this);
                const auto flags = juce::FileBrowserComponent::openMode | juce::FileBrowserComponent::canSelectDirectories;
                activeChooser->launchAsync(flags, [safeThis, completionHolder](const juce::FileChooser& chooser)
                {
                    auto* root = new juce::DynamicObject();
                    const auto folder = chooser.getResult();
                    if (safeThis == nullptr || !folder.isDirectory())
                    {
                        root->setProperty("cancelled", true);
                        (*completionHolder)(juce::JSON::toString(juce::var(root)));
                        return;
                    }

                    juce::Array<juce::File> files = folder.findChildFiles(
                        juce::File::findFiles,
                        true,
                        "*.sf2;*.sf3;*.sfz;*.wav;*.aif;*.aiff;*.flac;*.ogg;*.mp3;*.npno;*.nsmp;*.nsmp3;*.nsmp4");

                    if (files.isEmpty())
                        files = folder.findChildFiles(juce::File::findFiles, true, "*");

                    std::sort(files.begin(), files.end(), [](const juce::File& a, const juce::File& b)
                    {
                        return a.getFullPathName().compareNatural(b.getFullPathName()) < 0;
                    });
                    juce::Array<juce::var> entriesArr;
                    auto& engine = safeThis->audioProcessor.getSampleEngine();
                    const int maxEntries = juce::jmin(files.size(), 500);

                    for (int i = 0; i < maxEntries; ++i)
                    {
                        const auto& f = files.getReference(i);
                        if (!f.existsAsFile() || f.getFileName().startsWithChar('.'))
                            continue;

                        const auto libId = "native-" + juce::String::toHexString(f.getFullPathName().hashCode64());
                        engine.registerLibraryFile(libId, f);

                        auto* entryObj = new juce::DynamicObject();
                        entryObj->setProperty("id", libId);
                        entryObj->setProperty("nativeId", libId);
                        entryObj->setProperty("nativePath", f.getFullPathName());
                        entryObj->setProperty("name", f.getFileNameWithoutExtension());
                        entryObj->setProperty("fileName", f.getFileName());
                        entryObj->setProperty("relativePath", f.getRelativePathFrom(folder).replaceCharacter('\\', '/'));
                        entryObj->setProperty("extension", f.getFileExtension().trimCharactersAtStart(".").toLowerCase());
                        entriesArr.add(juce::var(entryObj));
                    }

                    root->setProperty("cancelled", false);
                    root->setProperty("folderName", folder.getFileName());
                    root->setProperty("entries", entriesArr);
                    (*completionHolder)(juce::JSON::toString(juce::var(root)));
                });
            })
        .withNativeFunction("stageon_pickTimbreFiles",
            [this](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                auto completionHolder = std::make_shared<juce::WebBrowserComponent::NativeFunctionCompletion>(std::move(complete));
                activeChooser = std::make_unique<juce::FileChooser>(
                    "Selecionar timbres (.sf2, .sf3, .sfz, .wav, .aiff, .flac, .ogg, .mp3)",
                    juce::File::getSpecialLocation(juce::File::userHomeDirectory),
                    "*.sf2;*.sf3;*.sfz;*.wav;*.aif;*.aiff;*.flac;*.ogg;*.mp3;*.npno;*.nsmp;*.nsmp3;*.nsmp4");

                juce::Component::SafePointer<StageOnAudioProcessorEditor> safeThis(this);
                const auto flags = juce::FileBrowserComponent::openMode
                                 | juce::FileBrowserComponent::canSelectFiles
                                 | juce::FileBrowserComponent::canSelectMultipleItems;
                activeChooser->launchAsync(flags, [safeThis, completionHolder](const juce::FileChooser& chooser)
                {
                    auto* root = new juce::DynamicObject();
                    auto results = chooser.getResults();
                    if (safeThis == nullptr || results.isEmpty())
                    {
                        root->setProperty("cancelled", true);
                        (*completionHolder)(juce::JSON::toString(juce::var(root)));
                        return;
                    }

                    std::sort(results.begin(), results.end(), [](const juce::File& a, const juce::File& b)
                    {
                        return a.getFullPathName().compareNatural(b.getFullPathName()) < 0;
                    });
                    juce::Array<juce::var> entriesArr;
                    auto& engine = safeThis->audioProcessor.getSampleEngine();

                    for (const auto& f : results)
                    {
                        if (!f.existsAsFile())
                            continue;

                        const auto libId = "native-" + juce::String::toHexString(f.getFullPathName().hashCode64());
                        engine.registerLibraryFile(libId, f);

                        auto* entryObj = new juce::DynamicObject();
                        entryObj->setProperty("id", libId);
                        entryObj->setProperty("nativeId", libId);
                        entryObj->setProperty("nativePath", f.getFullPathName());
                        entryObj->setProperty("name", f.getFileNameWithoutExtension());
                        entryObj->setProperty("fileName", f.getFileName());
                        entryObj->setProperty("relativePath", f.getFileName());
                        entryObj->setProperty("extension", f.getFileExtension().trimCharactersAtStart(".").toLowerCase());
                        entriesArr.add(juce::var(entryObj));
                    }

                    root->setProperty("cancelled", entriesArr.isEmpty());
                    root->setProperty("entries", entriesArr);
                    (*completionHolder)(juce::JSON::toString(juce::var(root)));
                });
            })
        .withNativeFunction("stageon_pickContinuousPadFile",
            [this](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                auto completionHolder = std::make_shared<juce::WebBrowserComponent::NativeFunctionCompletion>(std::move(complete));
                activeChooser = std::make_unique<juce::FileChooser>(
                    "Selecionar timbre do Pad Contínuo (.wav, .aif, .aiff, .flac, .ogg, .mp3, .m4a, .sf2, .sf3, .sfz)",
                    juce::File::getSpecialLocation(juce::File::userHomeDirectory),
                    "*.wav;*.aif;*.aiff;*.flac;*.ogg;*.mp3;*.m4a;*.sf2;*.sf3;*.sfz");

                juce::Component::SafePointer<StageOnAudioProcessorEditor> safeThis(this);
                const auto flags = juce::FileBrowserComponent::openMode
                                 | juce::FileBrowserComponent::canSelectFiles;
                activeChooser->launchAsync(flags, [safeThis, completionHolder](const juce::FileChooser& chooser)
                {
                    if (safeThis == nullptr)
                    {
                        (*completionHolder)(summaryToJson({}, {}, {}, true));
                        return;
                    }
                    const auto file = chooser.getResult();
                    if (!file.existsAsFile())
                    {
                        (*completionHolder)(summaryToJson({}, {}, {}, true));
                        return;
                    }

                    safeThis->audioProcessor.getSampleEngine().requestLoadContinuousPadFile(file);

                    stageon::LoadSummary queued;
                    queued.ok = true;
                    queued.status = "loading";
                    queued.target = "pad";
                    queued.targetIndex = 0;
                    queued.fileName = file.getFileName();
                    (*completionHolder)(juce::JSON::toString(
                        summaryToVar(queued, {}, file.getFileName(), false, file.getFullPathName()), true));
                });
            })
        .withNativeFunction("stageon_pickDrumPadFiles",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                const int startPadIndex = args.size() >= 1 ? juce::jlimit(0, 15, static_cast<int>(args[0])) : 0;
                const bool allowMultiple = args.size() >= 2 ? static_cast<bool>(args[1]) : false;
                auto completionHolder = std::make_shared<juce::WebBrowserComponent::NativeFunctionCompletion>(std::move(complete));

                activeChooser = std::make_unique<juce::FileChooser>(
                    allowMultiple
                        ? "Selecionar até 16 áudios para o Kit de Drum Pad"
                        : "Selecionar áudio para o Drum Pad",
                    juce::File::getSpecialLocation(juce::File::userHomeDirectory),
                    "*.wav;*.aif;*.aiff;*.flac;*.ogg;*.mp3;*.m4a");

                juce::Component::SafePointer<StageOnAudioProcessorEditor> safeThis(this);
                int flags = juce::FileBrowserComponent::openMode
                          | juce::FileBrowserComponent::canSelectFiles;
                if (allowMultiple)
                    flags |= juce::FileBrowserComponent::canSelectMultipleItems;

                activeChooser->launchAsync(flags, [safeThis, startPadIndex, allowMultiple, completionHolder](const juce::FileChooser& chooser)
                {
                    auto* root = new juce::DynamicObject();
                    auto results = chooser.getResults();
                    if (safeThis == nullptr || results.isEmpty())
                    {
                        root->setProperty("cancelled", true);
                        root->setProperty("ok", false);
                        (*completionHolder)(juce::JSON::toString(juce::var(root)));
                        return;
                    }

                    std::sort(results.begin(), results.end(), [](const juce::File& a, const juce::File& b)
                    {
                        return a.getFileName().compareNatural(b.getFileName()) < 0;
                    });

                    juce::Array<juce::var> filesArr;
                    auto& engine = safeThis->audioProcessor.getSampleEngine();
                    const int count = allowMultiple ? juce::jmin(results.size(), 16) : 1;

                    for (int i = 0; i < count; ++i)
                    {
                        const auto& f = results.getReference(i);
                        if (!f.existsAsFile())
                            continue;
                        const int padIdx = allowMultiple ? i : startPadIndex;
                        engine.requestLoadDrumPadFile(padIdx, f);

                        auto* item = new juce::DynamicObject();
                        item->setProperty("index", padIdx);
                        item->setProperty("name", f.getFileNameWithoutExtension());
                        item->setProperty("fileName", f.getFileName());
                        item->setProperty("nativePath", f.getFullPathName());
                        filesArr.add(juce::var(item));
                    }

                    root->setProperty("cancelled", filesArr.isEmpty());
                    root->setProperty("ok", !filesArr.isEmpty());
                    root->setProperty("files", filesArr);
                    (*completionHolder)(juce::JSON::toString(juce::var(root)));
                });
            })
        .withNativeFunction("stageon_uploadBegin",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 2)
                {
                    const juce::ScopedLock lock(uploadLock);
                    PendingUpload up;
                    up.fileName = args[1].toString();
                    pendingUploads[args[0].toString()] = std::move(up);
                }
                complete(true);
            })
        .withNativeFunction("stageon_uploadChunk",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 2)
                {
                    const auto id = args[0].toString();
                    const auto b64 = args[1].toString();
                    juce::MemoryOutputStream decoded;
                    if (juce::Base64::convertFromBase64(decoded, b64))
                    {
                        const juce::ScopedLock lock(uploadLock);
                        const auto it = pendingUploads.find(id);
                        if (it != pendingUploads.end())
                            it->second.data.append(decoded.getData(), decoded.getDataSize());
                    }
                }
                complete(true);
            })
        .withNativeFunction("stageon_uploadCommit",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() < 3)
                {
                    complete(summaryToJson({}));
                    return;
                }

                const auto id = args[0].toString();
                const auto target = args[1].toString();
                const int idx = static_cast<int>(args[2]);

                PendingUpload upload;
                bool found = false;
                {
                    const juce::ScopedLock lock(uploadLock);
                    const auto it = pendingUploads.find(id);
                    if (it != pendingUploads.end())
                    {
                        upload = std::move(it->second);
                        pendingUploads.erase(it);
                        found = true;
                    }
                }

                if (!found)
                {
                    stageon::LoadSummary s;
                    s.status = "failed";
                    s.error = "Upload nativo expirado.";
                    complete(summaryToJson(s));
                    return;
                }

                auto& engine = audioProcessor.getSampleEngine();
                const auto fName = upload.fileName;
                if (target == "drum")
                    engine.requestLoadDrumPadFromMemory(idx, std::move(upload.data), fName);
                else if (target == "pad")
                    engine.requestLoadContinuousPadFromMemory(std::move(upload.data), fName);
                else
                    engine.requestLoadChannelFromMemory(idx, std::move(upload.data), fName);

                stageon::LoadSummary queued;
                queued.ok = true;
                queued.status = "loading";
                queued.target = target;
                queued.targetIndex = idx;
                queued.fileName = fName;
                complete(summaryToJson(queued, {}, fName, false));
            })
        .withNativeFunction("stageon_uploadAbort",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 1)
                {
                    const juce::ScopedLock lock(uploadLock);
                    pendingUploads.erase(args[0].toString());
                }
                complete(true);
            })
        .withNativeFunction("stageon_saveUiState",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                if (args.size() >= 1)
                    audioProcessor.setSerializedUiState(args[0].toString());
                complete(true);
            })
        .withNativeFunction("stageon_savePresetFile",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                auto sharedComplete = std::make_shared<juce::WebBrowserComponent::NativeFunctionCompletion>(std::move(complete));
                if (args.size() < 2)
                {
                    auto* obj = new juce::DynamicObject();
                    obj->setProperty("ok", false);
                    obj->setProperty("error", "Parametros invalidos para salvar conjunto.");
                    (*sharedComplete)(juce::JSON::toString(juce::var(obj)));
                    return;
                }

                const juce::String suggestedName = args[0].toString().trim().isNotEmpty()
                    ? args[0].toString().trim()
                    : juce::String("stageon-presets.json");
                const juce::String content = args[1].toString();

                const auto initialFile = juce::File::getSpecialLocation(juce::File::userDocumentsDirectory)
                    .getChildFile(suggestedName);
                auto chooser = std::make_shared<juce::FileChooser>(
                    "Exportar Conjunto de Presets (Stage On)",
                    initialFile,
                    "*.json");

                const auto flags = juce::FileBrowserComponent::saveMode
                    | juce::FileBrowserComponent::canSelectFiles
                    | juce::FileBrowserComponent::warnAboutOverwriting;

                chooser->launchAsync(flags, [chooser, content, sharedComplete](const juce::FileChooser& fc)
                {
                    auto* obj = new juce::DynamicObject();
                    auto target = fc.getResult();
                    if (target.getFullPathName().isEmpty())
                    {
                        obj->setProperty("cancelled", true);
                        (*sharedComplete)(juce::JSON::toString(juce::var(obj)));
                        return;
                    }

                    if (!target.hasFileExtension(".json"))
                        target = target.withFileExtension(".json");

                    if (target.replaceWithText(content, false, false, "\n"))
                    {
                        obj->setProperty("ok", true);
                        obj->setProperty("path", target.getFullPathName());
                        obj->setProperty("fileName", target.getFileName());
                    }
                    else
                    {
                        obj->setProperty("ok", false);
                        obj->setProperty("error", "Nao foi possivel gravar o arquivo de presets.");
                    }
                    (*sharedComplete)(juce::JSON::toString(juce::var(obj)));
                });
            })
        .withNativeFunction("stageon_openPresetFile",
            [this](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                auto sharedComplete = std::make_shared<juce::WebBrowserComponent::NativeFunctionCompletion>(std::move(complete));
                const auto initialDir = juce::File::getSpecialLocation(juce::File::userDocumentsDirectory);
                auto chooser = std::make_shared<juce::FileChooser>(
                    "Importar Conjunto de Presets (Stage On)",
                    initialDir,
                    "*.json");

                const auto flags = juce::FileBrowserComponent::openMode
                    | juce::FileBrowserComponent::canSelectFiles;

                chooser->launchAsync(flags, [chooser, sharedComplete](const juce::FileChooser& fc)
                {
                    auto* obj = new juce::DynamicObject();
                    const auto target = fc.getResult();
                    if (target.getFullPathName().isEmpty())
                    {
                        obj->setProperty("cancelled", true);
                        (*sharedComplete)(juce::JSON::toString(juce::var(obj)));
                        return;
                    }

                    if (!target.existsAsFile())
                    {
                        obj->setProperty("ok", false);
                        obj->setProperty("error", "Arquivo de presets nao encontrado.");
                        (*sharedComplete)(juce::JSON::toString(juce::var(obj)));
                        return;
                    }

                    constexpr juce::int64 maxBytes = 20 * 1024 * 1024;
                    if (target.getSize() > maxBytes)
                    {
                        obj->setProperty("ok", false);
                        obj->setProperty("error", "Arquivo muito grande. Selecione um JSON exportado pelo Stage On.");
                        (*sharedComplete)(juce::JSON::toString(juce::var(obj)));
                        return;
                    }

                    obj->setProperty("ok", true);
                    obj->setProperty("fileName", target.getFileName());
                    obj->setProperty("content", target.loadFileAsString());
                    (*sharedComplete)(juce::JSON::toString(juce::var(obj)));
                });
            })
        .withNativeFunction("stageon_checkPathsExist",
            [](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                juce::Array<juce::var> results;
                if (args.size() >= 1)
                {
                    const auto parsed = args[0].isString() ? juce::JSON::parse(args[0].toString()) : args[0];
                    if (auto* arr = parsed.getArray())
                    {
                        for (const auto& item : *arr)
                        {
                            const juce::String p = item.toString();
                            results.add(p.isNotEmpty() && juce::File::isAbsolutePath(p) && juce::File(p).existsAsFile());
                        }
                    }
                }
                complete(juce::JSON::toString(juce::var(results)));
            })
        .withNativeFunction("stageon_listInstalledPlugins",
            [this](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                const auto list = audioProcessor.getSampleEngine().getPluginHost().listInstalledPlugins();
                juce::Array<juce::var> arr;
                for (const auto& entry : list)
                {
                    auto* obj = new juce::DynamicObject();
                    obj->setProperty("name", entry.name);
                    obj->setProperty("format", entry.format);
                    obj->setProperty("path", entry.path);
                    arr.add(juce::var(obj));
                }
                complete(juce::JSON::toString(juce::var(arr)));
            })
        .withNativeFunction("stageon_getLoadedPlugins",
            [this](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                const auto list = audioProcessor.getSampleEngine().getPluginHost().getLoadedPlugins();
                juce::Array<juce::var> arr;
                for (const auto& p : list)
                {
                    auto* obj = new juce::DynamicObject();
                    obj->setProperty("id", p.id);
                    obj->setProperty("name", p.name);
                    obj->setProperty("manufacturer", p.manufacturer);
                    obj->setProperty("format", p.format);
                    obj->setProperty("path", p.path);
                    obj->setProperty("bypassed", p.bypassed);
                    obj->setProperty("mix", p.mix);
                    obj->setProperty("hasEditor", p.hasEditor);
                    arr.add(juce::var(obj));
                }
                complete(juce::JSON::toString(juce::var(arr)));
            })
        .withNativeFunction("stageon_loadPluginByPath",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                auto* res = new juce::DynamicObject();
                if (args.size() < 1)
                {
                    res->setProperty("ok", false);
                    res->setProperty("error", "Caminho de plugin nao informado.");
                    complete(juce::JSON::toString(juce::var(res)));
                    return;
                }

                juce::String err;
                const auto info = audioProcessor.getSampleEngine().getPluginHost().loadPluginFromPath(
                    args[0].toString(), err);
                if (info.id.isEmpty())
                {
                    res->setProperty("ok", false);
                    res->setProperty("error", err);
                }
                else
                {
                    res->setProperty("ok", true);
                    auto* plug = new juce::DynamicObject();
                    plug->setProperty("id", info.id);
                    plug->setProperty("name", info.name);
                    plug->setProperty("manufacturer", info.manufacturer);
                    plug->setProperty("format", info.format);
                    plug->setProperty("path", info.path);
                    plug->setProperty("bypassed", info.bypassed);
                    plug->setProperty("mix", info.mix);
                    plug->setProperty("hasEditor", info.hasEditor);
                    res->setProperty("plugin", juce::var(plug));
                }
                complete(juce::JSON::toString(juce::var(res)));
            })
        .withNativeFunction("stageon_pickPluginFile",
            [this](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                auto* editorPtr = new juce::Component::SafePointer<StageOnAudioProcessorEditor>(this);
                auto sharedComplete = std::make_shared<juce::WebBrowserComponent::NativeFunctionCompletion>(std::move(complete));
#if JUCE_MAC
                const juce::String pattern = "*.vst3;*.component";
                const juce::String title = "Selecionar plugin VST3 ou Audio Unit (AU)";
                const juce::File initialDir("/Library/Audio/Plug-Ins");
#else
                const juce::String pattern = "*.vst3";
                const juce::String title = "Selecionar plugin VST3";
                const juce::File initialDir("C:\\Program Files\\Common Files\\VST3");
#endif
                auto chooser = std::make_shared<juce::FileChooser>(title, initialDir, pattern);
                const int flags = juce::FileBrowserComponent::openMode
                                | juce::FileBrowserComponent::canSelectFiles
                                | juce::FileBrowserComponent::canSelectDirectories;

                chooser->launchAsync(flags, [chooser, editorPtr, sharedComplete](const juce::FileChooser& fc)
                {
                    std::unique_ptr<juce::Component::SafePointer<StageOnAudioProcessorEditor>> safeGuard(editorPtr);
                    auto* res = new juce::DynamicObject();
                    const auto picked = fc.getResult();
                    if (picked == juce::File() || *safeGuard == nullptr)
                    {
                        res->setProperty("cancelled", true);
                        res->setProperty("ok", false);
                        (*sharedComplete)(juce::JSON::toString(juce::var(res)));
                        return;
                    }

                    juce::String err;
                    const auto info = (*safeGuard)->audioProcessor.getSampleEngine().getPluginHost().loadPluginFromPath(
                        picked.getFullPathName(), err);
                    if (info.id.isEmpty())
                    {
                        res->setProperty("ok", false);
                        res->setProperty("error", err);
                    }
                    else
                    {
                        res->setProperty("ok", true);
                        auto* plug = new juce::DynamicObject();
                        plug->setProperty("id", info.id);
                        plug->setProperty("name", info.name);
                        plug->setProperty("manufacturer", info.manufacturer);
                        plug->setProperty("format", info.format);
                        plug->setProperty("path", info.path);
                        plug->setProperty("bypassed", info.bypassed);
                        plug->setProperty("mix", info.mix);
                        plug->setProperty("hasEditor", info.hasEditor);
                        res->setProperty("plugin", juce::var(plug));
                    }
                    (*sharedComplete)(juce::JSON::toString(juce::var(res)));
                });
            })
        .withNativeFunction("stageon_removePlugin",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                bool ok = false;
                if (args.size() >= 1)
                    ok = audioProcessor.getSampleEngine().getPluginHost().removePlugin(args[0].toString());
                complete(ok);
            })
        .withNativeFunction("stageon_setPluginParams",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                bool ok = false;
                if (args.size() >= 3)
                    ok = audioProcessor.getSampleEngine().getPluginHost().setPluginParams(
                        args[0].toString(),
                        static_cast<bool>(args[1]),
                        static_cast<float>(args[2]));
                complete(ok);
            })
        .withNativeFunction("stageon_openPluginEditor",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                auto* res = new juce::DynamicObject();
                juce::String err;
                const bool ok = args.size() >= 1
                    && audioProcessor.getSampleEngine().getPluginHost().openPluginEditor(args[0].toString(), err);
                res->setProperty("ok", ok);
                if (!ok)
                    res->setProperty("error", err);
                complete(juce::JSON::toString(juce::var(res)));
            })
        .withNativeFunction("stageon_serializePluginRack",
            [this](const juce::Array<juce::var>&, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                complete(audioProcessor.getSampleEngine().getPluginHost().serializeStateJson());
            })
        .withNativeFunction("stageon_restorePluginRack",
            [this](const juce::Array<juce::var>& args, juce::WebBrowserComponent::NativeFunctionCompletion complete)
            {
                auto* res = new juce::DynamicObject();
                juce::String err;
                const bool ok = args.size() >= 1
                    && audioProcessor.getSampleEngine().getPluginHost().restoreStateJson(args[0].toString(), err);
                res->setProperty("ok", ok);
                if (!ok && err.isNotEmpty())
                    res->setProperty("error", err);
                complete(juce::JSON::toString(juce::var(res)));
            });

#if JUCE_WINDOWS
    juce::WebBrowserComponent::Options::WinWebView2 winOpts;
    winOpts = winOpts
        .withStatusBarDisabled()
        .withBackgroundColour(juce::Colour(0xff050b16));

    juce::File webViewBaseDir;
    {
        wchar_t* localAppData = nullptr;
        size_t localAppDataLen = 0;
        if (_wdupenv_s(&localAppData, &localAppDataLen, L"LOCALAPPDATA") == 0 && localAppData != nullptr)
        {
            const juce::File candidate{ juce::String(localAppData) };
            std::free(localAppData);
            if (candidate.isDirectory())
                webViewBaseDir = candidate;
        }
    }

    if (!webViewBaseDir.isDirectory())
    {
        webViewBaseDir = juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory)
                            .getParentDirectory()
                            .getChildFile("Local");
    }

    if (!webViewBaseDir.isDirectory())
    {
        const auto tempDir = juce::File::getSpecialLocation(juce::File::tempDirectory);
        const auto tempParent = tempDir.getParentDirectory();
        webViewBaseDir = (tempDir.getFileName().equalsIgnoreCase("Temp") && tempParent.isDirectory())
            ? tempParent
            : tempDir;
    }

    auto webViewDataDir = webViewBaseDir.getChildFile("StageOn")
                              .getChildFile(softwareMode ? "WebView2_Safe" : "WebView2");
    webViewDataDir.createDirectory();
    resolvedWebViewDataDir = webViewDataDir.getFullPathName();
    winOpts = winOpts.withUserDataFolder(webViewDataDir);

    opts = opts
        .withBackend(juce::WebBrowserComponent::Options::Backend::webview2)
        .withWinWebView2Options(winOpts);
#endif

    return opts;
}

juce::String StageOnAudioProcessorEditor::getMimeTypeForExtension(const juce::String& ext)
{
    const auto lower = ext.toLowerCase();
    if (lower == "html" || lower == "htm") return "text/html";
    if (lower == "js" || lower == "mjs")   return "application/javascript";
    if (lower == "css")                    return "text/css";
    if (lower == "svg")                    return "image/svg+xml";
    if (lower == "png")                    return "image/png";
    if (lower == "jpg" || lower == "jpeg") return "image/jpeg";
    if (lower == "webp")                   return "image/webp";
    if (lower == "json")                   return "application/json";
    if (lower == "woff2")                  return "font/woff2";
    if (lower == "woff")                   return "font/woff";
    if (lower == "wasm")                   return "application/wasm";
    if (lower == "wav")                    return "audio/wav";
    return "application/octet-stream";
}

std::optional<juce::WebBrowserComponent::Resource> StageOnAudioProcessorEditor::serveZipResource(
    const juce::String& url)
{
    auto makeErrorHtml = [](const juce::String& message) -> juce::WebBrowserComponent::Resource
    {
        const juce::String html =
            "<!doctype html><html><head><meta charset=\"UTF-8\">"
            "<style>html,body{margin:0;padding:32px;background:#050b16;color:#f1f5f9;"
            "font-family:system-ui,-apple-system,sans-serif;}</style></head>"
            "<body><h2>Stage On — Erro ao carregar interface</h2>"
            "<p style=\"color:#94a3b8\">" + message.replace("<", "&lt;").replace(">", "&gt;") + "</p>"
            "</body></html>";
        const auto utf8Len = html.getNumBytesAsUTF8();
        std::vector<std::byte> bytes(utf8Len);
        if (utf8Len > 0)
            std::memcpy(bytes.data(), html.toRawUTF8(), utf8Len);
        return juce::WebBrowserComponent::Resource { std::move(bytes), "text/html" };
    };

    const juce::ScopedLock lock(zipLock);
    lastRequestedUrl = url;
    if (webUiZip == nullptr || webUiZip->getNumEntries() == 0)
        return makeErrorHtml("Pacote embutido webui.zip ausente ou invalido.");

    auto cleanPath = url.upToFirstOccurrenceOf("?", false, false)
                        .upToFirstOccurrenceOf("#", false, false)
                        .replaceCharacter('\\', '/');

    if (cleanPath.contains("://"))
        cleanPath = cleanPath.fromFirstOccurrenceOf("://", false, false)
                             .fromFirstOccurrenceOf("/", false, false);

    cleanPath = cleanPath.trimCharactersAtStart("/");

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
    {
        if (cleanPath.equalsIgnoreCase("index.html"))
            return makeErrorHtml("Arquivo index.html nao encontrado em webui.zip.");
        return std::nullopt;
    }

    std::unique_ptr<juce::InputStream> stream(webUiZip->createStreamForEntry(entryIndex));
    if (stream == nullptr)
    {
        if (cleanPath.equalsIgnoreCase("index.html"))
            return makeErrorHtml("Falha ao abrir stream de index.html em webui.zip.");
        return std::nullopt;
    }

    juce::MemoryBlock mb;
    stream->readIntoMemoryBlock(mb);

    std::vector<std::byte> bytes(mb.getSize());
    if (!bytes.empty())
        std::memcpy(bytes.data(), mb.getData(), bytes.size());

    if (cleanPath.equalsIgnoreCase("index.html"))
        servedIndex = true;
    else
        ++assetsServedCount;

    const auto ext = cleanPath.fromLastOccurrenceOf(".", false, false);
    return juce::WebBrowserComponent::Resource { std::move(bytes), getMimeTypeForExtension(ext) };
}

void StageOnAudioProcessorEditor::paint(juce::Graphics& g)
{
    g.fillAll(juce::Colour(0xff050b16));

    retryButtonBounds = {};
    safeModeButtonBounds = {};
    downloadButtonBounds = {};
    forceShowButtonBounds = {};

    const bool showDiagnostic = diagnosticActive || !webViewSupported || !webViewCreated || networkError.isNotEmpty();

    if (!showDiagnostic)
    {
        g.setColour(juce::Colour(0xff94a3b8));
        g.setFont(juce::FontOptions(15.0f));
        g.drawText("Stage On - Inicializando interface...", getLocalBounds(), juce::Justification::centred, true);
        return;
    }

    const auto area = getLocalBounds().reduced(28);
    const int cardW = juce::jmin(720, area.getWidth());
    const int cardH = juce::jmin(430, area.getHeight());
    const auto card = area.withSizeKeepingCentre(cardW, cardH);

    g.setColour(juce::Colour(0xff0b1426));
    g.fillRoundedRectangle(card.toFloat(), 14.0f);
    g.setColour(juce::Colour(0xff1e293b));
    g.drawRoundedRectangle(card.toFloat(), 14.0f, 1.5f);

    auto inner = card.reduced(24);
    g.setColour(juce::Colour(0xfff8fafc));
    g.setFont(juce::FontOptions(20.0f, juce::Font::bold));
    g.drawText("Stage On - Nao foi possivel abrir a interface", inner.removeFromTop(30), juce::Justification::left, true);

    inner.removeFromTop(8);
    g.setColour(juce::Colour(0xffcbd5e1));
    g.setFont(juce::FontOptions(14.0f));

    const juce::String summary = !webViewSupported
        ? "Este Windows precisa do Microsoft Edge WebView2 Runtime para renderizar a interface do Stage On."
        : (networkError.isNotEmpty()
            ? networkError
            : "O navegador interno nao concluiu o carregamento da interface.");
    g.drawFittedText(summary, inner.removeFromTop(44), juce::Justification::topLeft, 3);

    inner.removeFromTop(10);
    auto diagBox = inner.removeFromTop(210);
    g.setColour(juce::Colour(0xff050a14));
    g.fillRoundedRectangle(diagBox.toFloat(), 8.0f);
    g.setColour(juce::Colour(0xff1e293b));
    g.drawRoundedRectangle(diagBox.toFloat(), 8.0f, 1.0f);

    juce::String diagText;
#if JUCE_USE_WIN_WEBVIEW2
    const char* compiledWv2 = "1";
#else
    const char* compiledWv2 = "0";
#endif
    juce::String lastUrlCopy;
    {
        const juce::ScopedLock lock(zipLock);
        lastUrlCopy = lastRequestedUrl;
    }
    diagText << "WebView2 compilado: " << compiledWv2
             << " | Suportado (runtime): " << (webViewSupported ? "SIM" : "NAO")
             << " | Criado: " << (webViewCreated ? "SIM" : "NAO")
             << " | Modo: " << (softwareMode ? "SEM GPU" : "PADRAO") << "\n"
             << "Runtime WebView2: " << (webViewRuntimeVersion.isNotEmpty() ? webViewRuntimeVersion : "(desconhecida)") << "\n"
             << "Probe COM: " << (webViewProbeResult.isNotEmpty() ? webViewProbeResult : "(aguardando)") << "\n"
             << "webui.zip entradas: " << zipEntryCount
             << " | index.html servido: " << (servedIndex.load(std::memory_order_acquire) ? "SIM" : "NAO")
             << " | assets: " << assetsServedCount.load(std::memory_order_acquire) << "\n"
             << "Pagina concluida: " << (pageLoaded.load(std::memory_order_acquire) ? "SIM" : "NAO")
             << " | React montado: " << (uiMounted.load(std::memory_order_acquire) ? "SIM" : "NAO") << "\n"
             << "Ultima URL: " << (lastUrlCopy.isNotEmpty() ? lastUrlCopy : "(nenhuma)") << "\n"
             << "Pasta WebView2: " << (resolvedWebViewDataDir.isNotEmpty() ? resolvedWebViewDataDir : "(padrao)");

    g.setColour(juce::Colour(0xff94a3b8));
    g.setFont(juce::FontOptions(12.5f));
    g.drawFittedText(diagText, diagBox.reduced(12), juce::Justification::topLeft, 10);

    auto btnRow = inner.removeFromBottom(38);
    retryButtonBounds = btnRow.removeFromLeft(165);
    g.setColour(juce::Colour(0xff0284c7));
    g.fillRoundedRectangle(retryButtonBounds.toFloat(), 8.0f);
    g.setColour(juce::Colours::white);
    g.setFont(juce::FontOptions(13.5f, juce::Font::bold));
    g.drawText("Tentar Novamente", retryButtonBounds, juce::Justification::centred, true);

    btnRow.removeFromLeft(12);
    safeModeButtonBounds = btnRow.removeFromLeft(200);
    g.setColour(juce::Colour(0xff334155));
    g.fillRoundedRectangle(safeModeButtonBounds.toFloat(), 8.0f);
    g.setColour(juce::Colour(0xffe2e8f0));
    g.drawText("Modo Seguro (Sem GPU)", safeModeButtonBounds, juce::Justification::centred, true);

    btnRow.removeFromLeft(12);
    if (!webViewSupported)
    {
        downloadButtonBounds = btnRow.removeFromLeft(200);
        g.setColour(juce::Colour(0xff1e293b));
        g.fillRoundedRectangle(downloadButtonBounds.toFloat(), 8.0f);
        g.setColour(juce::Colour(0xffe2e8f0));
        g.drawText("Baixar Edge WebView2", downloadButtonBounds, juce::Justification::centred, true);
    }
    else if (webView != nullptr)
    {
        forceShowButtonBounds = btnRow.removeFromLeft(155);
        g.setColour(juce::Colour(0xff1e293b));
        g.fillRoundedRectangle(forceShowButtonBounds.toFloat(), 8.0f);
        g.setColour(juce::Colour(0xffe2e8f0));
        g.drawText("Exibir WebView", forceShowButtonBounds, juce::Justification::centred, true);
    }
}

void StageOnAudioProcessorEditor::resized()
{
    if (webView != nullptr)
        webView->setBounds(getLocalBounds());
    tryStartWebViewIfReady();
}

void StageOnAudioProcessorEditor::parentHierarchyChanged()
{
    tryStartWebViewIfReady();
}

void StageOnAudioProcessorEditor::visibilityChanged()
{
    tryStartWebViewIfReady();
}

void StageOnAudioProcessorEditor::mouseUp(const juce::MouseEvent& e)
{
    const auto pos = e.getPosition();
    if (retryButtonBounds.contains(pos))
    {
        softwareMode = false;
        triedSoftwareFallback = false;
        probeRan = false;
        webViewProbeResult.clear();
        initializeWebView();
        return;
    }

    if (safeModeButtonBounds.contains(pos))
    {
        softwareMode = true;
        triedSoftwareFallback = true;
        probeRan = false;
        webViewProbeResult.clear();
        initializeWebView();
        return;
    }

    if (downloadButtonBounds.contains(pos))
    {
        juce::URL("https://developer.microsoft.com/en-us/microsoft-edge/webview2/").launchInDefaultBrowser();
        return;
    }

    if (forceShowButtonBounds.contains(pos) && webView != nullptr)
    {
        diagnosticActive = false;
        webView->setVisible(true);
        webView->setBounds(getLocalBounds());
        repaint();
    }
}
