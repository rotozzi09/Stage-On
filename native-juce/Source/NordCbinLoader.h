#pragma once

#include "SoundFontLoader.h"

#include <juce_core/juce_core.h>

#include <cstdint>
#include <vector>

namespace stageon
{
struct NordCbinInfo
{
    bool validCbinHeader = false;
    bool isCompressedPayload = true;
    juce::String magic;           // e.g. "CBIN"
    juce::String subformat;       // "npno", "nsmp", "nsmp3", "nsmp4"
    uint32_t formatVersion = 0;
    uint32_t declaredSize = 0;
    uint32_t payloadOffset = 0;
    uint32_t sampleRate = 44100;
    juce::String instrumentName;
    int detectedChunks = 0;
};

class NordCbinLoader
{
public:
    static bool isNordExtension(const juce::String& extensionLower);

    static InstrumentLoadResult loadFromFile(const juce::File& file);
    static InstrumentLoadResult loadFromMemory(const void* data,
                                               size_t sizeBytes,
                                               const juce::String& fileName);

private:
    static NordCbinInfo inspectHeader(const uint8_t* bytes,
                                      size_t sizeBytes,
                                      const juce::String& ext);
};
} // namespace stageon
