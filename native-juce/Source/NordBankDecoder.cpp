#include "NordBankDecoder.h"
#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <cstring>
#include <limits>
#include <unordered_map>
#include <vector>

namespace nord {

namespace {

inline uint16_t readU16BE(const uint8_t* p) noexcept {
    return (static_cast<uint16_t>(p[0]) << 8) | static_cast<uint16_t>(p[1]);
}

inline int16_t readI16BE(const uint8_t* p) noexcept {
    return static_cast<int16_t>(readU16BE(p));
}

inline uint32_t readU24BE(const uint8_t* p) noexcept {
    return (static_cast<uint32_t>(p[0]) << 16) |
           (static_cast<uint32_t>(p[1]) << 8) |
           static_cast<uint32_t>(p[2]);
}

inline uint32_t readU32BE(const uint8_t* p) noexcept {
    return (static_cast<uint32_t>(p[0]) << 24) |
           (static_cast<uint32_t>(p[1]) << 16) |
           (static_cast<uint32_t>(p[2]) << 8) |
           static_cast<uint32_t>(p[3]);
}

inline uint32_t readU32LE(const uint8_t* p) noexcept {
    return static_cast<uint32_t>(p[0]) |
           (static_cast<uint32_t>(p[1]) << 8) |
           (static_cast<uint32_t>(p[2]) << 16) |
           (static_cast<uint32_t>(p[3]) << 24);
}

inline float readF32BE(const uint8_t* p) noexcept {
    const uint32_t bits = readU32BE(p);
    float f = 0.0f;
    std::memcpy(&f, &bits, sizeof(float));
    return f;
}

inline bool matchFourCC(const uint8_t* p, const char* tag) noexcept {
    return p[0] == static_cast<uint8_t>(tag[0]) &&
           p[1] == static_cast<uint8_t>(tag[1]) &&
           p[2] == static_cast<uint8_t>(tag[2]) &&
           p[3] == static_cast<uint8_t>(tag[3]);
}

inline std::string readCString(const uint8_t* p, size_t maxLen) {
    size_t len = 0;
    while (len < maxLen && p[len] != 0)
        ++len;
    std::string out;
    out.reserve(len);
    for (size_t i = 0; i < len; ++i) {
        if (p[i] >= 32 && p[i] <= 126)
            out.push_back(static_cast<char>(p[i]));
    }
    while (!out.empty() && out.back() == ' ')
        out.pop_back();
    return out;
}

inline bool isNordPianoName(const std::string& name) {
    std::string s = name;
    std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return s.find("piano") != std::string::npos
        || s.find("grand") != std::string::npos
        || s.find("upright") != std::string::npos
        || s.find("rhodes") != std::string::npos
        || s.find("wurl") != std::string::npos
        || s.find("clav") != std::string::npos
        || s.find("harpsi") != std::string::npos
        || s.find("honky") != std::string::npos
        || s.find("epiano") != std::string::npos
        || s.find("e-piano") != std::string::npos
        || s.find("steinway") != std::string::npos
        || s.find("yamaha") != std::string::npos
        || s.find("bosendorfer") != std::string::npos
        || s.find("fazioli") != std::string::npos
        || s.find("kawai") != std::string::npos;
}

inline int16_t saturateI16(int64_t v) noexcept {
    if (v > 32767) return 32767;
    if (v < -32768) return -32768;
    return static_cast<int16_t>(v);
}

// Reconstructs x[n] from backward difference residual r[n] of order 0..4 and history
// hist = {x[n-4], x[n-3], x[n-2], x[n-1]}
inline int64_t inversePredict(int64_t residual, uint8_t order, std::array<int64_t, 4>& hist) noexcept {
    int64_t val = residual;
    switch (order) {
        case 1:
            val += hist[3];
            break;
        case 2:
            val += 2 * hist[3] - hist[2];
            break;
        case 3:
            val += 3 * hist[3] - 3 * hist[2] + hist[1];
            break;
        case 4:
            val += 4 * hist[3] - 6 * hist[2] + 4 * hist[1] - hist[0];
            break;
        default:
            break;
    }
    hist[0] = hist[1];
    hist[1] = hist[2];
    hist[2] = hist[3];
    hist[3] = val;
    return val;
}

inline int32_t signExtend(uint64_t raw, uint8_t width) noexcept {
    if (width == 0) return 0;
    const uint64_t signBit = 1ULL << (width - 1);
    const uint64_t mask = (width >= 64) ? ~0ULL : ((1ULL << width) - 1ULL);
    const uint64_t v = raw & mask;
    if (v & signBit) {
        return static_cast<int32_t>(static_cast<int64_t>(v) - static_cast<int64_t>(1ULL << width));
    }
    return static_cast<int32_t>(v);
}

constexpr uint32_t kNordFieldRate = 35002u;

// =============================================================================
// .npno (CNSP Nord Piano Library) Decoder
// =============================================================================

struct NpnoStrokeInfo {
    uint8_t root = 60;
    uint8_t bank = 0; // 0=Attack, 1=Resonance, 2=Release
    uint8_t layer = 0;
    uint8_t threshold = 0;
    uint32_t audioOffset = 0;
    uint32_t frames = 0;
    uint16_t blocks = 0;
    std::array<std::array<int16_t, 4>, 2> seeds {};
    uint32_t loopStart = 0;
    uint32_t loopLen = 0;
    int16_t trimRaw = 0;
    uint8_t noteOffFade = 33;

    uint32_t pcmStartL = 0;
    uint32_t pcmEndL = 0;
    uint32_t pcmStartR = 0;
    uint32_t pcmEndR = 0;
    bool decoded = false;
};

bool decodeNpnoStroke(const uint8_t* body,
                      size_t bodyLen,
                      uint16_t channels,
                      const NpnoStrokeInfo& info,
                      std::vector<int16_t>& outL,
                      std::vector<int16_t>& outR) {
    if (info.frames == 0 || info.blocks == 0 || (channels != 1 && channels != 2))
        return false;

    const size_t blockBytes = 511u * 2u * static_cast<size_t>(channels);
    const size_t totalAudioBytes = static_cast<size_t>(info.blocks) * blockBytes;
    if (info.audioOffset > bodyLen || totalAudioBytes > bodyLen - info.audioOffset)
        return false;

    outL.clear();
    outL.reserve(info.frames);
    if (channels == 2) {
        outR.clear();
        outR.reserve(info.frames);
    }

    std::array<std::array<int64_t, 4>, 2> hist {};
    for (uint16_t ch = 0; ch < channels; ++ch) {
        for (size_t s = 0; s < 4; ++s) {
            hist[ch][s] = static_cast<int64_t>(info.seeds[ch][s]);
        }
    }

    constexpr uint32_t kOverlap = 64u;
    uint32_t emitted = 0;

    for (uint16_t b = 0; b < info.blocks && emitted < info.frames; ++b) {
        const uint8_t* blk = body + info.audioOffset + static_cast<size_t>(b) * blockBytes;
        const uint16_t hdr = readU16BE(blk);
        const uint8_t width = static_cast<uint8_t>(hdr & 0x1fu);
        const uint8_t order = static_cast<uint8_t>((hdr >> 5) & 0x07u);
        if (width < 1 || width > 24 || order > 4)
            return false;

        const uint32_t blockFrames =
            static_cast<uint32_t>((8u * (blockBytes - 2u)) / (static_cast<size_t>(width) * channels));
        if (blockFrames == 0)
            return false;
        const uint32_t ownedFrames = (blockFrames > kOverlap) ? (blockFrames - kOverlap) : blockFrames;

        const size_t wordCount = (blockBytes - 2u) / 2u;
        size_t wordIdx = 0;
        uint64_t reservoir = 0;
        uint32_t held = 0;
        const uint64_t mask = (width == 64) ? ~0ULL : ((1ULL << width) - 1ULL);

        std::array<std::array<int64_t, 4>, 2> carryHist = hist;

        for (uint32_t f = 0; f < blockFrames; ++f) {
            for (uint16_t ch = 0; ch < channels; ++ch) {
                while (held < width && wordIdx < wordCount) {
                    const uint16_t w = readU16BE(blk + 2u + wordIdx * 2u);
                    reservoir |= (static_cast<uint64_t>(w) << held);
                    held += 16u;
                    ++wordIdx;
                }
                if (held < width)
                    return false;

                const uint64_t raw = reservoir & mask;
                reservoir >>= width;
                held -= width;

                const int32_t residual = signExtend(raw, width);
                const int64_t sample = inversePredict(static_cast<int64_t>(residual), order, hist[ch]);

                if (f < ownedFrames && emitted < info.frames) {
                    if (ch == 0)
                        outL.push_back(saturateI16(sample));
                    else
                        outR.push_back(saturateI16(sample));
                }
            }
            if (f < ownedFrames && emitted < info.frames) {
                ++emitted;
                if (f + 1 == ownedFrames) {
                    carryHist = hist;
                }
            }
        }
        hist = carryHist;
    }

    return !outL.empty();
}

std::shared_ptr<const Sf2Bank> parseNpnoBody(const std::string& sourceId,
                                             uint32_t contentVersion,
                                             const uint8_t* body,
                                             size_t bodyLen,
                                             std::string* outError) {
    auto setErr = [outError](const std::string& msg) {
        if (outError) *outError = msg;
    };

    constexpr size_t kDirectoryAt = 0x732u;
    constexpr size_t kRecordLen = 118u;
    if (bodyLen < kDirectoryAt || !matchFourCC(body, "CNSP")) {
        setErr("Corpo NPNO sem assinatura CNSP valida");
        return nullptr;
    }

    const uint16_t streamVer = readU16BE(body + 0x04);
    const uint16_t versionEcho = readU16BE(body + 0x61c);
    const uint16_t channels = readU16BE(body + 0x61e);
    if (channels != 1 && channels != 2) {
        setErr("NPNO com numero de canais invalido (" + std::to_string(channels) + ")");
        return nullptr;
    }

    const uint16_t strokeCount = readU16BE(body + 0x620);
    if (strokeCount == 0) {
        setErr("NPNO sem strokes de audio");
        return nullptr;
    }

    const size_t dirEnd = kDirectoryAt + static_cast<size_t>(strokeCount) * kRecordLen;
    if (dirEnd > bodyLen) {
        setErr("Diretorio NPNO truncado ou corrompido");
        return nullptr;
    }

    std::vector<uint8_t> strokeRoots;
    strokeRoots.reserve(strokeCount);
    for (uint8_t note = 0; note < 128; ++note) {
        const uint16_t cnt = readU16BE(body + 0x622 + static_cast<size_t>(note) * 2u);
        for (uint16_t k = 0; k < cnt; ++k) {
            strokeRoots.push_back(note);
        }
    }
    if (strokeRoots.size() != strokeCount) {
        setErr("Tabela de notas NPNO inconsistente (" + std::to_string(strokeRoots.size()) +
               " vs " + std::to_string(strokeCount) + ")");
        return nullptr;
    }

    if (streamVer != versionEcho && streamVer != 0x450u && streamVer != 0x464u) {
        setErr("Versao de stream CNSP nao reconhecida (" + std::to_string(streamVer) + ")");
        return nullptr;
    }

    const bool isV6 = (streamVer >= 0x464u || contentVersion >= 600u);

    std::string combined = readCString(body + 0x1c, 32);
    const auto sep = combined.find('#');
    std::string bankName = (sep != std::string::npos) ? combined.substr(0, sep) : combined;
    if (bankName.empty())
        bankName = "Nord Piano";

    const float libGainDb = static_cast<float>(static_cast<int8_t>(body[0x40c])) * 0.1f;
    const uint8_t damperTop = body[0x40d];

    std::vector<NpnoStrokeInfo> infos(strokeCount);
    bool hasAttack = false;
    for (size_t i = 0; i < strokeCount; ++i) {
        const uint8_t* rec = body + kDirectoryAt + i * kRecordLen;
        NpnoStrokeInfo& st = infos[i];
        st.root = strokeRoots[i];
        st.audioOffset = readU32BE(rec + 0x00);
        st.bank = rec[0x04];
        st.layer = rec[0x05];
        st.frames = readU32BE(rec + 0x06);
        st.blocks = readU16BE(rec + 0x0a);
        for (uint16_t ch = 0; ch < 2; ++ch) {
            for (size_t s = 0; s < 4; ++s) {
                st.seeds[ch][s] = readI16BE(rec + 0x0c + (ch * 4u + s) * 2u);
            }
        }
        st.loopStart = readU32BE(rec + 0x1c);
        st.loopLen = readU32BE(rec + 0x20);
        st.trimRaw = readI16BE(rec + 0x34);
        st.noteOffFade = rec[0x72];
        st.threshold = rec[0x74];
        if (st.bank == 0)
            hasAttack = true;
    }

    const uint8_t targetBank = hasAttack ? 0 : infos[0].bank;

    size_t reserveSamplesTotal = 0;
    for (const auto& st : infos) {
        if (st.bank == targetBank && st.frames > 0 && st.blocks > 0)
            reserveSamplesTotal += static_cast<size_t>(st.frames) * static_cast<size_t>(channels);
    }

    std::vector<int16_t> masterSamples;
    if (reserveSamplesTotal > 0 && reserveSamplesTotal < 512ULL * 1024ULL * 1024ULL) {
        masterSamples.reserve(reserveSamplesTotal);
    }
    std::vector<int16_t> tmpL;
    std::vector<int16_t> tmpR;

    std::array<std::vector<size_t>, 128> byRoot;
    size_t attemptedStrokes = 0;
    size_t decodedStrokes = 0;
    for (size_t i = 0; i < infos.size(); ++i) {
        auto& st = infos[i];
        if (st.bank != targetBank || st.frames == 0 || st.blocks == 0)
            continue;
        ++attemptedStrokes;
        if (!decodeNpnoStroke(body, bodyLen, channels, st, tmpL, tmpR))
            continue;

        ++decodedStrokes;
        st.pcmStartL = static_cast<uint32_t>(masterSamples.size());
        masterSamples.insert(masterSamples.end(), tmpL.begin(), tmpL.end());
        st.pcmEndL = static_cast<uint32_t>(masterSamples.size());
        if (channels == 2 && tmpR.size() == tmpL.size()) {
            st.pcmStartR = static_cast<uint32_t>(masterSamples.size());
            masterSamples.insert(masterSamples.end(), tmpR.begin(), tmpR.end());
            st.pcmEndR = static_cast<uint32_t>(masterSamples.size());
        }
        st.decoded = true;
        if (st.root < 128)
            byRoot[st.root].push_back(i);
    }

    if (masterSamples.empty()) {
        setErr("Falha ao decodificar blocos PCM NPNO (" + std::to_string(decodedStrokes) +
               "/" + std::to_string(attemptedStrokes) + " strokes, ver=" + std::to_string(streamVer) + ")");
        return nullptr;
    }

    std::array<std::vector<std::pair<int, int>>, 128> rootVelRanges;
    for (size_t r = 0; r < 128; ++r) {
        auto& list = byRoot[r];
        if (list.empty()) continue;

        std::sort(list.begin(), list.end(), [&](size_t a, size_t b) {
            const int ka = isV6 ? static_cast<int>(infos[a].threshold) : static_cast<int>(infos[a].layer);
            const int kb = isV6 ? static_cast<int>(infos[b].threshold) : static_cast<int>(infos[b].layer);
            if (ka != kb) return ka > kb;
            return infos[a].layer > infos[b].layer;
        });

        const size_t n = list.size();
        rootVelRanges[r].resize(n, { 0, 127 });
        if (n > 1) {
            bool validV6Thresholds = isV6;
            if (validV6Thresholds) {
                for (size_t k = 0; k + 1 < n; ++k) {
                    if (infos[list[k]].threshold <= infos[list[k + 1]].threshold) {
                        validV6Thresholds = false;
                        break;
                    }
                }
            }
            if (validV6Thresholds) {
                for (size_t k = 0; k < n; ++k) {
                    const int vLo = (k == 0) ? 0 : std::clamp(128 - static_cast<int>(infos[list[k]].threshold), 0, 127);
                    const int vHi = (k + 1 == n) ? 127 : std::clamp(127 - static_cast<int>(infos[list[k + 1]].threshold), vLo, 127);
                    rootVelRanges[r][k] = { vLo, vHi };
                }
                rootVelRanges[r].front().first = 0;
                rootVelRanges[r].back().second = 127;
            } else {
                for (size_t k = 0; k < n; ++k) {
                    const int vLo = static_cast<int>((k * 128u) / n);
                    const int vHi = (k + 1 == n) ? 127 : std::max(vLo, static_cast<int>(((k + 1) * 128u) / n) - 1);
                    rootVelRanges[r][k] = { vLo, vHi };
                }
            }
        }
    }

    Sf2Preset preset;
    preset.bank = 0;
    preset.preset = 0;
    preset.name = bankName;

    auto appendMappedKey = [&](uint8_t key, uint8_t mappedRoot) {
        if (mappedRoot >= 128)
            return;
        const auto& strokesForRoot = byRoot[mappedRoot];
        if (strokesForRoot.empty())
            return;

        const int8_t ftUnits = static_cast<int8_t>(body[0x18c + key]);
        const int fineCents = static_cast<int>(std::lround(static_cast<float>(ftUnits) * 0.7f));
        const bool undamped = (key >= damperTop);

        for (size_t li = 0; li < strokesForRoot.size(); ++li) {
            const NpnoStrokeInfo& st = infos[strokesForRoot[li]];
            if (!st.decoded || st.pcmEndL <= st.pcmStartL)
                continue;

            const bool v5Muted = (!isV6 && st.trimRaw < 0);
            const float trimDb = static_cast<float>(st.trimRaw) * (isV6 ? 0.1f : 1.0f);
            const float maxGainDb = isV6 ? 10.8f : 12.0f;
            const float gainDb = std::clamp(libGainDb - trimDb, -48.0f, maxGainDb);
            const float attenGain = v5Muted ? 0.0f : std::pow(10.0f, gainDb / 20.0f);
            const float relSec = undamped
                ? 2.4f
                : std::clamp(0.08f + static_cast<float>(st.noteOffFade) * 0.008f, 0.06f, 1.4f);

            const auto [velLo, velHi] = rootVelRanges[mappedRoot][li];
            const uint32_t frameLen = st.pcmEndL - st.pcmStartL;
            const bool hasLoop = (st.loopLen >= 8 && st.loopStart + st.loopLen <= frameLen);

            auto pushChannelZone = [&](uint32_t sStart, uint32_t sEnd, float pan) {
                Sf2Zone z;
                z.keyLo = key;
                z.keyHi = key;
                z.velLo = velLo;
                z.velHi = velHi;
                z.sampleId = static_cast<int>(preset.zones.size());
                z.sampleRate = kNordFieldRate;
                z.start = sStart;
                z.end = sEnd;
                if (hasLoop) {
                    z.sampleModes = 1;
                    z.loopStart = sStart + st.loopStart;
                    z.loopEnd = sStart + st.loopStart + st.loopLen;
                } else {
                    z.sampleModes = 0;
                    z.loopStart = sStart;
                    z.loopEnd = sEnd;
                }
                const float normKey = std::clamp(static_cast<float>(key) / 127.0f, 0.0f, 1.0f);
                const float pianoDecay = std::clamp(26.0f * std::pow(1.0f - normKey * 0.72f, 2.0f), 1.8f, 26.0f);
                z.rootKey = st.root;
                z.fineTune = fineCents;
                z.attenuationGain = attenGain;
                z.pan = pan;
                z.filterFcHz = 19900.0f;
                z.attackSec = 0.002f;
                z.holdSec = 0.0f;
                z.decaySec = pianoDecay;
                z.sustainLevel = 0.0f;
                z.releaseSec = relSec;
                preset.zones.push_back(std::move(z));
            };

            if (channels == 2 && st.pcmEndR > st.pcmStartR) {
                pushChannelZone(st.pcmStartL, st.pcmEndL, -1.0f);
                pushChannelZone(st.pcmStartR, st.pcmEndR, 1.0f);
            } else {
                pushChannelZone(st.pcmStartL, st.pcmEndL, 0.0f);
            }
        }
    };

    for (uint8_t key = 0; key < 128; ++key) {
        const uint8_t mappedRoot = body[0x8c + key];
        if (mappedRoot == 0xffu || mappedRoot >= 128)
            continue;
        appendMappedKey(key, mappedRoot);
    }

    if (preset.zones.empty()) {
        for (uint8_t r = 0; r < 128; ++r) {
            appendMappedKey(r, r);
        }
    }

    if (preset.zones.empty()) {
        setErr("NPNO sem zonas mapeaveis no keymap");
        return nullptr;
    }

    std::vector<Sf2Preset> presets;
    presets.push_back(std::move(preset));
    return Sf2Bank::createDecodedBank(sourceId, bankName, std::move(masterSamples), std::move(presets));
}

// =============================================================================
// .nsmp / .nsmp3 / .nsmp4 Decoder
// =============================================================================

enum class NsmpLayout { V2, V3, V4 };

struct NsmpSectionSpan {
    std::string tag;
    uint32_t version = 0;
    size_t payloadOffset = 0;
    size_t payloadLen = 0;
};

struct NsmpStrokeDecoded {
    uint32_t globalId = 0;
    uint8_t rootKey = 60;
    uint16_t channels = 1;
    float gainDb = 0.0f;
    uint32_t pcmStartL = 0;
    uint32_t pcmEndL = 0;
    uint32_t pcmStartR = 0;
    uint32_t pcmEndR = 0;
    bool hasLoop = false;
    uint32_t loopOffsetFrames = 0;
    bool valid = false;
};

inline int32_t nsmpPeak(const uint8_t* stk, size_t len, NsmpLayout layout) noexcept {
    if (len < 16) return 0;
    const uint32_t v = readU24BE(stk + 13);
    if (layout != NsmpLayout::V2 && v >= (1u << 23)) {
        return static_cast<int32_t>(v) - static_cast<int32_t>(1u << 24);
    }
    return static_cast<int32_t>(v);
}

inline int32_t nsmpShiftAgainst(const uint8_t* stk, size_t len, uint32_t filePeak) noexcept {
    if (len < 13) return 0;
    const uint32_t peak = std::max<uint32_t>(1u, filePeak);
    const int32_t exponent = static_cast<int32_t>(stk[12]);
    int32_t bits = 0;
    uint32_t p = peak;
    while (p > 0) {
        ++bits;
        p >>= 1;
    }
    const int32_t exactPower = ((peak & (peak - 1u)) == 0u) ? 1 : 0;
    return exponent + bits - 22 - exactPower;
}

inline int32_t readMsbBits(const uint8_t* base, size_t bitOffset, uint8_t width) noexcept {
    uint64_t acc = 0;
    for (uint8_t i = 0; i < width; ++i) {
        const size_t b = bitOffset + i;
        const uint8_t bit = (base[b >> 3] >> (7u - (b & 7u))) & 1u;
        acc = (acc << 1) | bit;
    }
    return signExtend(acc, width);
}

inline int32_t readSplitMsbBits(const uint8_t* firstPayloadWord,
                                uint16_t ch,
                                size_t chBitOffset,
                                uint8_t width) noexcept {
    uint64_t acc = 0;
    for (uint8_t i = 0; i < width; ++i) {
        const size_t b = chBitOffset + i;
        const size_t wordIdx = (b >> 5) * 2u + ch;
        const size_t bitInWord = b & 31u;
        const uint8_t* wordBytes = firstPayloadWord + wordIdx * 4u;
        const uint8_t bit = (wordBytes[bitInWord >> 3] >> (7u - (bitInWord & 7u))) & 1u;
        acc = (acc << 1) | bit;
    }
    return signExtend(acc, width);
}

bool decodeNsmpStroke(const uint8_t* body,
                      const NsmpSectionSpan& sec,
                      NsmpLayout layout,
                      uint32_t filePeak,
                      NsmpStrokeDecoded& info,
                      std::vector<int16_t>& outL,
                      std::vector<int16_t>& outR) {
    const size_t headerLen = (layout == NsmpLayout::V2) ? 51u : 68u;
    const size_t wordSize = (layout == NsmpLayout::V2) ? 3u : 4u;
    const size_t wordBits = wordSize * 8u;
    const size_t cell = (layout == NsmpLayout::V2) ? 24u : 32u;

    if (sec.payloadLen <= headerLen + wordSize)
        return false;

    const uint8_t* stk = body + sec.payloadOffset;
    info.globalId = readU32BE(stk + 0);
    info.rootKey = stk[5];
    const uint8_t declCh = stk[8];
    const int32_t shift = nsmpShiftAgainst(stk, sec.payloadLen, filePeak);
    if (shift < -32 || shift > 32)
        return false;

    if (layout != NsmpLayout::V2 && sec.payloadLen >= 61u) {
        const float gdb = readF32BE(stk + 57);
        if (std::isfinite(gdb))
            info.gainDb = std::clamp(gdb, -48.0f, 18.0f);
    }

    const uint16_t ptrFirst = readU16BE(stk + 20);
    const uint16_t ptrMark = readU16BE(stk + 38);
    const uint16_t ptrTerm = readU16BE(stk + 47);
    const bool hasLoopDir = (ptrMark != ptrTerm);

    const uint8_t* wordsPtr = stk + headerLen;
    const size_t totalWords = (sec.payloadLen - headerLen) / wordSize;
    if (totalWords < 2)
        return false;

    constexpr size_t kWrap = 65536u;
    const size_t base = ((sec.payloadOffset + headerLen) / wordSize) % kWrap;
    const size_t firstWord = (static_cast<size_t>(ptrFirst) + kWrap - base) % kWrap;
    const size_t markWordMod = (static_cast<size_t>(ptrMark) + kWrap - base) % kWrap;
    size_t termWord = (static_cast<size_t>(ptrTerm) + kWrap - base) % kWrap;
    while (termWord + kWrap < totalWords)
        termWord += kWrap;

    if (firstWord >= totalWords || termWord >= totalWords || firstWord > termWord)
        return false;

    auto readWord24 = [&](size_t wIdx) -> uint32_t {
        const uint8_t* p = wordsPtr + wIdx * wordSize;
        return (wordSize == 3u) ? readU24BE(p) : (readU32BE(p) & 0x00ffffffu);
    };

    const uint32_t termRaw = readWord24(termWord);
    const size_t termCount = static_cast<size_t>(termRaw & 0x3fffu);
    uint16_t channels = (declCh == 2) ? 2 : 1;
    if (termCount == cell * 2u) channels = 2;
    else if (termCount == cell) channels = 1;

    const bool splits = (channels == 2 && layout == NsmpLayout::V4);

    outL.clear();
    outR.clear();
    std::array<std::array<int64_t, 4>, 2> hist {};

    size_t w = firstWord;
    size_t guard = 0;
    uint32_t frameCursor = 0;
    bool foundLoop = false;

    while (w < termWord && guard++ < totalWords) {
        const uint32_t raw24 = readWord24(w);
        const bool oneToOne = ((raw24 >> 23) & 1u) != 0;
        const uint8_t width = static_cast<uint8_t>(((raw24 >> 19) & 0xfu) + 1u);
        const bool mark = ((raw24 >> 18) & 1u) != 0;
        const uint8_t order = static_cast<uint8_t>((raw24 >> 14) & 0x7u);
        const size_t count = static_cast<size_t>(raw24 & 0x3fffu);

        if (oneToOne && width == 1 && (count == cell || count == cell * 2u))
            break;
        if (count == 0 || order > 4 || (channels == 2 && (count % 2u) != 0))
            return false;

        const size_t spanWords = splits
            ? (1u + 2u * ((((count / 2u) * width) + wordBits - 1u) / wordBits))
            : ((wordBits + count * width + wordBits - 1u) / wordBits);
        if (w + spanWords > totalWords)
            return false;

        if (hasLoopDir && !foundLoop && (mark || (w % kWrap) == markWordMod)) {
            info.hasLoop = true;
            info.loopOffsetFrames = frameCursor;
            foundLoop = true;
        }

        const uint8_t effOrder = oneToOne ? 0 : order;
        const uint8_t* recBytes = wordsPtr + w * wordSize;

        if (!splits) {
            size_t bitPos = wordBits;
            for (size_t k = 0; k < count; ++k) {
                const uint16_t ch = (channels == 2) ? static_cast<uint16_t>(k & 1u) : 0;
                const int32_t res = readMsbBits(recBytes, bitPos, width);
                bitPos += width;
                const int64_t val = inversePredict(static_cast<int64_t>(res), effOrder, hist[ch]);
                const int64_t scaled = (shift >= 0)
                    ? static_cast<int64_t>(static_cast<uint64_t>(val) << shift)
                    : (val >> (-shift));
                const int16_t s16 = saturateI16(scaled);
                if (ch == 0)
                    outL.push_back(s16);
                else
                    outR.push_back(s16);
                if (channels == 1 || ch == 1)
                    ++frameCursor;
            }
        } else {
            const size_t per = count / 2u;
            const uint8_t* firstPayloadWord = recBytes + 4u;
            for (size_t k = 0; k < per; ++k) {
                for (uint16_t ch = 0; ch < 2; ++ch) {
                    const int32_t res = readSplitMsbBits(firstPayloadWord, ch, k * width, width);
                    const int64_t val = inversePredict(static_cast<int64_t>(res), effOrder, hist[ch]);
                    const int64_t scaled = (shift >= 0)
                        ? static_cast<int64_t>(static_cast<uint64_t>(val) << shift)
                        : (val >> (-shift));
                    const int16_t s16 = saturateI16(scaled);
                    if (ch == 0)
                        outL.push_back(s16);
                    else
                        outR.push_back(s16);
                }
                ++frameCursor;
            }
        }

        w += spanWords;
    }

    info.channels = channels;
    info.valid = !outL.empty();
    return info.valid;
}

std::shared_ptr<const Sf2Bank> parseNsmpBody(const std::string& sourceId,
                                             uint32_t contentVersion,
                                             const uint8_t* body,
                                             size_t bodyLen,
                                             std::string* outError) {
    auto setErr = [outError](const std::string& msg) {
        if (outError) *outError = msg;
    };

    if (contentVersion >= 500u || bodyLen < 16u) {
        setErr("Versao NSMP nao suportada (" + std::to_string(contentVersion) + ")");
        return nullptr;
    }

    const NsmpLayout layout = (contentVersion >= 400u)
        ? NsmpLayout::V4
        : (contentVersion >= 300u ? NsmpLayout::V3 : NsmpLayout::V2);

    std::vector<NsmpSectionSpan> sections;
    size_t cursor = 0;
    const size_t hdrSize = (layout == NsmpLayout::V2) ? 9u : 12u;

    while (cursor + hdrSize <= bodyLen) {
        const uint8_t* sh = body + cursor;
        std::string tag;
        uint32_t secVer = 0;
        uint32_t secLen = 0;
        if (layout == NsmpLayout::V2) {
            if (sh[3] != 0) {
                setErr("Cabecalho de secao NSMP v2 invalido");
                return nullptr;
            }
            tag = std::string(reinterpret_cast<const char*>(sh), 3);
            secVer = sh[4];
            secLen = readU32BE(sh + 5);
        } else {
            tag = std::string(reinterpret_cast<const char*>(sh), 4);
            secVer = readU32BE(sh + 4);
            secLen = readU32BE(sh + 8);
        }
        const size_t payloadOffset = cursor + hdrSize;
        if (secLen > bodyLen - payloadOffset) {
            setErr("Secao NSMP truncada ou corrompida");
            return nullptr;
        }

        sections.push_back({ std::move(tag), secVer, payloadOffset, secLen });
        cursor = payloadOffset + secLen;
    }

    if (sections.empty()) {
        setErr("NSMP sem secoes validas");
        return nullptr;
    }

    std::string bankName = "Nord Sample";
    const NsmpSectionSpan* mapSec = nullptr;
    std::vector<const NsmpSectionSpan*> stkSecs;

    for (const auto& s : sections) {
        if (layout == NsmpLayout::V2) {
            if (s.tag == "hdr" && s.payloadLen >= 13u) {
                const auto parsedName = readCString(body + s.payloadOffset + 12u, std::min<size_t>(32u, s.payloadLen - 12u));
                if (!parsedName.empty()) bankName = parsedName;
            } else if (s.tag == "map") {
                mapSec = &s;
            } else if (s.tag == "stk") {
                stkSecs.push_back(&s);
            }
        } else {
            if (s.tag == std::string("\0hdr", 4) && s.payloadLen >= 11u) {
                const auto parsedName = readCString(body + s.payloadOffset + 10u, std::min<size_t>(66u, s.payloadLen - 10u));
                if (!parsedName.empty()) bankName = parsedName;
            } else if (s.tag == std::string("\0map", 4)) {
                mapSec = &s;
            } else if (s.tag == std::string("\0stk", 4)) {
                stkSecs.push_back(&s);
            }
        }
    }

    if (!mapSec || stkSecs.empty()) {
        setErr("NSMP sem secao map ou stk");
        return nullptr;
    }

    uint32_t filePeak = 0;
    for (const auto* s : stkSecs) {
        const int32_t pk = nsmpPeak(body + s->payloadOffset, s->payloadLen, layout);
        const uint32_t apk = static_cast<uint32_t>(pk < 0 ? -static_cast<int64_t>(pk) : static_cast<int64_t>(pk));
        filePeak = std::max(filePeak, apk);
    }
    if (filePeak == 0)
        filePeak = 1;

    std::vector<int16_t> masterSamples;
    std::vector<NsmpStrokeDecoded> decodedStrokes(stkSecs.size());
    std::vector<std::pair<uint32_t, uint8_t>> idRootPairs;
    idRootPairs.reserve(stkSecs.size());
    std::vector<int16_t> tmpL;
    std::vector<int16_t> tmpR;

    for (size_t i = 0; i < stkSecs.size(); ++i) {
        auto& dec = decodedStrokes[i];
        if (!decodeNsmpStroke(body, *stkSecs[i], layout, filePeak, dec, tmpL, tmpR))
            continue;
        dec.pcmStartL = static_cast<uint32_t>(masterSamples.size());
        masterSamples.insert(masterSamples.end(), tmpL.begin(), tmpL.end());
        dec.pcmEndL = static_cast<uint32_t>(masterSamples.size());
        if (dec.channels == 2 && tmpR.size() == tmpL.size()) {
            dec.pcmStartR = static_cast<uint32_t>(masterSamples.size());
            masterSamples.insert(masterSamples.end(), tmpR.begin(), tmpR.end());
            dec.pcmEndR = static_cast<uint32_t>(masterSamples.size());
        }
        idRootPairs.emplace_back(dec.globalId, dec.rootKey);
    }

    if (masterSamples.empty()) {
        setErr("Falha ao decodificar amostras PCM NSMP");
        return nullptr;
    }

    struct ParsedZoneEntry {
        const NsmpStrokeDecoded* stroke = nullptr;
        int keyLo = 0;
        int keyHi = 127;
        int velLo = 0;
        int velHi = 127;
        float gain = 1.0f;
    };

    std::vector<ParsedZoneEntry> zoneEntries;
    const uint8_t* mapBytes = body + mapSec->payloadOffset;
    const size_t mapLen = mapSec->payloadLen;

    if (layout == NsmpLayout::V2) {
        constexpr size_t kCountAt = 785u;
        constexpr size_t kRecStart = 786u;
        const size_t stride = (mapSec->version == 9u) ? 12u : 15u;
        if (mapLen > kCountAt) {
            const float instGain = static_cast<float>(readU24BE(mapBytes)) / 1048576.0f;
            const size_t zoneCount = mapBytes[kCountAt];
            struct RawV2Z { uint8_t top; uint8_t strokeId; float gain; };
            std::vector<RawV2Z> rawZones;
            for (size_t i = 0; i < zoneCount && kRecStart + (i + 1) * stride <= mapLen; ++i) {
                const uint8_t* r = mapBytes + kRecStart + i * stride;
                const float zg = static_cast<float>(readU24BE(r + 3)) / 1048576.0f;
                rawZones.push_back({ r[9], r[2], std::clamp(instGain * zg, 0.02f, 4.0f) });
            }
            const bool descending = rawZones.size() >= 2 && rawZones.front().top >= rawZones.back().top;
            for (size_t i = 0; i < rawZones.size(); ++i) {
                const NsmpStrokeDecoded* matched = nullptr;
                for (const auto& st : decodedStrokes) {
                    if (st.valid && static_cast<uint8_t>(st.globalId & 0xffu) == rawZones[i].strokeId) {
                        matched = &st;
                        break;
                    }
                }
                if (!matched) continue;
                int keyLo = 0;
                int keyHi = rawZones[i].top;
                if (descending && i + 1 < rawZones.size()) {
                    keyLo = std::min<int>(keyHi, static_cast<int>(rawZones[i + 1].top) + 1);
                } else if (!descending && i > 0) {
                    keyLo = std::min<int>(keyHi, static_cast<int>(rawZones[i - 1].top) + 1);
                }
                zoneEntries.push_back({ matched, keyLo, keyHi, 0, 127, rawZones[i].gain });
            }
        }
    } else {
        const uint32_t mv = mapSec->version;
        size_t tableAt = 0;
        size_t recLen = (mv == 12u) ? 11u : 16u;
        size_t gidOff = (mv == 12u) ? 5u : 8u;
        bool tableFound = false;
        const size_t count = stkSecs.size();
        float instGain = 1.0f;
        if (mv == 21u && mapLen >= 3u) {
            const float g = static_cast<float>(readU24BE(mapBytes)) / 1048576.0f;
            if (g > 0.01f && g < 8.0f) instGain = g;
        }

        if (mv == 14u || mv == 21u) {
            const size_t countAt = (mv == 14u) ? 774u : 1317u;
            if (countAt + 1u + count * recLen <= mapLen && mapBytes[countAt] == count) {
                tableAt = countAt + 1u;
                tableFound = true;
            }
        } else if (mv == 12u) {
            for (size_t tail = 0; tail <= 8u; ++tail) {
                const size_t need = count * recLen + tail;
                if (mapLen < need + 1u) continue;
                const size_t at = mapLen - need;
                if (mapBytes[at - 1u] != count) continue;
                bool ok = true;
                for (size_t i = 0; i < count; ++i) {
                    const uint8_t* r = mapBytes + at + i * recLen;
                    const uint32_t gid = readU32BE(r + gidOff);
                    bool hit = false;
                    for (const auto& st : decodedStrokes) {
                        if (st.valid && st.globalId == gid && st.rootKey == r[0]) {
                            hit = true;
                            break;
                        }
                    }
                    if (!hit) { ok = false; break; }
                }
                if (ok) {
                    tableAt = at;
                    tableFound = true;
                    break;
                }
            }
        }

        if (tableFound) {
            struct RawW { const NsmpStrokeDecoded* st; int top; int low; int vLo; int vHi; };
            std::vector<RawW> raws;
            for (size_t i = 0; i < count && tableAt + (i + 1) * recLen <= mapLen; ++i) {
                const uint8_t* r = mapBytes + tableAt + i * recLen;
                const uint32_t gid = readU32BE(r + gidOff);
                const NsmpStrokeDecoded* matched = nullptr;
                for (const auto& st : decodedStrokes) {
                    if (st.valid && st.globalId == gid) { matched = &st; break; }
                }
                if (!matched) continue;
                const int top = r[1];
                const int low = (mv == 12u) ? 0 : r[2];
                const int vLo = (mv == 12u) ? 0 : r[14];
                const int vHi = (mv == 12u) ? 127 : r[15];
                raws.push_back({ matched, top, low, std::min(vLo, vHi), std::max(vLo, vHi) });
            }
            const bool descending = raws.size() >= 2 && raws.front().top >= raws.back().top;
            for (size_t i = 0; i < raws.size(); ++i) {
                int lo = raws[i].low;
                if (mv == 12u) {
                    if (descending && i + 1 < raws.size())
                        lo = std::min(raws[i].top, raws[i + 1].top + 1);
                    else if (!descending && i > 0)
                        lo = std::min(raws[i].top, raws[i - 1].top + 1);
                }
                const float g = std::clamp(instGain * std::pow(10.0f, raws[i].st->gainDb / 20.0f), 0.02f, 4.0f);
                zoneEntries.push_back({ raws[i].st, std::min(lo, raws[i].top), raws[i].top, raws[i].vLo, raws[i].vHi, g });
            }
        }
    }

    if (zoneEntries.empty()) {
        std::vector<const NsmpStrokeDecoded*> valid;
        for (const auto& st : decodedStrokes) {
            if (st.valid) valid.push_back(&st);
        }
        std::sort(valid.begin(), valid.end(), [](const auto* a, const auto* b) {
            return a->rootKey < b->rootKey;
        });
        for (size_t i = 0; i < valid.size(); ++i) {
            const int lo = (i == 0) ? 0 : (static_cast<int>(valid[i - 1]->rootKey) + static_cast<int>(valid[i]->rootKey) + 1) / 2;
            const int hi = (i + 1 == valid.size()) ? 127 : ((static_cast<int>(valid[i]->rootKey) + static_cast<int>(valid[i + 1]->rootKey) + 1) / 2) - 1;
            const float g = std::clamp(std::pow(10.0f, valid[i]->gainDb / 20.0f), 0.02f, 4.0f);
            zoneEntries.push_back({ valid[i], std::min(lo, hi), std::max(lo, hi), 0, 127, g });
        }
    }

    Sf2Preset preset;
    preset.bank = 0;
    preset.preset = 0;
    preset.name = bankName;

    for (const auto& ze : zoneEntries) {
        const auto& st = *ze.stroke;
        if (st.pcmEndL <= st.pcmStartL) continue;
        const uint32_t frameLen = st.pcmEndL - st.pcmStartL;
        const bool loopValid = st.hasLoop && st.loopOffsetFrames + 8u < frameLen;

        auto pushZ = [&](uint32_t sStart, uint32_t sEnd, float pan) {
            Sf2Zone z;
            z.keyLo = ze.keyLo;
            z.keyHi = ze.keyHi;
            z.velLo = ze.velLo;
            z.velHi = ze.velHi;
            z.sampleId = static_cast<int>(preset.zones.size());
            z.sampleRate = kNordFieldRate;
            z.start = sStart;
            z.end = sEnd;
            if (loopValid) {
                z.sampleModes = 1;
                z.loopStart = sStart + st.loopOffsetFrames;
                z.loopEnd = sEnd;
            } else {
                z.sampleModes = 0;
                z.loopStart = sStart;
                z.loopEnd = sEnd;
            }
            z.rootKey = st.rootKey;
            z.attenuationGain = ze.gain;
            z.pan = pan;
            z.filterFcHz = 19900.0f;
            const bool isPiano = isNordPianoName(bankName);
            const float normKey = std::clamp(static_cast<float>(st.rootKey) / 127.0f, 0.0f, 1.0f);
            const float pianoDecay = std::clamp(26.0f * std::pow(1.0f - normKey * 0.72f, 2.0f), 1.8f, 26.0f);
            z.attackSec = 0.002f;
            z.holdSec = 0.0f;
            z.decaySec = isPiano ? pianoDecay : 0.01f;
            z.sustainLevel = isPiano ? 0.0f : 1.0f;
            z.releaseSec = isPiano ? 0.18f : 0.08f;
            preset.zones.push_back(std::move(z));
        };

        if (st.channels == 2 && st.pcmEndR > st.pcmStartR) {
            pushZ(st.pcmStartL, st.pcmEndL, -1.0f);
            pushZ(st.pcmStartR, st.pcmEndR, 1.0f);
        } else {
            pushZ(st.pcmStartL, st.pcmEndL, 0.0f);
        }
    }

    if (preset.zones.empty()) {
        setErr("NSMP sem zonas validas");
        return nullptr;
    }

    std::vector<Sf2Preset> presets;
    presets.push_back(std::move(preset));
    return Sf2Bank::createDecodedBank(sourceId, bankName, std::move(masterSamples), std::move(presets));
}

} // namespace

bool NordBankDecoder::isCbinContainer(const void* data, size_t sizeBytes) noexcept {
    if (!data || sizeBytes < 0x1a)
        return false;
    return matchFourCC(static_cast<const uint8_t*>(data), "CBIN");
}

CbinMetadata NordBankDecoder::inspectCbinHeader(const void* data, size_t sizeBytes) {
    CbinMetadata meta;
    if (!isCbinContainer(data, sizeBytes))
        return meta;

    const auto* bytes = static_cast<const uint8_t*>(data);
    meta.valid = true;
    meta.formatTag = readCString(bytes + 0x08, 4);
    meta.contentVersion = readU32LE(bytes + 0x14);

    const uint16_t bankLe = static_cast<uint16_t>(bytes[0x0c]) | (static_cast<uint16_t>(bytes[0x0d]) << 8);
    const uint16_t locLe = static_cast<uint16_t>(bytes[0x0e]) | (static_cast<uint16_t>(bytes[0x0f]) << 8);
    if (meta.formatTag == "ns4p") {
        const char bankChar = static_cast<char>('A' + std::min<uint16_t>(7, bankLe));
        meta.bankLocation = std::string(1, bankChar) + ":" + std::to_string((locLe / 8) + 1) + std::to_string((locLe % 8) + 1);
    }

    const uint32_t gen = readU32LE(bytes + 0x04);
    const size_t bodyStart = (gen == 0u) ? 0x18u : (gen == 1u ? 0x2cu : 0u);
    const size_t trailerLen = (gen == 0u) ? 2u : 0u;
    if (bodyStart == 0u || sizeBytes <= bodyStart + trailerLen)
        return meta;

    const uint8_t* body = bytes + bodyStart;
    const size_t bodyLen = sizeBytes - bodyStart - trailerLen;

    if (meta.formatTag == "npno" && bodyLen >= 0x732u && matchFourCC(body, "CNSP")) {
        std::string combined = readCString(body + 0x1c, 32);
        const auto sep = combined.find('#');
        meta.bankName = (sep != std::string::npos) ? combined.substr(0, sep) : combined;
        meta.zonesCount = static_cast<size_t>(readU16BE(body + 0x620));
    } else if (meta.formatTag == "nsmp") {
        const NsmpLayout layout = (meta.contentVersion >= 400u)
            ? NsmpLayout::V4
            : (meta.contentVersion >= 300u ? NsmpLayout::V3 : NsmpLayout::V2);
        const size_t hdrSize = (layout == NsmpLayout::V2) ? 9u : 12u;
        size_t cursor = 0;
        size_t stkCount = 0;
        while (cursor + hdrSize <= bodyLen) {
            const uint8_t* sh = body + cursor;
            std::string tag;
            uint32_t secLen = 0;
            if (layout == NsmpLayout::V2) {
                if (sh[3] != 0) break;
                tag = std::string(reinterpret_cast<const char*>(sh), 3);
                secLen = readU32BE(sh + 5);
            } else {
                tag = std::string(reinterpret_cast<const char*>(sh), 4);
                secLen = readU32BE(sh + 8);
            }
            const size_t payloadOff = cursor + hdrSize;
            if (layout == NsmpLayout::V2 && tag == "hdr" && payloadOff + 13u <= bodyLen) {
                const auto parsedName = readCString(body + payloadOff + 12u, std::min<size_t>(32u, bodyLen - (payloadOff + 12u)));
                if (!parsedName.empty()) meta.bankName = parsedName;
            } else if (layout != NsmpLayout::V2 && tag == std::string("\0hdr", 4) && payloadOff + 11u <= bodyLen) {
                const auto parsedName = readCString(body + payloadOff + 10u, std::min<size_t>(66u, bodyLen - (payloadOff + 10u)));
                if (!parsedName.empty()) meta.bankName = parsedName;
            } else if ((layout == NsmpLayout::V2 && tag == "stk") || (layout != NsmpLayout::V2 && tag == std::string("\0stk", 4))) {
                ++stkCount;
            }
            if (secLen > bodyLen - payloadOff) break;
            cursor = payloadOff + secLen;
        }
        meta.zonesCount = stkCount;
    }

    return meta;
}

std::shared_ptr<const Sf2Bank> NordBankDecoder::parseFromMemory(const std::string& sourceId,
                                                                const void* data,
                                                                size_t sizeBytes,
                                                                std::string* outError) {
    auto setErr = [outError](const std::string& msg) {
        if (outError) *outError = msg;
    };

    if (!isCbinContainer(data, sizeBytes)) {
        setErr("Conteiner CBIN Nord invalido");
        return nullptr;
    }

    const auto* bytes = static_cast<const uint8_t*>(data);
    const uint32_t gen = readU32LE(bytes + 0x04);
    size_t bodyStart = 0;
    size_t trailerLen = 0;
    if (gen == 0u) {
        bodyStart = 0x18u;
        trailerLen = 2u;
    } else if (gen == 1u) {
        bodyStart = 0x2cu;
        trailerLen = 0u;
    } else {
        setErr("Geracao CBIN nao suportada (" + std::to_string(gen) + ")");
        return nullptr;
    }

    if (sizeBytes <= bodyStart + trailerLen) {
        setErr("Arquivo CBIN truncado");
        return nullptr;
    }

    const uint8_t* body = bytes + bodyStart;
    const size_t bodyLen = sizeBytes - bodyStart - trailerLen;
    const uint32_t version = readU32LE(bytes + 0x14);

    if (matchFourCC(bytes + 0x08, "npno")) {
        return parseNpnoBody(sourceId, version, body, bodyLen, outError);
    }
    if (matchFourCC(bytes + 0x08, "nsmp")) {
        return parseNsmpBody(sourceId, version, body, bodyLen, outError);
    }
    setErr("Formato CBIN '" + readCString(bytes + 0x08, 4) + "' nao eh timbre de audio (.npno/.nsmp)");
    return nullptr;
}

} // namespace nord
