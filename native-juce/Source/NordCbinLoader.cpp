#include "NordCbinLoader.h"
#include "NordBankDecoder.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <map>
#include <memory>
#include <tuple>

namespace stageon
{
namespace
{
using SliceKey = std::tuple<uint32_t, uint32_t, uint32_t, uint32_t, uint32_t>;

juce::String toJuceString(const std::string& s)
{
    return juce::String::fromUTF8(s.data(), static_cast<int>(s.size()));
}

std::shared_ptr<const SampleBufferAsset> buildOrReuseAsset(
    const std::vector<int16_t>& pcm,
    uint32_t startL,
    uint32_t endL,
    bool isStereo,
    uint32_t startR,
    uint32_t endR,
    uint32_t sampleRate,
    const juce::String& fileName,
    std::map<SliceKey, std::shared_ptr<const SampleBufferAsset>>& cache,
    size_t& totalEstimatedBytes)
{
    const size_t totalPcm = pcm.size();
    const uint32_t clampedStartL = std::min<uint32_t>(startL, static_cast<uint32_t>(totalPcm));
    const uint32_t clampedEndL = std::min<uint32_t>(endL, static_cast<uint32_t>(totalPcm));
    if (clampedEndL <= clampedStartL)
        return nullptr;

    uint32_t clampedStartR = 0;
    uint32_t clampedEndR = 0;
    if (isStereo)
    {
        clampedStartR = std::min<uint32_t>(startR, static_cast<uint32_t>(totalPcm));
        clampedEndR = std::min<uint32_t>(endR, static_cast<uint32_t>(totalPcm));
        if (clampedEndR <= clampedStartR)
            isStereo = false;
    }

    const SliceKey key = std::make_tuple(
        clampedStartL,
        clampedEndL,
        isStereo ? clampedStartR : 0u,
        isStereo ? clampedEndR : 0u,
        sampleRate);

    auto cachedIt = cache.find(key);
    if (cachedIt != cache.end())
        return cachedIt->second;

    const int framesL = static_cast<int>(clampedEndL - clampedStartL);
    const int framesR = isStereo ? static_cast<int>(clampedEndR - clampedStartR) : 0;
    const int numFrames = isStereo ? std::min(framesL, framesR) : framesL;
    if (numFrames <= 0)
        return nullptr;

    auto asset = std::make_shared<SampleBufferAsset>();
    asset->buffer.setSize(isStereo ? 2 : 1, numFrames, false, false, true);
    asset->sampleRate = (sampleRate >= 8000u && sampleRate <= 192000u)
                            ? static_cast<double>(sampleRate)
                            : 44100.0;
    asset->fileName = fileName;

    constexpr float kInvInt16 = 1.0f / 32768.0f;
    float* dstL = asset->buffer.getWritePointer(0);
    for (int i = 0; i < numFrames; ++i)
        dstL[i] = static_cast<float>(pcm[static_cast<size_t>(clampedStartL) + static_cast<size_t>(i)]) * kInvInt16;

    if (isStereo)
    {
        float* dstR = asset->buffer.getWritePointer(1);
        for (int i = 0; i < numFrames; ++i)
            dstR[i] = static_cast<float>(pcm[static_cast<size_t>(clampedStartR) + static_cast<size_t>(i)]) * kInvInt16;
    }

    totalEstimatedBytes += asset->memoryBytes();
    cache.emplace(key, asset);
    return asset;
}

bool isStereoZonePair(const nord::Sf2Zone& a, const nord::Sf2Zone& b) noexcept
{
    if (std::abs(a.pan - (-1.0f)) > 0.01f || std::abs(b.pan - 1.0f) > 0.01f)
        return false;

    if (a.keyLo != b.keyLo || a.keyHi != b.keyHi)
        return false;

    if (a.velLo != b.velLo || a.velHi != b.velHi)
        return false;

    if (a.rootKey != b.rootKey || a.sampleRate != b.sampleRate)
        return false;

    if (a.end <= a.start || b.end <= b.start)
        return false;

    return (a.end - a.start) == (b.end - b.start);
}

void populateZoneCommon(InstrumentZone& out,
                        const nord::Sf2Zone& src,
                        const std::shared_ptr<const SampleBufferAsset>& asset,
                        float pan) noexcept
{
    out.keyLo = std::clamp(src.keyLo, 0, 127);
    out.keyHi = std::clamp(src.keyHi, 0, 127);
    out.velLo = std::clamp(src.velLo, 0, 127);
    out.velHi = std::clamp(src.velHi, 0, 127);

    out.rootKey = std::clamp(src.rootKey, 0, 127);
    out.coarseTune = static_cast<float>(src.coarseTune);
    out.fineTune = static_cast<float>(src.fineTune + src.chCorrection);
    out.scaleTuning = static_cast<float>(src.scaleTuning > 0 ? src.scaleTuning : 100);

    out.gain = std::max(0.0f, src.attenuationGain);
    out.pan = std::clamp(pan, -1.0f, 1.0f);

    const int numFrames = asset->buffer.getNumSamples();
    const bool wantsLoop = (src.sampleModes == 1 || src.sampleModes == 3);
    int relLoopStart = 0;
    int relLoopEnd = numFrames;

    if (wantsLoop && src.loopEnd > src.loopStart && src.loopStart >= src.start && src.loopEnd <= src.end)
    {
        relLoopStart = std::clamp(static_cast<int>(src.loopStart - src.start), 0, numFrames);
        relLoopEnd = std::clamp(static_cast<int>(src.loopEnd - src.start), 0, numFrames);
    }

    if (wantsLoop && relLoopEnd > relLoopStart + 1)
    {
        out.loopEnabled = true;
        out.loopStart = relLoopStart;
        out.loopEnd = relLoopEnd;
    }
    else
    {
        out.loopEnabled = false;
        out.loopStart = 0;
        out.loopEnd = numFrames;
    }

    out.delaySec = 0.0f;
    out.attackSec = std::max(0.0005f, src.attackSec);
    out.holdSec = std::max(0.0f, src.holdSec);
    out.decaySec = std::max(0.001f, src.decaySec);
    out.sustainLevel = std::clamp(src.sustainLevel, 0.0f, 1.0f);
    out.releaseSec = std::max(0.005f, src.releaseSec);

    out.filterCutoffHz = (src.filterFcHz > 20.0f && src.filterFcHz < 19000.0f)
                             ? src.filterFcHz
                             : -1.0f;
    out.asset = asset;
}
} // namespace

bool NordCbinLoader::isNordExtension(const juce::String& extensionLower)
{
    return extensionLower == "npno"
        || extensionLower == "nsmp"
        || extensionLower == "nsmp3"
        || extensionLower == "nsmp4";
}

NordCbinInfo NordCbinLoader::inspectHeader(const uint8_t* bytes,
                                           size_t sizeBytes,
                                           const juce::String& ext)
{
    NordCbinInfo info;
    info.subformat = ext;

    if (bytes == nullptr || sizeBytes < 16)
        return info;

    const auto meta = nord::NordBankDecoder::inspectCbinHeader(bytes, sizeBytes);
    info.validCbinHeader = meta.valid;
    info.magic = meta.valid ? juce::String("CBIN") : juce::String();
    if (!meta.formatTag.empty())
        info.subformat = toJuceString(meta.formatTag);
    info.formatVersion = meta.contentVersion;
    info.instrumentName = toJuceString(meta.bankName);
    info.detectedChunks = static_cast<int>(meta.zonesCount);
    return info;
}

InstrumentLoadResult NordCbinLoader::loadFromFile(const juce::File& file)
{
    InstrumentLoadResult res;
    res.status = "failed";

    if (!file.existsAsFile())
    {
        res.errorMessage = "Arquivo Nord nao encontrado no disco.";
        return res;
    }

    juce::MemoryBlock raw;
    if (!file.loadFileAsData(raw) || raw.getSize() == 0)
    {
        res.errorMessage = "Nao foi possivel ler o arquivo Nord completo do disco.";
        return res;
    }

    return loadFromMemory(raw.getData(), raw.getSize(), file.getFileName());
}

InstrumentLoadResult NordCbinLoader::loadFromMemory(const void* data,
                                                    size_t sizeBytes,
                                                    const juce::String& fileName)
{
    InstrumentLoadResult res;
    res.status = "failed";

    const auto ext = fileName.fromLastOccurrenceOf(".", false, false).toLowerCase();

    if (data == nullptr || sizeBytes == 0)
    {
        res.errorMessage = "Arquivo Nord vazio ou ilegivel.";
        return res;
    }

    std::string errMsg;
    const auto bank = nord::NordBankDecoder::parseFromMemory(fileName.toStdString(),
                                                             data,
                                                             sizeBytes,
                                                             &errMsg);
    if (bank == nullptr || bank->empty())
    {
        const auto info = inspectHeader(static_cast<const uint8_t*>(data), sizeBytes, ext);
        juce::String detail = errMsg.empty()
                                  ? juce::String("Falha ao decodificar container Nord CBIN.")
                                  : toJuceString(errMsg);
        if (info.validCbinHeader)
        {
            detail += " (subformato: " + info.subformat
                    + ", versao: " + juce::String(static_cast<int>(info.formatVersion)) + ")";
        }
        res.errorMessage = detail;
        return res;
    }

    const auto& pcm = bank->getSamples();
    const auto& presets = bank->getPresets();

    auto inst = std::make_shared<LoadedInstrument>();
    inst->fileName = fileName;
    inst->format = ext.isNotEmpty() ? ext : juce::String("nord");
    inst->bankName = toJuceString(bank->getBankName());
    if (inst->bankName.isEmpty())
        inst->bankName = fileName.upToLastOccurrenceOf(".", false, false);

    inst->availablePresets.reserve(presets.size());
    for (const auto& p : presets)
    {
        Sf2PresetInfo pi;
        pi.bank = p.bank;
        pi.preset = p.preset;
        pi.name = toJuceString(p.name);
        if (pi.name.isEmpty())
            pi.name = inst->bankName;
        inst->availablePresets.push_back(std::move(pi));
    }

    const auto& primaryPreset = presets.front();
    inst->bank = primaryPreset.bank;
    inst->preset = primaryPreset.preset;
    inst->presetName = toJuceString(primaryPreset.name);
    if (inst->presetName.isEmpty())
        inst->presetName = inst->bankName;

    std::map<SliceKey, std::shared_ptr<const SampleBufferAsset>> assetCache;
    size_t estimatedBytes = 0;

    const auto& srcZones = primaryPreset.zones;
    inst->zones.reserve(srcZones.size());

    for (size_t i = 0; i < srcZones.size();)
    {
        const auto& zL = srcZones[i];
        const bool pairedStereo = (i + 1 < srcZones.size()) && isStereoZonePair(zL, srcZones[i + 1]);

        if (pairedStereo)
        {
            const auto& zR = srcZones[i + 1];
            auto asset = buildOrReuseAsset(pcm,
                                           zL.start,
                                           zL.end,
                                           true,
                                           zR.start,
                                           zR.end,
                                           zL.sampleRate,
                                           fileName,
                                           assetCache,
                                           estimatedBytes);
            if (asset != nullptr)
            {
                InstrumentZone iz;
                populateZoneCommon(iz, zL, asset, 0.0f);
                inst->zones.push_back(std::move(iz));
            }
            i += 2;
        }
        else
        {
            auto asset = buildOrReuseAsset(pcm,
                                           zL.start,
                                           zL.end,
                                           false,
                                           0u,
                                           0u,
                                           zL.sampleRate,
                                           fileName,
                                           assetCache,
                                           estimatedBytes);
            if (asset != nullptr)
            {
                InstrumentZone iz;
                populateZoneCommon(iz, zL, asset, zL.pan);
                inst->zones.push_back(std::move(iz));
            }
            ++i;
        }
    }

    if (inst->zones.empty())
    {
        res.errorMessage = "Arquivo Nord decodificado sem zonas de audio validas.";
        return res;
    }

    inst->estimatedBytes = estimatedBytes;
    res.status = "loaded";
    res.instrument = std::move(inst);
    return res;
}
} // namespace stageon
