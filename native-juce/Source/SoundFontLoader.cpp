#include "SoundFontLoader.h"
#include "NordCbinLoader.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <map>
#include <set>

extern "C" int stb_vorbis_decode_memory(const unsigned char* mem,
                                        int len,
                                        int* channels,
                                        int* sample_rate,
                                        short** output);

namespace stageon
{
namespace
{
// SoundFont 2 / 3 generator operators
constexpr uint16_t kGenStartAddrsOffset = 0;
constexpr uint16_t kGenEndAddrsOffset = 1;
constexpr uint16_t kGenStartLoopAddrsOffset = 2;
constexpr uint16_t kGenEndLoopAddrsOffset = 3;
constexpr uint16_t kGenStartAddrsCoarseOffset = 4;
constexpr uint16_t kGenInitialFilterFc = 8;
constexpr uint16_t kGenEndAddrsCoarseOffset = 12;
constexpr uint16_t kGenPan = 17;
constexpr uint16_t kGenDelayVolEnv = 33;
constexpr uint16_t kGenAttackVolEnv = 34;
constexpr uint16_t kGenHoldVolEnv = 35;
constexpr uint16_t kGenDecayVolEnv = 36;
constexpr uint16_t kGenSustainVolEnv = 37;
constexpr uint16_t kGenReleaseVolEnv = 38;
constexpr uint16_t kGenInstrument = 41;
constexpr uint16_t kGenKeyRange = 43;
constexpr uint16_t kGenVelRange = 44;
constexpr uint16_t kGenStartLoopAddrsCoarseOffset = 45;
constexpr uint16_t kGenInitialAttenuation = 48;
constexpr uint16_t kGenEndLoopAddrsCoarseOffset = 50;
constexpr uint16_t kGenCoarseTune = 51;
constexpr uint16_t kGenFineTune = 52;
constexpr uint16_t kGenSampleId = 53;
constexpr uint16_t kGenSampleModes = 54;
constexpr uint16_t kGenScaleTuning = 56;
constexpr uint16_t kGenOverridingRootKey = 58;

// SoundFont sampleType bit flags
constexpr uint16_t kSfSampleRight = 0x0002;
constexpr uint16_t kSfSampleLeft = 0x0004;
constexpr uint16_t kSf3VorbisFlag = 0x0010;
constexpr uint16_t kSf2RomFlag = 0x8000;

inline bool isPianoText(const juce::String& s)
{
    const auto lower = s.toLowerCase();
    return lower.contains("piano")
        || lower.contains("grand")
        || lower.contains("upright")
        || lower.contains("rhodes")
        || lower.contains("wurl")
        || lower.contains("clav")
        || lower.contains("harpsi")
        || lower.contains("honky")
        || lower.contains("epiano")
        || lower.contains("e-piano")
        || lower.contains("steinway")
        || lower.contains("yamaha")
        || lower.contains("bosendorfer")
        || lower.contains("fazioli")
        || lower.contains("kawai")
        || lower.contains("pno");
}

uint16_t readU16LE(const uint8_t* p)
{
    return static_cast<uint16_t>(p[0] | (static_cast<uint16_t>(p[1]) << 8));
}

int16_t readS16LE(const uint8_t* p)
{
    return static_cast<int16_t>(readU16LE(p));
}

uint32_t readU32LE(const uint8_t* p)
{
    return static_cast<uint32_t>(p[0])
         | (static_cast<uint32_t>(p[1]) << 8)
         | (static_cast<uint32_t>(p[2]) << 16)
         | (static_cast<uint32_t>(p[3]) << 24);
}

bool fourCCEquals(const uint8_t* p, const char* tag)
{
    return p[0] == static_cast<uint8_t>(tag[0])
        && p[1] == static_cast<uint8_t>(tag[1])
        && p[2] == static_cast<uint8_t>(tag[2])
        && p[3] == static_cast<uint8_t>(tag[3]);
}

bool hasOggMagic(const uint8_t* p, size_t available)
{
    return available >= 4 && fourCCEquals(p, "OggS");
}

juce::String readAsciiZ(const uint8_t* p, size_t maxLen)
{
    size_t len = 0;
    while (len < maxLen && p[len] != 0)
        ++len;
    return juce::String::fromUTF8(reinterpret_cast<const char*>(p), static_cast<int>(len)).trim();
}

float timecentsToSeconds(int tc, float minSec, float maxSec)
{
    if (tc <= -11999)
        return minSec;
    const double sec = std::pow(2.0, static_cast<double>(tc) / 1200.0);
    if (!std::isfinite(sec))
        return minSec;
    return static_cast<float>(std::clamp(sec, static_cast<double>(minSec), static_cast<double>(maxSec)));
}

float centsToHz(int cents)
{
    const double hz = 8.176 * std::pow(2.0, static_cast<double>(cents) / 1200.0);
    return static_cast<float>(std::clamp(hz, 40.0, 20000.0));
}

size_t computeEstimatedBytes(const std::vector<InstrumentZone>& zones)
{
    std::set<const SampleBufferAsset*> uniqueAssets;
    size_t total = 0;
    for (const auto& z : zones)
    {
        if (z.asset && uniqueAssets.insert(z.asset.get()).second)
            total += z.asset->memoryBytes();
    }
    return total;
}

struct Sf2Gen
{
    uint16_t oper = 0;
    uint16_t rawU16 = 0;
    int16_t rawS16 = 0;
    uint8_t lo = 0;
    uint8_t hi = 0;
};

struct Sf2Bag
{
    uint16_t genNdx = 0;
    uint16_t modNdx = 0;
};

struct Sf2PresetHeader
{
    juce::String name;
    uint16_t preset = 0;
    uint16_t bank = 0;
    uint16_t presetBagNdx = 0;
};

struct Sf2InstHeader
{
    juce::String name;
    uint16_t instBagNdx = 0;
};

struct Sf2SampleHeader
{
    juce::String name;
    uint32_t start = 0;
    uint32_t end = 0;
    uint32_t startLoop = 0;
    uint32_t endLoop = 0;
    uint32_t sampleRate = 44100;
    uint8_t originalPitch = 60;
    int8_t pitchCorrection = 0;
    uint16_t sampleLink = 0;
    uint16_t sampleType = 0;
};

std::map<uint16_t, Sf2Gen> collectZoneGens(const std::vector<Sf2Gen>& gens, size_t start, size_t end)
{
    std::map<uint16_t, Sf2Gen> out;
    const size_t safeEnd = std::min(end, gens.size());
    for (size_t i = start; i < safeEnd; ++i)
        out[gens[i].oper] = gens[i];
    return out;
}

std::map<uint16_t, Sf2Gen> mergeZoneGens(const std::map<uint16_t, Sf2Gen>& base,
                                         const std::map<uint16_t, Sf2Gen>& over)
{
    std::map<uint16_t, Sf2Gen> out = base;
    for (const auto& kv : over)
        out[kv.first] = kv.second;
    return out;
}

int getSignedGen(const std::map<uint16_t, Sf2Gen>& m, uint16_t oper, int fallback = 0)
{
    const auto it = m.find(oper);
    return it != m.end() ? static_cast<int>(it->second.rawS16) : fallback;
}

int getUnsignedGen(const std::map<uint16_t, Sf2Gen>& m, uint16_t oper, int fallback = 0)
{
    const auto it = m.find(oper);
    return it != m.end() ? static_cast<int>(it->second.rawU16) : fallback;
}

std::shared_ptr<const SampleBufferAsset> decodeVorbisMemory(const uint8_t* data,
                                                            size_t byteLen,
                                                            const juce::String& name,
                                                            double fallbackSampleRate)
{
    if (data == nullptr || byteLen == 0 || byteLen > static_cast<size_t>(std::numeric_limits<int>::max()))
        return nullptr;

    int ch = 0;
    int sr = 0;
    short* decoded = nullptr;
    const int frames = stb_vorbis_decode_memory(
        data,
        static_cast<int>(byteLen),
        &ch,
        &sr,
        &decoded);

    if (frames <= 0 || decoded == nullptr || ch <= 0)
    {
        if (decoded != nullptr)
            std::free(decoded);
        return nullptr;
    }

    auto asset = std::make_shared<SampleBufferAsset>();
    asset->sampleRate = sr > 0 ? static_cast<double>(sr) : fallbackSampleRate;
    asset->fileName = name;
    const int outCh = std::min(2, ch);
    asset->buffer.setSize(outCh, frames);

    for (int f = 0; f < frames; ++f)
    {
        for (int c = 0; c < outCh; ++c)
        {
            const float sample = static_cast<float>(decoded[f * ch + c]) / 32768.0f;
            asset->buffer.setSample(c, f, sample);
        }
    }

    std::free(decoded);
    return asset;
}

std::shared_ptr<const SampleBufferAsset> combineStereoPair(const std::shared_ptr<const SampleBufferAsset>& left,
                                                           const std::shared_ptr<const SampleBufferAsset>& right)
{
    if (!left || !right)
        return nullptr;

    const int frames = std::min(left->buffer.getNumSamples(), right->buffer.getNumSamples());
    if (frames < 4)
        return nullptr;

    auto stereo = std::make_shared<SampleBufferAsset>();
    stereo->sampleRate = left->sampleRate;
    stereo->fileName = left->fileName;
    stereo->buffer.setSize(2, frames);
    stereo->buffer.copyFrom(0, 0, left->buffer, 0, 0, frames);
    stereo->buffer.copyFrom(1, 0, right->buffer, right->buffer.getNumChannels() > 1 ? 1 : 0, 0, frames);
    return stereo;
}

std::shared_ptr<const SampleBufferAsset> decodeStandardAudioMemory(const void* data,
                                                                   size_t byteLen,
                                                                   const juce::String& fileName,
                                                                   juce::AudioFormatManager& formatManager)
{
    if (data == nullptr || byteLen == 0)
        return nullptr;

    auto stream = std::make_unique<juce::MemoryInputStream>(data, byteLen, false);
    if (auto reader = std::unique_ptr<juce::AudioFormatReader>(formatManager.createReaderFor(std::move(stream))))
    {
        const auto maxFrames = static_cast<juce::int64>(std::max(1.0, reader->sampleRate) * 240.0);
        const auto numSamples = static_cast<int>(std::min<juce::int64>(reader->lengthInSamples, maxFrames));
        if (numSamples > 0)
        {
            auto asset = std::make_shared<SampleBufferAsset>();
            asset->sampleRate = reader->sampleRate > 0.0 ? reader->sampleRate : 44100.0;
            asset->fileName = fileName;
            const int outCh = static_cast<int>(std::max<unsigned int>(1u, std::min<unsigned int>(2u, reader->numChannels)));
            asset->buffer.setSize(outCh, numSamples);
            reader->read(&asset->buffer, 0, numSamples, 0, true, outCh > 1);
            return asset;
        }
    }

    return decodeVorbisMemory(static_cast<const uint8_t*>(data), byteLen, fileName, 44100.0);
}

std::shared_ptr<const SampleBufferAsset> decodeStandardAudioFile(const juce::File& file,
                                                                 juce::AudioFormatManager& formatManager)
{
    if (!file.existsAsFile())
        return nullptr;

    if (auto reader = std::unique_ptr<juce::AudioFormatReader>(formatManager.createReaderFor(file)))
    {
        const auto maxFrames = static_cast<juce::int64>(std::max(1.0, reader->sampleRate) * 240.0);
        const auto numSamples = static_cast<int>(std::min<juce::int64>(reader->lengthInSamples, maxFrames));
        if (numSamples > 0)
        {
            auto asset = std::make_shared<SampleBufferAsset>();
            asset->sampleRate = reader->sampleRate > 0.0 ? reader->sampleRate : 44100.0;
            asset->fileName = file.getFileName();
            const int outCh = static_cast<int>(std::max<unsigned int>(1u, std::min<unsigned int>(2u, reader->numChannels)));
            asset->buffer.setSize(outCh, numSamples);
            reader->read(&asset->buffer, 0, numSamples, 0, true, outCh > 1);
            return asset;
        }
    }

    juce::MemoryBlock raw;
    if (file.loadFileAsData(raw) && raw.getSize() > 0)
        return decodeVorbisMemory(static_cast<const uint8_t*>(raw.getData()), raw.getSize(), file.getFileName(), 44100.0);

    return nullptr;
}

InstrumentLoadResult parseSoundFont2or3(const uint8_t* bytes,
                                         size_t sizeBytes,
                                         const juce::String& fileName,
                                         bool isSf3Hint,
                                         int requestedBank,
                                         int requestedPreset)
{
    InstrumentLoadResult res;
    res.status = "failed";

    if (bytes == nullptr || sizeBytes < 12)
    {
        res.errorMessage = "Arquivo SoundFont invalido ou muito pequeno.";
        return res;
    }

    if (!fourCCEquals(bytes, "RIFF") || !fourCCEquals(bytes + 8, "sfbk"))
    {
        res.errorMessage = "Cabecalho RIFF/sfbk ausente no SoundFont.";
        return res;
    }

    struct ChunkSlice { size_t offset = 0; size_t length = 0; bool valid = false; };
    ChunkSlice smpl, sm24, phdr, pbag, pgen, inst, ibag, igen, shdr;
    uint16_t ifilMajor = 2;
    juce::String bankName;

    const size_t riffSize = static_cast<size_t>(readU32LE(bytes + 4));
    const size_t endLimit = (riffSize > 0 && riffSize + 8 <= sizeBytes) ? riffSize + 8 : sizeBytes;
    size_t pos = 12;

    while (pos + 8 <= endLimit)
    {
        const uint8_t* ch = bytes + pos;
        const size_t chSize = static_cast<size_t>(readU32LE(ch + 4));
        const size_t dataStart = pos + 8;
        const size_t dataEnd = std::min(sizeBytes, dataStart + chSize);

        if (fourCCEquals(ch, "LIST") && dataStart + 4 <= dataEnd)
        {
            const bool isInfo = fourCCEquals(bytes + dataStart, "INFO");
            const bool isSdta = fourCCEquals(bytes + dataStart, "sdta");
            const bool isPdta = fourCCEquals(bytes + dataStart, "pdta");
            size_t subPos = dataStart + 4;

            while (subPos + 8 <= dataEnd)
            {
                const uint8_t* sub = bytes + subPos;
                const size_t subSize = static_cast<size_t>(readU32LE(sub + 4));
                const size_t subData = subPos + 8;
                const size_t safeLen = subData <= dataEnd ? std::min(subSize, dataEnd - subData) : 0;

                if (isInfo)
                {
                    if (fourCCEquals(sub, "ifil") && safeLen >= 4)
                        ifilMajor = readU16LE(bytes + subData);
                    else if (fourCCEquals(sub, "INAM") && safeLen > 0)
                        bankName = readAsciiZ(bytes + subData, safeLen);
                }
                else if (isSdta)
                {
                    if (fourCCEquals(sub, "smpl"))
                        smpl = { subData, safeLen, true };
                    else if (fourCCEquals(sub, "sm24"))
                        sm24 = { subData, safeLen, true };
                }
                else if (isPdta)
                {
                    if (fourCCEquals(sub, "phdr"))      phdr = { subData, safeLen, true };
                    else if (fourCCEquals(sub, "pbag")) pbag = { subData, safeLen, true };
                    else if (fourCCEquals(sub, "pgen")) pgen = { subData, safeLen, true };
                    else if (fourCCEquals(sub, "inst")) inst = { subData, safeLen, true };
                    else if (fourCCEquals(sub, "ibag")) ibag = { subData, safeLen, true };
                    else if (fourCCEquals(sub, "igen")) igen = { subData, safeLen, true };
                    else if (fourCCEquals(sub, "shdr")) shdr = { subData, safeLen, true };
                }

                const size_t next = subData + subSize + (subSize & 1u);
                if (next <= subPos)
                    break;
                subPos = next;
            }
        }

        const size_t next = dataStart + chSize + (chSize & 1u);
        if (next <= pos)
            break;
        pos = next;
    }

    if (!smpl.valid || smpl.length < 2
        || !phdr.valid || !pbag.valid || !pgen.valid
        || !inst.valid || !ibag.valid || !igen.valid || !shdr.valid)
    {
        res.errorMessage = "Estrutura interna SF2/SF3 incompleta (faltam chunks pdta ou sdta/smpl).";
        return res;
    }

    const bool isSf3 = isSf3Hint || (ifilMajor >= 3);

    std::vector<Sf2PresetHeader> presets;
    const size_t phdrCount = phdr.length / 38;
    presets.reserve(phdrCount);
    for (size_t i = 0; i < phdrCount; ++i)
    {
        const uint8_t* p = bytes + phdr.offset + i * 38;
        Sf2PresetHeader h;
        h.name = readAsciiZ(p, 20);
        h.preset = readU16LE(p + 20);
        h.bank = readU16LE(p + 22);
        h.presetBagNdx = readU16LE(p + 24);
        presets.push_back(std::move(h));
    }

    std::vector<Sf2Bag> pbags;
    const size_t pbagCount = pbag.length / 4;
    pbags.reserve(pbagCount);
    for (size_t i = 0; i < pbagCount; ++i)
    {
        const uint8_t* p = bytes + pbag.offset + i * 4;
        pbags.push_back({ readU16LE(p), readU16LE(p + 2) });
    }

    std::vector<Sf2Gen> pgens;
    const size_t pgenCount = pgen.length / 4;
    pgens.reserve(pgenCount);
    for (size_t i = 0; i < pgenCount; ++i)
    {
        const uint8_t* p = bytes + pgen.offset + i * 4;
        pgens.push_back({ readU16LE(p), readU16LE(p + 2), readS16LE(p + 2), p[2], p[3] });
    }

    std::vector<Sf2InstHeader> insts;
    const size_t instCount = inst.length / 22;
    insts.reserve(instCount);
    for (size_t i = 0; i < instCount; ++i)
    {
        const uint8_t* p = bytes + inst.offset + i * 22;
        insts.push_back({ readAsciiZ(p, 20), readU16LE(p + 20) });
    }

    std::vector<Sf2Bag> ibags;
    const size_t ibagCount = ibag.length / 4;
    ibags.reserve(ibagCount);
    for (size_t i = 0; i < ibagCount; ++i)
    {
        const uint8_t* p = bytes + ibag.offset + i * 4;
        ibags.push_back({ readU16LE(p), readU16LE(p + 2) });
    }

    std::vector<Sf2Gen> igens;
    const size_t igenCount = igen.length / 4;
    igens.reserve(igenCount);
    for (size_t i = 0; i < igenCount; ++i)
    {
        const uint8_t* p = bytes + igen.offset + i * 4;
        igens.push_back({ readU16LE(p), readU16LE(p + 2), readS16LE(p + 2), p[2], p[3] });
    }

    std::vector<Sf2SampleHeader> shdrs;
    const size_t shdrCount = shdr.length / 46;
    shdrs.reserve(shdrCount);
    for (size_t i = 0; i < shdrCount; ++i)
    {
        const uint8_t* p = bytes + shdr.offset + i * 46;
        Sf2SampleHeader s;
        s.name = readAsciiZ(p, 20);
        s.start = readU32LE(p + 20);
        s.end = readU32LE(p + 24);
        s.startLoop = readU32LE(p + 28);
        s.endLoop = readU32LE(p + 32);
        s.sampleRate = readU32LE(p + 36);
        s.originalPitch = p[40];
        s.pitchCorrection = static_cast<int8_t>(p[41]);
        s.sampleLink = readU16LE(p + 42);
        s.sampleType = readU16LE(p + 44);
        shdrs.push_back(std::move(s));
    }

    if (presets.size() < 2 || insts.size() < 2 || shdrs.size() < 2)
    {
        res.errorMessage = "SoundFont sem presets, instrumentos ou samples validos.";
        return res;
    }

    // Build sorted preset catalog for UI Bank + Preset selector
    std::vector<size_t> candidateOrder;
    std::vector<Sf2PresetInfo> presetCatalog;
    for (size_t i = 0; i + 1 < presets.size(); ++i)
    {
        candidateOrder.push_back(i);
        presetCatalog.push_back({
            static_cast<int>(presets[i].bank),
            static_cast<int>(presets[i].preset),
            presets[i].name.isNotEmpty() ? presets[i].name : ("Preset " + juce::String(static_cast<int>(presets[i].preset)))
        });
    }

    std::sort(presetCatalog.begin(), presetCatalog.end(), [](const Sf2PresetInfo& a, const Sf2PresetInfo& b)
    {
        if (a.bank != b.bank) return a.bank < b.bank;
        return a.preset < b.preset;
    });

    std::sort(candidateOrder.begin(), candidateOrder.end(), [&](size_t a, size_t b)
    {
        const auto& pa = presets[a];
        const auto& pb = presets[b];
        const bool aReq = (requestedBank >= 0 && requestedPreset >= 0 && pa.bank == requestedBank && pa.preset == requestedPreset);
        const bool bReq = (requestedBank >= 0 && requestedPreset >= 0 && pb.bank == requestedBank && pb.preset == requestedPreset);
        if (aReq != bReq) return aReq;

        const int scoreA = pa.bank == 0 ? 0 : (pa.bank == 128 ? 2 : 1);
        const int scoreB = pb.bank == 0 ? 0 : (pb.bank == 128 ? 2 : 1);
        if (scoreA != scoreB) return scoreA < scoreB;
        if (pa.bank != pb.bank) return pa.bank < pb.bank;
        return pa.preset < pb.preset;
    });

    const size_t totalSmplPcmSamples = smpl.length / 2;
    const bool hasSm24 = sm24.valid && sm24.length >= totalSmplPcmSamples;
    std::map<juce::String, std::shared_ptr<const SampleBufferAsset>> sampleCache;

    auto getSampleAsset = [&](size_t sampleIdx,
                              uint32_t sStart,
                              uint32_t sEnd,
                              bool compressedVorbis,
                              const Sf2SampleHeader& sHeader) -> std::shared_ptr<const SampleBufferAsset>
    {
        const juce::String cacheKey = juce::String(static_cast<int>(sampleIdx))
            + ":" + juce::String(static_cast<int64_t>(sStart))
            + ":" + juce::String(static_cast<int64_t>(sEnd))
            + ":" + (compressedVorbis ? "v" : (hasSm24 ? "p24" : "p16"));

        const auto found = sampleCache.find(cacheKey);
        if (found != sampleCache.end())
            return found->second;

        const double sr = (sHeader.sampleRate >= 4000 && sHeader.sampleRate <= 192000)
                        ? static_cast<double>(sHeader.sampleRate)
                        : 44100.0;

        std::shared_ptr<const SampleBufferAsset> decoded;

        if (compressedVorbis)
        {
            if (sStart < smpl.length && sEnd > sStart)
            {
                const size_t safeEnd = std::min<size_t>(smpl.length, sEnd);
                const size_t byteLen = safeEnd - sStart;
                decoded = decodeVorbisMemory(bytes + smpl.offset + sStart, byteLen, sHeader.name, sr);
            }
        }
        else
        {
            if (sStart < totalSmplPcmSamples && sEnd > sStart + 1)
            {
                const size_t safeEnd = std::min<size_t>(totalSmplPcmSamples, sEnd);
                const int frameCount = static_cast<int>(safeEnd - sStart);
                if (frameCount >= 2)
                {
                    auto asset = std::make_shared<SampleBufferAsset>();
                    asset->sampleRate = sr;
                    asset->fileName = sHeader.name;
                    asset->buffer.setSize(1, frameCount);
                    float* dst = asset->buffer.getWritePointer(0);
                    const uint8_t* pcmBase = bytes + smpl.offset + sStart * 2;
                    if (hasSm24)
                    {
                        const uint8_t* lsbBase = bytes + sm24.offset + sStart;
                        for (int i = 0; i < frameCount; ++i)
                        {
                            const int32_t hi16 = static_cast<int32_t>(readS16LE(pcmBase + i * 2));
                            const int32_t s24 = (hi16 << 8) | static_cast<int32_t>(lsbBase[i]);
                            dst[i] = static_cast<float>(s24) / 8388608.0f;
                        }
                    }
                    else
                    {
                        for (int i = 0; i < frameCount; ++i)
                            dst[i] = static_cast<float>(readS16LE(pcmBase + i * 2)) / 32768.0f;
                    }
                    decoded = asset;
                }
            }
        }

        if (decoded != nullptr)
            sampleCache[cacheKey] = decoded;

        return decoded;
    };

    for (const size_t presetIdx : candidateOrder)
    {
        const auto& presetHdr = presets[presetIdx];
        const size_t pBagStart = presetHdr.presetBagNdx;
        const size_t pBagEnd = std::min(pbags.size() > 0 ? pbags.size() - 1 : size_t(0),
                                        static_cast<size_t>(presets[presetIdx + 1].presetBagNdx));
        if (pBagStart >= pBagEnd)
            continue;

        std::vector<InstrumentZone> candidateZones;
        std::map<uint16_t, Sf2Gen> globalPresetGens;

        for (size_t pb = pBagStart; pb < pBagEnd; ++pb)
        {
            const size_t gStart = pbags[pb].genNdx;
            const size_t gEnd = pb + 1 < pbags.size() ? pbags[pb + 1].genNdx : pgens.size();
            const auto localPresetGens = collectZoneGens(pgens, gStart, gEnd);

            if (localPresetGens.find(kGenInstrument) == localPresetGens.end())
            {
                if (pb == pBagStart)
                    globalPresetGens = localPresetGens;
                continue;
            }

            const auto pGens = mergeZoneGens(globalPresetGens, localPresetGens);
            const int instIdx = getUnsignedGen(pGens, kGenInstrument, 0);
            if (instIdx < 0 || static_cast<size_t>(instIdx) + 1 >= insts.size())
                continue;

            int pKeyLo = 0, pKeyHi = 127;
            if (const auto it = pGens.find(kGenKeyRange); it != pGens.end())
            {
                pKeyLo = it->second.lo;
                pKeyHi = it->second.hi;
            }
            int pVelLo = 0, pVelHi = 127;
            if (const auto it = pGens.find(kGenVelRange); it != pGens.end())
            {
                pVelLo = it->second.lo;
                pVelHi = it->second.hi;
            }

            const auto& instHdr = insts[static_cast<size_t>(instIdx)];
            const size_t iBagStart = instHdr.instBagNdx;
            const size_t iBagEnd = std::min(ibags.size() > 0 ? ibags.size() - 1 : size_t(0),
                                            static_cast<size_t>(insts[static_cast<size_t>(instIdx) + 1].instBagNdx));
            if (iBagStart >= iBagEnd)
                continue;

            struct PendingZone
            {
                InstrumentZone zone;
                int sampleIdx = -1;
                uint16_t sampleLink = 0;
                uint16_t sampleType = 0;
                bool paired = false;
            };
            std::vector<PendingZone> instPending;

            std::map<uint16_t, Sf2Gen> globalInstGens;
            for (size_t ib = iBagStart; ib < iBagEnd; ++ib)
            {
                const size_t igStart = ibags[ib].genNdx;
                const size_t igEnd = ib + 1 < ibags.size() ? ibags[ib + 1].genNdx : igens.size();
                const auto localInstGens = collectZoneGens(igens, igStart, igEnd);

                if (localInstGens.find(kGenSampleId) == localInstGens.end())
                {
                    if (ib == iBagStart)
                        globalInstGens = localInstGens;
                    continue;
                }

                const auto iGens = mergeZoneGens(globalInstGens, localInstGens);
                const int sampleIdx = getUnsignedGen(iGens, kGenSampleId, 0);
                if (sampleIdx < 0 || static_cast<size_t>(sampleIdx) + 1 >= shdrs.size())
                    continue;

                const auto& sh = shdrs[static_cast<size_t>(sampleIdx)];
                if ((sh.sampleType & kSf2RomFlag) != 0)
                    continue;

                int iKeyLo = 0, iKeyHi = 127;
                if (const auto it = iGens.find(kGenKeyRange); it != iGens.end())
                {
                    iKeyLo = it->second.lo;
                    iKeyHi = it->second.hi;
                }
                int iVelLo = 0, iVelHi = 127;
                if (const auto it = iGens.find(kGenVelRange); it != iGens.end())
                {
                    iVelLo = it->second.lo;
                    iVelHi = it->second.hi;
                }

                const int keyLo = std::max(pKeyLo, iKeyLo);
                const int keyHi = std::min(pKeyHi, iKeyHi);
                const int velLo = std::max(pVelLo, iVelLo);
                const int velHi = std::min(pVelHi, iVelHi);
                if (keyLo > keyHi || velLo > velHi)
                    continue;

                const bool flagVorbis = (sh.sampleType & kSf3VorbisFlag) != 0;
                const bool magicOgg = (sh.start < smpl.length)
                                   && hasOggMagic(bytes + smpl.offset + sh.start, smpl.length - sh.start);
                const bool isVorbis = flagVorbis || (isSf3 && magicOgg);

                int64_t sStart = sh.start;
                int64_t sEnd = sh.end;
                int64_t lStart = sh.startLoop;
                int64_t lEnd = sh.endLoop;

                if (!isVorbis)
                {
                    const int64_t startOff = getSignedGen(iGens, kGenStartAddrsOffset)
                                           + static_cast<int64_t>(getSignedGen(iGens, kGenStartAddrsCoarseOffset)) * 32768;
                    const int64_t endOff = getSignedGen(iGens, kGenEndAddrsOffset)
                                         + static_cast<int64_t>(getSignedGen(iGens, kGenEndAddrsCoarseOffset)) * 32768;
                    const int64_t loopStartOff = getSignedGen(iGens, kGenStartLoopAddrsOffset)
                                               + static_cast<int64_t>(getSignedGen(iGens, kGenStartLoopAddrsCoarseOffset)) * 32768;
                    const int64_t loopEndOff = getSignedGen(iGens, kGenEndLoopAddrsOffset)
                                             + static_cast<int64_t>(getSignedGen(iGens, kGenEndLoopAddrsCoarseOffset)) * 32768;

                    sStart = std::clamp<int64_t>(sStart + startOff, 0, static_cast<int64_t>(totalSmplPcmSamples));
                    sEnd = std::clamp<int64_t>(sEnd + endOff, sStart, static_cast<int64_t>(totalSmplPcmSamples));
                    lStart += loopStartOff;
                    lEnd += loopEndOff;
                }

                if (sEnd <= sStart)
                    continue;

                auto asset = getSampleAsset(static_cast<size_t>(sampleIdx),
                                            static_cast<uint32_t>(sStart),
                                            static_cast<uint32_t>(sEnd),
                                            isVorbis,
                                            sh);
                if (!asset || asset->buffer.getNumSamples() < 4)
                    continue;

                const int assetFrames = asset->buffer.getNumSamples();
                const int loopMode = getUnsignedGen(iGens, kGenSampleModes, 0);

                const int relLoopStart = isVorbis
                    ? static_cast<int>(std::clamp<int64_t>(lStart, 0, assetFrames - 2))
                    : static_cast<int>(std::clamp<int64_t>(lStart - sStart, 0, assetFrames - 2));
                const int relLoopEnd = isVorbis
                    ? static_cast<int>(std::clamp<int64_t>(lEnd, relLoopStart + 1, assetFrames - 1))
                    : static_cast<int>(std::clamp<int64_t>(lEnd - sStart, relLoopStart + 1, assetFrames - 1));

                const bool hasValidLoop = (loopMode == 1 || loopMode == 3) && (relLoopEnd - relLoopStart >= 16);

                const int overrideRoot = iGens.find(kGenOverridingRootKey) != iGens.end()
                                       ? getSignedGen(iGens, kGenOverridingRootKey, -1)
                                       : -1;
                const int rawPitch = (overrideRoot >= 0 && overrideRoot <= 127)
                                   ? overrideRoot
                                   : static_cast<int>(sh.originalPitch);
                const int rootKey = (rawPitch >= 0 && rawPitch <= 127) ? rawPitch : 60;

                const float coarseTune = static_cast<float>(getSignedGen(iGens, kGenCoarseTune) + getSignedGen(pGens, kGenCoarseTune));
                const float fineTune = static_cast<float>(getSignedGen(iGens, kGenFineTune) + getSignedGen(pGens, kGenFineTune) + sh.pitchCorrection);
                const float scaleTuning = iGens.find(kGenScaleTuning) != iGens.end()
                                        ? static_cast<float>(getUnsignedGen(iGens, kGenScaleTuning, 100))
                                        : 100.0f;

                const int attenCb = std::clamp(getSignedGen(iGens, kGenInitialAttenuation) + getSignedGen(pGens, kGenInitialAttenuation), 0, 600);
                const float zoneGain = static_cast<float>(std::pow(10.0, -static_cast<double>(attenCb) / 250.0));

                const int rawPan = getSignedGen(iGens, kGenPan) + getSignedGen(pGens, kGenPan);
                const float pan = std::clamp(static_cast<float>(rawPan) / 500.0f, -1.0f, 1.0f);

                const int delayTc = getSignedGen(iGens, kGenDelayVolEnv, -12000) + getSignedGen(pGens, kGenDelayVolEnv, 0);
                const int attackTc = getSignedGen(iGens, kGenAttackVolEnv, -12000) + getSignedGen(pGens, kGenAttackVolEnv, 0);
                const int holdTc = getSignedGen(iGens, kGenHoldVolEnv, -12000) + getSignedGen(pGens, kGenHoldVolEnv, 0);
                const int decayTc = getSignedGen(iGens, kGenDecayVolEnv, -12000) + getSignedGen(pGens, kGenDecayVolEnv, 0);
                const int sustainCb = std::clamp(getSignedGen(iGens, kGenSustainVolEnv, 0) + getSignedGen(pGens, kGenSustainVolEnv, 0), 0, 1000);
                const int releaseTc = getSignedGen(iGens, kGenReleaseVolEnv, -12000) + getSignedGen(pGens, kGenReleaseVolEnv, 0);

                float cutoffHz = -1.0f;
                if (iGens.find(kGenInitialFilterFc) != iGens.end() || pGens.find(kGenInitialFilterFc) != pGens.end())
                {
                    const int fcCents = getSignedGen(iGens, kGenInitialFilterFc, 13500) + getSignedGen(pGens, kGenInitialFilterFc, 0);
                    if (fcCents < 13400)
                        cutoffHz = centsToHz(fcCents);
                }

                InstrumentZone z;
                z.keyLo = keyLo;
                z.keyHi = keyHi;
                z.velLo = velLo;
                z.velHi = velHi;
                z.rootKey = rootKey;
                z.coarseTune = coarseTune;
                z.fineTune = fineTune;
                z.scaleTuning = scaleTuning;
                z.gain = zoneGain;
                z.pan = pan;
                z.loopEnabled = hasValidLoop;
                z.loopStart = relLoopStart;
                z.loopEnd = relLoopEnd;
                const float rawDecaySec = timecentsToSeconds(decayTc, 0.01f, 28.0f);
                const float rawSustain = std::clamp(static_cast<float>(std::pow(10.0, -static_cast<double>(sustainCb) / 200.0)), 0.0f, 1.0f);

                const bool isGmPiano = (presetHdr.bank == 0 && presetHdr.preset <= 7);
                const bool isPianoZone = isGmPiano
                                      || isPianoText(presetHdr.name)
                                      || isPianoText(insts[static_cast<size_t>(instIdx)].name)
                                      || isPianoText(fileName);

                z.delaySec = timecentsToSeconds(delayTc, 0.0f, 2.0f);
                z.attackSec = timecentsToSeconds(attackTc, 0.002f, 4.0f);
                z.holdSec = timecentsToSeconds(holdTc, 0.0f, 4.0f);
                if (isPianoZone && ((z.loopEnabled && rawSustain > 0.08f) || rawSustain > 0.90f))
                {
                    const int refKey = std::clamp((keyLo + keyHi) / 2, 0, 127);
                    const float normKey = static_cast<float>(refKey) / 127.0f;
                    z.decaySec = std::clamp(26.0f * std::pow(1.0f - normKey * 0.72f, 2.0f), 1.8f, 26.0f);
                    z.sustainLevel = 0.0f;
                }
                else
                {
                    z.decaySec = rawDecaySec;
                    z.sustainLevel = rawSustain <= 0.001f ? 0.0f : rawSustain;
                }
                z.releaseSec = timecentsToSeconds(releaseTc, 0.04f, 6.0f);
                z.filterCutoffHz = cutoffHz;
                z.asset = asset;

                instPending.push_back({ std::move(z), sampleIdx, sh.sampleLink, sh.sampleType, false });
            }

            // Combine linked stereo sample pairs (left=0x04 / right=0x02 via wSampleLink) into single stereo zones
            for (size_t i = 0; i < instPending.size(); ++i)
            {
                auto& a = instPending[i];
                if (a.paired)
                    continue;

                if ((a.sampleType & kSfSampleLeft) != 0)
                {
                    for (size_t j = 0; j < instPending.size(); ++j)
                    {
                        if (i == j || instPending[j].paired)
                            continue;
                        auto& b = instPending[j];
                        if ((b.sampleType & kSfSampleRight) != 0
                            && b.sampleIdx == static_cast<int>(a.sampleLink)
                            && b.zone.keyLo == a.zone.keyLo && b.zone.keyHi == a.zone.keyHi
                            && b.zone.velLo == a.zone.velLo && b.zone.velHi == a.zone.velHi)
                        {
                            if (auto stereo = combineStereoPair(a.zone.asset, b.zone.asset))
                            {
                                a.zone.asset = stereo;
                                a.zone.pan = std::clamp((a.zone.pan + b.zone.pan) * 0.5f, -1.0f, 1.0f);
                                a.zone.loopEnd = std::min(a.zone.loopEnd, stereo->buffer.getNumSamples() - 1);
                                a.paired = true;
                                b.paired = true;
                                candidateZones.push_back(std::move(a.zone));
                            }
                            break;
                        }
                    }
                }

                if (!a.paired)
                {
                    a.paired = true;
                    candidateZones.push_back(std::move(a.zone));
                }
            }
        }

        if (!candidateZones.empty())
        {
            auto instObj = std::make_shared<LoadedInstrument>();
            instObj->fileName = fileName;
            instObj->format = isSf3 ? "sf3" : "sf2";
            instObj->bankName = bankName.isNotEmpty() ? bankName : fileName.upToLastOccurrenceOf(".", false, false);
            instObj->presetName = presetHdr.name.isNotEmpty()
                                ? presetHdr.name
                                : fileName.upToLastOccurrenceOf(".", false, false);
            instObj->bank = static_cast<int>(presetHdr.bank);
            instObj->preset = static_cast<int>(presetHdr.preset);
            instObj->has24BitExtension = hasSm24;
            instObj->availablePresets = std::move(presetCatalog);
            instObj->estimatedBytes = computeEstimatedBytes(candidateZones);
            instObj->zones = std::move(candidateZones);

            res.status = "loaded";
            res.instrument = instObj;
            return res;
        }
    }

    res.errorMessage = "Nenhuma zona de audio reproduzivel encontrada no arquivo SoundFont.";
    return res;
}

int parseSfzNote(const juce::String& raw)
{
    const auto s = raw.trim().toLowerCase();
    if (s.isEmpty())
        return 60;

    if (juce::CharacterFunctions::isDigit(s[0]) || s[0] == '-')
        return std::clamp(s.getIntValue(), 0, 127);

    int semitone = 0;
    switch (s[0])
    {
        case 'c': semitone = 0; break;
        case 'd': semitone = 2; break;
        case 'e': semitone = 4; break;
        case 'f': semitone = 5; break;
        case 'g': semitone = 7; break;
        case 'a': semitone = 9; break;
        case 'b': semitone = 11; break;
        default: return 60;
    }

    int idx = 1;
    if (idx < s.length())
    {
        if (s[idx] == '#') { semitone += 1; ++idx; }
        else if (s[idx] == 'b') { semitone -= 1; ++idx; }
    }

    const int octave = s.substring(idx).getIntValue();
    return std::clamp((octave + 1) * 12 + semitone, 0, 127);
}

InstrumentLoadResult parseSfzFile(const juce::File& sfzFile, juce::AudioFormatManager& formatManager)
{
    InstrumentLoadResult res;
    res.status = "failed";

    const auto text = sfzFile.loadFileAsString();
    if (text.isEmpty())
    {
        res.errorMessage = "Arquivo .sfz vazio ou ilegivel.";
        return res;
    }

    const auto baseDir = sfzFile.getParentDirectory();
    std::map<juce::String, juce::String> globalOpcodes;
    std::map<juce::String, juce::String> groupOpcodes;
    std::map<juce::String, juce::String> regionOpcodes;
    enum class Section { None, Global, Group, Region, Control };
    Section section = Section::None;
    juce::String defaultPath;

    std::vector<std::map<juce::String, juce::String>> rawRegions;

    auto flushRegion = [&]()
    {
        if (!regionOpcodes.empty())
        {
            std::map<juce::String, juce::String> merged = globalOpcodes;
            for (const auto& kv : groupOpcodes) merged[kv.first] = kv.second;
            for (const auto& kv : regionOpcodes) merged[kv.first] = kv.second;
            rawRegions.push_back(std::move(merged));
            regionOpcodes.clear();
        }
    };

    juce::StringArray lines;
    lines.addLines(text);

    for (auto line : lines)
    {
        const int commentIdx = line.indexOf("//");
        if (commentIdx >= 0)
            line = line.substring(0, commentIdx);
        line = line.trim();
        if (line.isEmpty())
            continue;

        int pos = 0;
        while (pos < line.length())
        {
            while (pos < line.length() && juce::CharacterFunctions::isWhitespace(line[pos]))
                ++pos;
            if (pos >= line.length())
                break;

            if (line[pos] == '<')
            {
                const int close = line.indexOfChar(pos, '>');
                if (close < 0)
                    break;
                const auto tag = line.substring(pos + 1, close).trim().toLowerCase();
                pos = close + 1;

                if (tag == "region")
                {
                    flushRegion();
                    section = Section::Region;
                }
                else if (tag == "group")
                {
                    flushRegion();
                    groupOpcodes.clear();
                    section = Section::Group;
                }
                else if (tag == "global")
                {
                    flushRegion();
                    globalOpcodes.clear();
                    groupOpcodes.clear();
                    section = Section::Global;
                }
                else if (tag == "control")
                {
                    flushRegion();
                    section = Section::Control;
                }
                else
                {
                    flushRegion();
                    section = Section::None;
                }
                continue;
            }

            const int eq = line.indexOfChar(pos, '=');
            if (eq < 0)
                break;

            const auto key = line.substring(pos, eq).trim().toLowerCase();
            int valStart = eq + 1;
            int valEnd = valStart;

            while (valEnd < line.length())
            {
                if (line[valEnd] == '<')
                    break;
                if (valEnd > valStart && juce::CharacterFunctions::isWhitespace(line[valEnd]))
                {
                    int peek = valEnd;
                    while (peek < line.length() && juce::CharacterFunctions::isWhitespace(line[peek]))
                        ++peek;
                    bool nextIsOpcode = false;
                    for (int q = peek; q < line.length() && !juce::CharacterFunctions::isWhitespace(line[q]) && line[q] != '<'; ++q)
                    {
                        if (line[q] == '=')
                        {
                            nextIsOpcode = true;
                            break;
                        }
                    }
                    if (nextIsOpcode)
                        break;
                }
                ++valEnd;
            }

            const auto val = line.substring(valStart, valEnd).trim();
            pos = valEnd;

            if (section == Section::Control)
            {
                if (key == "default_path")
                    defaultPath = val;
            }
            else if (section == Section::Global)
            {
                globalOpcodes[key] = val;
            }
            else if (section == Section::Group)
            {
                groupOpcodes[key] = val;
            }
            else if (section == Section::Region)
            {
                regionOpcodes[key] = val;
            }
        }
    }
    flushRegion();

    std::map<juce::String, std::shared_ptr<const SampleBufferAsset>> fileCache;
    std::vector<InstrumentZone> zones;

    for (const auto& op : rawRegions)
    {
        const auto sIt = op.find("sample");
        if (sIt == op.end() || sIt->second.isEmpty())
            continue;

        juce::String relPath = (defaultPath.isNotEmpty() ? defaultPath : "") + sIt->second;
        relPath = relPath.replaceCharacter('\\', '/');
        const auto sampleFile = baseDir.getChildFile(relPath);
        const auto cacheKey = sampleFile.getFullPathName();

        std::shared_ptr<const SampleBufferAsset> asset;
        if (const auto cIt = fileCache.find(cacheKey); cIt != fileCache.end())
        {
            asset = cIt->second;
        }
        else
        {
            asset = decodeStandardAudioFile(sampleFile, formatManager);
            if (asset != nullptr)
                fileCache[cacheKey] = asset;
        }

        if (!asset || asset->buffer.getNumSamples() < 4)
            continue;

        InstrumentZone z;
        z.asset = asset;

        if (const auto it = op.find("key"); it != op.end())
        {
            const int n = parseSfzNote(it->second);
            z.keyLo = n;
            z.keyHi = n;
            z.rootKey = n;
        }
        if (const auto it = op.find("lokey"); it != op.end()) z.keyLo = parseSfzNote(it->second);
        if (const auto it = op.find("hikey"); it != op.end()) z.keyHi = parseSfzNote(it->second);
        if (const auto it = op.find("pitch_keycenter"); it != op.end()) z.rootKey = parseSfzNote(it->second);
        if (const auto it = op.find("lovel"); it != op.end()) z.velLo = std::clamp(it->second.getIntValue(), 0, 127);
        if (const auto it = op.find("hivel"); it != op.end()) z.velHi = std::clamp(it->second.getIntValue(), 0, 127);
        if (const auto it = op.find("transpose"); it != op.end()) z.coarseTune = it->second.getFloatValue();
        if (const auto it = op.find("tune"); it != op.end()) z.fineTune = it->second.getFloatValue();
        if (const auto it = op.find("volume"); it != op.end())
            z.gain = static_cast<float>(std::pow(10.0, static_cast<double>(std::clamp(it->second.getFloatValue(), -60.0f, 12.0f)) / 20.0));
        if (const auto it = op.find("pan"); it != op.end())
            z.pan = std::clamp(it->second.getFloatValue() / 100.0f, -1.0f, 1.0f);

        const int len = asset->buffer.getNumSamples();
        if (const auto it = op.find("loop_mode"); it != op.end())
        {
            const auto lm = it->second.toLowerCase();
            if (lm == "loop_continuous" || lm == "loop_sustain")
                z.loopEnabled = true;
        }
        if (const auto it = op.find("loop_start"); it != op.end())
            z.loopStart = std::clamp(it->second.getIntValue(), 0, len - 2);
        if (const auto it = op.find("loop_end"); it != op.end())
            z.loopEnd = std::clamp(it->second.getIntValue(), z.loopStart + 1, len - 1);
        else if (z.loopEnabled)
            z.loopEnd = len - 1;

        if (z.loopEnabled && z.loopEnd - z.loopStart < 16)
            z.loopEnabled = false;

        if (const auto it = op.find("ampeg_delay"); it != op.end())
            z.delaySec = std::clamp(it->second.getFloatValue(), 0.0f, 2.0f);
        if (const auto it = op.find("ampeg_attack"); it != op.end())
            z.attackSec = std::clamp(it->second.getFloatValue(), 0.002f, 4.0f);
        if (const auto it = op.find("ampeg_hold"); it != op.end())
            z.holdSec = std::clamp(it->second.getFloatValue(), 0.0f, 4.0f);
        if (const auto it = op.find("ampeg_decay"); it != op.end())
            z.decaySec = std::clamp(it->second.getFloatValue(), 0.01f, 28.0f);
        if (const auto it = op.find("ampeg_sustain"); it != op.end())
            z.sustainLevel = std::clamp(it->second.getFloatValue() / 100.0f, 0.0f, 1.0f);
        if (const auto it = op.find("ampeg_release"); it != op.end())
            z.releaseSec = std::clamp(it->second.getFloatValue(), 0.04f, 6.0f);
        if (const auto it = op.find("cutoff"); it != op.end())
            z.filterCutoffHz = std::clamp(it->second.getFloatValue(), 40.0f, 20000.0f);

        if (isPianoText(sfzFile.getFileNameWithoutExtension())
            && ((z.loopEnabled && z.sustainLevel > 0.08f) || z.sustainLevel > 0.90f))
        {
            const int refKey = std::clamp((z.keyLo + z.keyHi) / 2, 0, 127);
            const float normKey = static_cast<float>(refKey) / 127.0f;
            z.decaySec = std::clamp(26.0f * std::pow(1.0f - normKey * 0.72f, 2.0f), 1.8f, 26.0f);
            z.sustainLevel = 0.0f;
        }
        else if (z.sustainLevel <= 0.001f)
        {
            z.sustainLevel = 0.0f;
        }

        zones.push_back(std::move(z));
    }

    if (zones.empty())
    {
        res.errorMessage = "Nenhuma regiao .sfz valida encontrada (verifique os caminhos relativos dos samples).";
        return res;
    }

    auto instObj = std::make_shared<LoadedInstrument>();
    instObj->fileName = sfzFile.getFileName();
    instObj->format = "sfz";
    instObj->presetName = sfzFile.getFileNameWithoutExtension();
    instObj->estimatedBytes = computeEstimatedBytes(zones);
    instObj->zones = std::move(zones);

    res.status = "loaded";
    res.instrument = instObj;
    return res;
}

InstrumentLoadResult makeSingleAssetInstrument(std::shared_ptr<const SampleBufferAsset> asset,
                                               const juce::String& fileName,
                                               const juce::String& ext)
{
    InstrumentLoadResult res;
    res.status = "failed";

    if (!asset || asset->buffer.getNumSamples() < 2)
    {
        res.errorMessage = "Nao foi possivel decodificar o arquivo de audio.";
        return res;
    }

    InstrumentZone z;
    z.keyLo = 0;
    z.keyHi = 127;
    z.velLo = 0;
    z.velHi = 127;
    z.rootKey = 60;
    z.attackSec = 0.004f;
    z.releaseSec = 0.22f;
    z.sustainLevel = 1.0f;
    z.asset = asset;

    auto instObj = std::make_shared<LoadedInstrument>();
    instObj->fileName = fileName;
    instObj->format = ext;
    instObj->presetName = fileName.upToLastOccurrenceOf(".", false, false);
    instObj->estimatedBytes = asset->memoryBytes();
    instObj->zones.push_back(std::move(z));

    res.status = "loaded";
    res.instrument = instObj;
    return res;
}
} // namespace

bool SoundFontLoader::isProprietaryNordFormat(const juce::String& extensionLower)
{
    return NordCbinLoader::isNordExtension(extensionLower);
}

bool SoundFontLoader::isSupportedExtension(const juce::String& extensionLower)
{
    return extensionLower == "wav"
        || extensionLower == "aif"
        || extensionLower == "aiff"
        || extensionLower == "flac"
        || extensionLower == "ogg"
        || extensionLower == "mp3"
        || extensionLower == "sf2"
        || extensionLower == "sf3"
        || extensionLower == "sfz";
}

InstrumentLoadResult SoundFontLoader::loadFromFile(const juce::File& file,
                                                   juce::AudioFormatManager& formatManager,
                                                   int targetBank,
                                                   int targetPreset)
{
    InstrumentLoadResult res;
    res.status = "failed";

    if (!file.existsAsFile())
    {
        res.errorMessage = "Arquivo nao encontrado no disco.";
        return res;
    }

    const auto ext = file.getFileExtension().trimCharactersAtStart(".").toLowerCase();

    if (NordCbinLoader::isNordExtension(ext))
        return NordCbinLoader::loadFromFile(file);

    if (ext == "sfz")
        return parseSfzFile(file, formatManager);

    if (ext == "sf2" || ext == "sf3")
    {
        juce::MemoryBlock raw;
        if (!file.loadFileAsData(raw) || raw.getSize() == 0)
        {
            res.errorMessage = "Falha ao ler arquivo " + file.getFileName();
            return res;
        }
        return parseSoundFont2or3(static_cast<const uint8_t*>(raw.getData()),
                                  raw.getSize(),
                                  file.getFileName(),
                                  ext == "sf3",
                                  targetBank,
                                  targetPreset);
    }

    auto asset = decodeStandardAudioFile(file, formatManager);
    return makeSingleAssetInstrument(asset, file.getFileName(), ext);
}

InstrumentLoadResult SoundFontLoader::loadFromMemory(const void* data,
                                                     size_t sizeBytes,
                                                     const juce::String& fileName,
                                                     juce::AudioFormatManager& formatManager,
                                                     int targetBank,
                                                     int targetPreset)
{
    InstrumentLoadResult res;
    res.status = "failed";

    const auto ext = fileName.fromLastOccurrenceOf(".", false, false).toLowerCase();

    if (NordCbinLoader::isNordExtension(ext))
        return NordCbinLoader::loadFromMemory(data, sizeBytes, fileName);

    if (ext == "sfz")
    {
        res.errorMessage = "Arquivos .sfz referenciam pastas de samples locais — use 'Abrir arquivo nativo' para carregar .sfz direto do disco.";
        return res;
    }

    if (ext == "sf2" || ext == "sf3")
    {
        return parseSoundFont2or3(static_cast<const uint8_t*>(data),
                                  sizeBytes,
                                  fileName,
                                  ext == "sf3",
                                  targetBank,
                                  targetPreset);
    }

    auto asset = decodeStandardAudioMemory(data, sizeBytes, fileName, formatManager);
    return makeSingleAssetInstrument(asset, fileName, ext);
}
} // namespace stageon
