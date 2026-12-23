#pragma once

#include <array>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace nord {

struct Sf2SampleHeader {
    std::string name;
    uint32_t start = 0;
    uint32_t end = 0;
    uint32_t loopStart = 0;
    uint32_t loopEnd = 0;
    uint32_t sampleRate = 44100;
    uint8_t originalPitch = 60;
    int8_t correction = 0;
    uint16_t sampleLink = 0;
    uint16_t sampleType = 1;
};

struct Sf2Zone {
    int keyLo = 0;
    int keyHi = 127;
    int velLo = 0;
    int velHi = 127;
    int sampleId = -1;
    uint32_t sampleRate = 44100;
    uint32_t start = 0;
    uint32_t end = 0;
    uint32_t loopStart = 0;
    uint32_t loopEnd = 0;
    int sampleModes = 0; // 0 = no loop, 1 = continuous, 3 = loop while held
    int rootKey = 60;
    int coarseTune = 0;
    int fineTune = 0;
    int chCorrection = 0;
    int scaleTuning = 100;
    float attenuationGain = 1.0f;
    float pan = 0.0f; // -1..1
    float filterFcHz = 19900.0f;
    float attackSec = 0.002f;
    float holdSec = 0.0f;
    float decaySec = 0.01f;
    float sustainLevel = 1.0f;
    float releaseSec = 0.03f;
};

struct Sf2Preset {
    int bank = 0;
    int preset = 0;
    std::string name;
    std::vector<Sf2Zone> zones;
};

class Sf2Bank {
public:
    static std::shared_ptr<const Sf2Bank> parseFromMemory(const std::string& sourceId,
                                                          const void* data,
                                                          size_t sizeBytes,
                                                          std::string* outError = nullptr);
    static std::shared_ptr<const Sf2Bank> createDecodedBank(std::string sourceId,
                                                            std::string bankName,
                                                            std::vector<int16_t> samples,
                                                            std::vector<Sf2Preset> presets);

    const std::string& getSourceId() const { return sourceId_; }
    const std::string& getBankName() const { return bankName_; }
    const std::vector<int16_t>& getSamples() const { return samples_; }
    const std::vector<Sf2Preset>& getPresets() const { return presets_; }
    const Sf2Preset* findPreset(int bank, int preset) const;
    size_t getPresetCount() const { return presets_.size(); }
    size_t getTotalZoneCount() const {
        size_t total = 0;
        for (const auto& p : presets_)
            total += p.zones.size();
        return total;
    }
    size_t getEstimatedBytes() const noexcept {
        return samples_.size() * sizeof(int16_t)
             + sampleHeaders_.size() * sizeof(Sf2SampleHeader)
             + presets_.size() * 128u;
    }
    bool empty() const { return presets_.empty() || samples_.empty(); }

private:
    std::string sourceId_;
    std::string bankName_;
    std::vector<int16_t> samples_;
    std::vector<Sf2SampleHeader> sampleHeaders_;
    std::vector<Sf2Preset> presets_;
};

struct Sf2LayerTarget {
    std::shared_ptr<const Sf2Bank> bankPtr;
    int bankNum = 0;
    int presetNum = 0;
};

enum class Sf2SectionKind : int {
    PianoA = 0,
    PianoB = 1,
    SynthA = 2,
    SynthB = 3,
    SynthC = 4,
    Organ = 5
};

struct Sf2Voice {
    bool active = false;
    bool held = false;
    int midiNote = 60;
    Sf2SectionKind section = Sf2SectionKind::PianoA;
    std::shared_ptr<const Sf2Bank> bank;
    Sf2Zone zone;

    double position = 0.0;
    double stepBase = 1.0;
    float velocityGain = 0.8f;

    // Envelope state: 0=idle, 1=attack, 2=hold, 3=decay, 4=sustain, 5=release
    int envStage = 0;
    float envLevel = 0.0f;
    float holdElapsedSec = 0.0f;
    bool releasing = false;

    // Simple 1-pole lowpass state for SF2 initialFilterFc & Nord timbre/cutoff
    float filterZ = 0.0f;
};

class Sf2VoicePool {
public:
    static constexpr int kMaxSf2Voices = 64;

    void reset();
    void triggerNote(Sf2SectionKind section,
                     const std::shared_ptr<const Sf2Bank>& bank,
                     int bankNum,
                     int presetNum,
                     int midiNote,
                     float velocity);
    void releaseNote(int midiNote, bool sustainDown);
    void releaseSustained();

    void render(float* organOutL,
                float* organOutR,
                float* pianoOutL,
                float* pianoOutR,
                float* synthOutL,
                float* synthOutR,
                int numSamples,
                double hostSampleRate,
                float pitchBendRatio,
                float organLevel,
                float pianoLevelA,
                float pianoLevelB,
                float pianoBright,
                bool pianoSoftRelease,
                float synthLevelA,
                float synthLevelB,
                float synthLevelC,
                float synthCutoff,
                float synthAttack,
                float synthRelease);

private:
    Sf2Voice* allocateVoice();
    std::array<Sf2Voice, kMaxSf2Voices> voices_ {};
};

} // namespace nord
