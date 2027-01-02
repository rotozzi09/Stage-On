#include "StandaloneAudioHooks.h"

#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_audio_utils/juce_audio_utils.h>
#include <juce_audio_plugin_client/Standalone/juce_StandaloneFilterWindow.h>

#include <algorithm>
#include <cmath>
#include <memory>
#include <set>

#if defined(_MSC_VER)
  #if defined(_M_IX86)
    #pragma comment(linker, "/include:_stageOnStandaloneBridgeAnchor")
  #else
    #pragma comment(linker, "/include:stageOnStandaloneBridgeAnchor")
  #endif
#endif

extern "C" int stageOnStandaloneBridgeAnchor = 1;

namespace
{
juce::AudioDeviceManager* bridgeGetDeviceManager()
{
    if (auto* holder = juce::StandalonePluginHolder::getInstance())
        return &holder->deviceManager;
    return nullptr;
}

void bridgeShowAudioSettings()
{
    juce::MessageManager::callAsync([]()
    {
        if (auto* holder = juce::StandalonePluginHolder::getInstance())
        {
            auto selector = std::make_unique<juce::AudioDeviceSelectorComponent>(
                holder->deviceManager,
                0, 0,
                0, 2,
                true,   // showMidiInputOptions
                false,  // showMidiOutputSelector
                true,   // showChannelsAsStereoPairs
                false   // hideAdvancedOptionsWithButton
            );
            selector->setSize(560, 440);

            juce::DialogWindow::LaunchOptions dialog;
            dialog.content.setOwned(selector.release());
            dialog.dialogTitle = "Configuracoes de Audio & MIDI - Stage On";
            dialog.dialogBackgroundColour = juce::Colour(0xff070f1e);
            dialog.escapeKeyTriggersCloseButton = true;
            dialog.useNativeTitleBar = true;
            dialog.resizable = false;
            dialog.launchAsync();
        }
    });
}

bool bridgeOpenAudioControlPanel()
{
    auto* dm = bridgeGetDeviceManager();
    if (dm == nullptr)
        return false;

    if (auto* dev = dm->getCurrentAudioDevice(); dev != nullptr && dev->hasControlPanel())
    {
        juce::MessageManager::callAsync([dm]()
        {
            if (auto* currentDev = dm->getCurrentAudioDevice(); currentDev != nullptr && currentDev->hasControlPanel())
                currentDev->showControlPanel();
        });
        return true;
    }

    bridgeShowAudioSettings();
    return false;
}

juce::DynamicObject* buildAudioDeviceStateObject(juce::AudioDeviceManager* dm)
{
    auto* obj = new juce::DynamicObject();
    if (dm == nullptr)
    {
        obj->setProperty("isStandalone", true);
        return obj;
    }

    auto setup = dm->getAudioDeviceSetup();
    auto* dev = dm->getCurrentAudioDevice();
    const auto activeDriver = dm->getCurrentAudioDeviceType();

    obj->setProperty("isStandalone", true);
    obj->setProperty("deviceType", activeDriver);
    obj->setProperty("hasControlPanel", dev != nullptr && dev->hasControlPanel());

    juce::Array<juce::var> deviceTypesArr;
    for (auto* t : dm->getAvailableDeviceTypes())
    {
        if (t != nullptr)
            deviceTypesArr.add(t->getTypeName());
    }
    obj->setProperty("deviceTypes", deviceTypesArr);

    juce::Array<juce::var> outputDevicesArr;
    if (auto* currentType = dm->getCurrentDeviceTypeObject())
    {
        currentType->scanForDevices();
        const auto names = currentType->getDeviceNames(false);
        for (const auto& name : names)
            outputDevicesArr.add(name);
    }
    obj->setProperty("outputDevices", outputDevicesArr);

    const auto activeOutName = setup.outputDeviceName.isNotEmpty()
        ? setup.outputDeviceName
        : (dev != nullptr ? dev->getName() : juce::String());

    const double activeSr = (dev != nullptr && dev->getCurrentSampleRate() > 0.0)
        ? dev->getCurrentSampleRate()
        : (setup.sampleRate > 0.0 ? setup.sampleRate : 48000.0);
    const int activeBs = (dev != nullptr && dev->getCurrentBufferSizeSamples() > 0)
        ? dev->getCurrentBufferSizeSamples()
        : (setup.bufferSize > 0 ? setup.bufferSize : 256);

    obj->setProperty("outputDeviceName", activeOutName);
    obj->setProperty("inputDeviceName", setup.inputDeviceName);
    obj->setProperty("sampleRate", juce::roundToInt(activeSr));
    obj->setProperty("bufferSize", activeBs);

    std::set<int> rateSet;
    std::set<int> bufferSet;
    if (dev != nullptr)
    {
        for (double sr : dev->getAvailableSampleRates())
        {
            const int rounded = juce::roundToInt(sr);
            if (rounded >= 8000)
                rateSet.insert(rounded);
        }
        for (int bs : dev->getAvailableBufferSizes())
        {
            if (bs >= 16)
                bufferSet.insert(bs);
        }
    }
    if (activeSr >= 8000.0)
        rateSet.insert(juce::roundToInt(activeSr));
    if (activeBs >= 16)
        bufferSet.insert(activeBs);

    if (rateSet.empty())
        rateSet = { 44100, 48000, 88200, 96000 };
    if (bufferSet.empty())
        bufferSet = { 64, 128, 256, 512, 1024 };

    juce::Array<juce::var> sampleRatesArr;
    for (int sr : rateSet)
        sampleRatesArr.add(sr);

    juce::Array<juce::var> bufferSizesArr;
    for (int bs : bufferSet)
        bufferSizesArr.add(bs);

    obj->setProperty("sampleRates", sampleRatesArr);
    obj->setProperty("bufferSizes", bufferSizesArr);

    juce::Array<juce::var> midiInputsArr;
    for (const auto& info : juce::MidiInput::getAvailableDevices())
    {
        auto* mObj = new juce::DynamicObject();
        mObj->setProperty("id", info.identifier);
        mObj->setProperty("name", info.name);
        mObj->setProperty("enabled", dm->isMidiInputDeviceEnabled(info.identifier));
        midiInputsArr.add(juce::var(mObj));
    }
    obj->setProperty("midiInputs", midiInputsArr);

    return obj;
}

juce::String bridgeGetAudioDeviceStateJson()
{
    auto* dm = bridgeGetDeviceManager();
    if (dm == nullptr)
        return "{}";

    return juce::JSON::toString(juce::var(buildAudioDeviceStateObject(dm)));
}

int pickNearestInt(const juce::Array<int>& list, int target)
{
    if (list.isEmpty())
        return target;
    int best = list.getFirst();
    int bestDiff = std::abs(best - target);
    for (int item : list)
    {
        const int diff = std::abs(item - target);
        if (diff < bestDiff)
        {
            best = item;
            bestDiff = diff;
        }
    }
    return best;
}

double pickNearestDouble(const juce::Array<double>& list, double target)
{
    if (list.isEmpty())
        return target;
    double best = list.getFirst();
    double bestDiff = std::abs(best - target);
    for (double item : list)
    {
        const double diff = std::abs(item - target);
        if (diff < bestDiff)
        {
            best = item;
            bestDiff = diff;
        }
    }
    return best;
}

juce::String bridgeSetAudioDeviceSettings(const juce::String& json)
{
    auto* dm = bridgeGetDeviceManager();
    if (dm == nullptr)
    {
        auto* res = new juce::DynamicObject();
        res->setProperty("ok", false);
        res->setProperty("error", "Gerenciador de audio nativo indisponivel.");
        return juce::JSON::toString(juce::var(res));
    }

    const juce::var parsed = juce::JSON::parse(json);
    if (auto* d = parsed.getDynamicObject())
    {
        const auto prevType = dm->getCurrentAudioDeviceType();
        const auto nextType = d->getProperty("deviceType").toString();
        const bool typeChanged = nextType.isNotEmpty() && nextType != prevType;

        if (typeChanged)
            dm->setCurrentAudioDeviceType(nextType, true);

        juce::StringArray availOutDevices;
        int defaultOutIdx = 0;
        if (auto* typeObj = dm->getCurrentDeviceTypeObject())
        {
            typeObj->scanForDevices();
            availOutDevices = typeObj->getDeviceNames(false);
            defaultOutIdx = typeObj->getDefaultDeviceIndex(false);
        }

        const auto activeDriver = dm->getCurrentAudioDeviceType();
        const bool isAsio = activeDriver.equalsIgnoreCase("ASIO");

        auto setup = dm->getAudioDeviceSetup();

        // Pick a valid output device for the active driver (never carry a stale name across driver types)
        juce::String requestedOut = d->hasProperty("outputDeviceName")
            ? d->getProperty("outputDeviceName").toString()
            : juce::String();

        if (requestedOut.isEmpty() || !availOutDevices.contains(requestedOut))
        {
            if (availOutDevices.contains(setup.outputDeviceName))
            {
                requestedOut = setup.outputDeviceName;
            }
            else if (!availOutDevices.isEmpty())
            {
                juce::String asio4allMatch;
                if (isAsio)
                {
                    for (const auto& name : availOutDevices)
                    {
                        if (name.containsIgnoreCase("ASIO4ALL"))
                        {
                            asio4allMatch = name;
                            break;
                        }
                    }
                }
                if (asio4allMatch.isNotEmpty())
                    requestedOut = asio4allMatch;
                else if (defaultOutIdx >= 0 && defaultOutIdx < availOutDevices.size())
                    requestedOut = availOutDevices[defaultOutIdx];
                else
                    requestedOut = availOutDevices[0];
            }
        }

        if (requestedOut.isNotEmpty())
            setup.outputDeviceName = requestedOut;

        // Avoid blocking ASIO4ALL output pins with Windows microphone / WDM input locks
        setup.inputDeviceName = isAsio ? setup.outputDeviceName : juce::String();
        setup.inputChannels.clear();
        setup.useDefaultInputChannels = false;
        setup.useDefaultOutputChannels = true;

        // If switching driver type first, open device before constraining sampleRate/bufferSize
        if (typeChanged)
            dm->setAudioDeviceSetup(setup, true);

        const bool hasSrProp = d->hasProperty("sampleRate");
        const double requestedSr = hasSrProp ? static_cast<double>(d->getProperty("sampleRate")) : setup.sampleRate;
        const bool hasBsProp = d->hasProperty("bufferSize");
        const int requestedBs = hasBsProp ? static_cast<int>(d->getProperty("bufferSize")) : setup.bufferSize;

        if (auto* dev = dm->getCurrentAudioDevice())
        {
            const auto availRates = dev->getAvailableSampleRates();
            if (requestedSr >= 8000.0)
                setup.sampleRate = availRates.isEmpty() ? requestedSr : pickNearestDouble(availRates, requestedSr);

            const auto availBuffers = dev->getAvailableBufferSizes();
            if (requestedBs >= 16)
                setup.bufferSize = availBuffers.isEmpty() ? requestedBs : pickNearestInt(availBuffers, requestedBs);
        }
        else
        {
            if (requestedSr >= 8000.0)
                setup.sampleRate = requestedSr;
            if (requestedBs >= 16)
                setup.bufferSize = requestedBs;
        }

        juce::String err;
        if (d->hasProperty("deviceType") || d->hasProperty("outputDeviceName") || hasSrProp || hasBsProp)
        {
            err = dm->setAudioDeviceSetup(setup, true);
            if (err.isNotEmpty())
            {
                // Retry once with device default buffer size in case requested rate/buffer combo was rejected
                if (auto* dev = dm->getCurrentAudioDevice())
                {
                    const auto availBuffers = dev->getAvailableBufferSizes();
                    const int fallbackBs = dev->getDefaultBufferSize() > 0
                        ? dev->getDefaultBufferSize()
                        : (availBuffers.isEmpty() ? 256 : availBuffers.getFirst());
                    if (fallbackBs != setup.bufferSize)
                    {
                        setup.bufferSize = fallbackBs;
                        if (dm->setAudioDeviceSetup(setup, true).isEmpty())
                            err.clear();
                    }
                }
            }
        }

        if (err.isNotEmpty())
        {
            auto* res = buildAudioDeviceStateObject(dm);
            res->setProperty("ok", false);
            res->setProperty("error", err);
            return juce::JSON::toString(juce::var(res));
        }

        // Automatically enable any connected MIDI input port (USB keyboards & 5-pin DIN USB-MIDI interfaces)
        if (d->hasProperty("midiDeviceId"))
        {
            const auto targetMidiId = d->getProperty("midiDeviceId").toString();
            for (const auto& info : juce::MidiInput::getAvailableDevices())
            {
                const bool shouldEnable = (targetMidiId.isEmpty() || targetMidiId == "all" || info.identifier == targetMidiId);
                dm->setMidiInputDeviceEnabled(info.identifier, shouldEnable);
            }
        }
    }

    auto* okObj = buildAudioDeviceStateObject(dm);
    okObj->setProperty("ok", true);
    return juce::JSON::toString(juce::var(okObj));
}

void registerBridge()
{
    auto& cb = StageOnStandaloneHooks::getCallbacks();
    cb.getDeviceManager = &bridgeGetDeviceManager;
    cb.showAudioSettings = &bridgeShowAudioSettings;
    cb.openControlPanel = &bridgeOpenAudioControlPanel;
    cb.getAudioDeviceStateJson = &bridgeGetAudioDeviceStateJson;
    cb.setAudioDeviceSettings = &bridgeSetAudioDeviceSettings;
}

struct BridgeRegistrar
{
    BridgeRegistrar() { registerBridge(); }
};

static BridgeRegistrar sBridgeRegistrar;

#if defined(__clang__) || defined(__GNUC__)
__attribute__((constructor, used))
static void stageOnStandaloneBridgeInit()
{
    registerBridge();
}
#endif
} // namespace
