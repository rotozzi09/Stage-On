#include "StandaloneAudioHooks.h"

#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_audio_utils/juce_audio_utils.h>
#include <juce_audio_plugin_client/Standalone/juce_StandaloneFilterWindow.h>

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
                0, 2,
                0, 2,
                true,   // showMidiInputOptions
                false,  // showMidiOutputSelector
                true,   // showChannelsAsStereoPairs
                false   // hideAdvancedOptionsWithButton
            );
            selector->setSize(560, 420);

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

juce::String bridgeGetAudioDeviceStateJson()
{
    auto* dm = bridgeGetDeviceManager();
    if (dm == nullptr)
        return "{}";

    auto setup = dm->getAudioDeviceSetup();
    auto* obj = new juce::DynamicObject();
    obj->setProperty("isStandalone", true);
    obj->setProperty("deviceType", dm->getCurrentAudioDeviceType());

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

    obj->setProperty("outputDeviceName", setup.outputDeviceName);
    obj->setProperty("inputDeviceName", setup.inputDeviceName);
    obj->setProperty("sampleRate", setup.sampleRate);
    obj->setProperty("bufferSize", setup.bufferSize);

    juce::Array<juce::var> sampleRatesArr;
    juce::Array<juce::var> bufferSizesArr;
    if (auto* dev = dm->getCurrentAudioDevice())
    {
        for (double sr : dev->getAvailableSampleRates())
            sampleRatesArr.add(static_cast<int>(std::round(sr)));
        for (int bs : dev->getAvailableBufferSizes())
            bufferSizesArr.add(bs);
    }
    if (sampleRatesArr.isEmpty())
    {
        sampleRatesArr.add(44100);
        sampleRatesArr.add(48000);
        sampleRatesArr.add(88200);
        sampleRatesArr.add(96000);
    }
    if (bufferSizesArr.isEmpty())
    {
        bufferSizesArr.add(64);
        bufferSizesArr.add(128);
        bufferSizesArr.add(256);
        bufferSizesArr.add(512);
        bufferSizesArr.add(1024);
    }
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

    return juce::JSON::toString(juce::var(obj));
}

juce::String bridgeSetAudioDeviceSettings(const juce::String& json)
{
    auto* dm = bridgeGetDeviceManager();
    auto* res = new juce::DynamicObject();
    if (dm == nullptr)
    {
        res->setProperty("ok", false);
        res->setProperty("error", "Gerenciador de audio nativo indisponivel.");
        return juce::JSON::toString(juce::var(res));
    }

    const juce::var parsed = juce::JSON::parse(json);
    if (auto* d = parsed.getDynamicObject())
    {
        const auto nextType = d->getProperty("deviceType").toString();
        if (nextType.isNotEmpty() && nextType != dm->getCurrentAudioDeviceType())
            dm->setCurrentAudioDeviceType(nextType, true);

        if (auto* typeObj = dm->getCurrentDeviceTypeObject())
            typeObj->scanForDevices();

        auto setup = dm->getAudioDeviceSetup();
        if (d->hasProperty("outputDeviceName"))
        {
            const auto outName = d->getProperty("outputDeviceName").toString();
            if (outName.isNotEmpty())
                setup.outputDeviceName = outName;
        }
        if (d->hasProperty("sampleRate"))
        {
            const double sr = static_cast<double>(d->getProperty("sampleRate"));
            if (sr >= 8000.0)
                setup.sampleRate = sr;
        }
        if (d->hasProperty("bufferSize"))
        {
            const int bs = static_cast<int>(d->getProperty("bufferSize"));
            if (bs >= 16)
                setup.bufferSize = bs;
        }

        const auto err = dm->setAudioDeviceSetup(setup, true);
        if (err.isNotEmpty())
        {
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

    return bridgeGetAudioDeviceStateJson();
}

void registerBridge()
{
    auto& cb = StageOnStandaloneHooks::getCallbacks();
    cb.getDeviceManager = &bridgeGetDeviceManager;
    cb.showAudioSettings = &bridgeShowAudioSettings;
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
