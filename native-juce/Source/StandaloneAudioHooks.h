#pragma once

#include <juce_audio_devices/juce_audio_devices.h>
#include <juce_core/juce_core.h>

namespace StageOnStandaloneHooks
{
struct Callbacks
{
    juce::AudioDeviceManager* (*getDeviceManager)() = nullptr;
    void (*showAudioSettings)() = nullptr;
    bool (*openControlPanel)() = nullptr;
    juce::String (*getAudioDeviceStateJson)() = nullptr;
    juce::String (*setAudioDeviceSettings)(const juce::String& json) = nullptr;
};

inline Callbacks& getCallbacks()
{
    static Callbacks callbacks;
    return callbacks;
}

inline bool isStandaloneAvailable()
{
    return getCallbacks().getDeviceManager != nullptr;
}

inline juce::AudioDeviceManager* getDeviceManager()
{
    if (auto fn = getCallbacks().getDeviceManager)
        return fn();
    return nullptr;
}

inline void showAudioSettings()
{
    if (auto fn = getCallbacks().showAudioSettings)
        fn();
}

inline bool openControlPanel()
{
    if (auto fn = getCallbacks().openControlPanel)
        return fn();
    return false;
}

inline juce::String getAudioDeviceStateJson()
{
    if (auto fn = getCallbacks().getAudioDeviceStateJson)
        return fn();
    return "{}";
}

inline juce::String setAudioDeviceSettings(const juce::String& json)
{
    if (auto fn = getCallbacks().setAudioDeviceSettings)
        return fn(json);
    return "{\"ok\":false,\"error\":\"Configuracao nativa indisponivel no modo plugin.\"}";
}
} // namespace StageOnStandaloneHooks
