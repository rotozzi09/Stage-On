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
    obj->setProperty("outputDeviceName", setup.outputDeviceName);
    obj->setProperty("inputDeviceName", setup.inputDeviceName);
    obj->setProperty("sampleRate", setup.sampleRate);
    obj->setProperty("bufferSize", setup.bufferSize);
    return juce::JSON::toString(juce::var(obj));
}

void registerBridge()
{
    auto& cb = StageOnStandaloneHooks::getCallbacks();
    cb.getDeviceManager = &bridgeGetDeviceManager;
    cb.showAudioSettings = &bridgeShowAudioSettings;
    cb.getAudioDeviceStateJson = &bridgeGetAudioDeviceStateJson;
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
