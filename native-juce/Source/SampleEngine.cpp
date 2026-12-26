#include "SampleEngine.h"

#include <algorithm>
#include <cmath>

namespace stageon
{
namespace
{
inline float faderPosToGain(float pos01) noexcept
{
    const float p = std::clamp(pos01, 0.0f, 1.0f);
    if (p <= 0.005f)
        return 0.0f;
    if (p <= 0.80f)
    {
        const float norm = (p - 0.005f) / 0.795f;
        return std::pow(norm, 2.2f);
    }
    const float boostDb = ((p - 0.80f) / 0.20f) * 6.0f;
    return std::pow(10.0f, boostDb / 20.0f);
}

inline float safetySoftCeiling(float x) noexcept
{
    constexpr float kKnee = 0.90f;    // ~ -0.9 dBFS: completely linear & untouched below this
    constexpr float kCeiling = 0.985f; // ~ -0.13 dBFS: absolute DAC safety ceiling
    const float ax = std::abs(x);
    if (ax <= kKnee)
        return x;
    const float over = ax - kKnee;
    const float span = kCeiling - kKnee;
    const float shaped = kKnee + span * std::tanh(over / span);
    return x >= 0.0f ? shaped : -shaped;
}

juce::String makeCacheKey(const juce::String& libraryId, int bank, int preset)
{
    return libraryId + ":" + juce::String(bank) + ":" + juce::String(preset);
}

juce::String targetToString(int t)
{
    if (t == 1) return "drum";
    if (t == 2) return "pad";
    return "channel";
}

LoadSummary buildSummary(const InstrumentLoadResult& res,
                         const juce::String& target,
                         int targetIndex,
                         const juce::String& libraryId,
                         const juce::String& fileName)
{
    LoadSummary s;
    s.target = target;
    s.targetIndex = targetIndex;
    s.libraryId = libraryId;
    s.fileName = fileName;

    if (res.ok())
    {
        s.ok = true;
        s.status = "loaded";
        s.format = res.instrument->format;
        s.bankName = res.instrument->bankName;
        s.presetName = res.instrument->presetName;
        s.bank = res.instrument->bank;
        s.preset = res.instrument->preset;
        s.has24Bit = res.instrument->has24BitExtension;
        s.zoneCount = static_cast<int>(res.instrument->zones.size());
        s.availablePresets = res.instrument->availablePresets;
    }
    else
    {
        s.ok = false;
        s.status = "failed";
        s.error = res.errorMessage.isNotEmpty()
                ? res.errorMessage
                : "Nao foi possivel carregar o arquivo de timbre.";
    }
    return s;
}
} // namespace

SampleEngine::SampleEngine()
    : juce::Thread("StageOnAsyncLoader")
{
    formatManager.registerBasicFormats();
    for (int i = 0; i < kNumChannels; ++i)
        configs[static_cast<size_t>(i)].power = (i < 4);

    startThread(juce::Thread::Priority::low);
}

SampleEngine::~SampleEngine()
{
    signalThreadShouldExit();
    notify();
    stopThread(4000);
}

void SampleEngine::run()
{
    while (!threadShouldExit())
    {
        LoadJob job;
        bool hasJob = false;

        {
            const juce::ScopedLock lock(jobLock);
            if (!jobQueue.empty())
            {
                job = std::move(jobQueue.front());
                jobQueue.pop_front();
                hasJob = true;
            }
        }

        if (hasJob)
        {
            processJob(job);
            collectRetiredAssets();
            continue;
        }

        collectRetiredAssets();
        wait(120);
    }
}

void SampleEngine::collectRetiredAssets()
{
    std::array<std::shared_ptr<const SampleBufferAsset>, kRetireCapacity> toFree;
    bool any = false;
    {
        const juce::SpinLock::ScopedTryLockType lock(stateLock);
        if (lock.isLocked())
        {
            for (size_t i = 0; i < kRetireCapacity; ++i)
            {
                if (retireQueue[i] != nullptr)
                {
                    toFree[i] = std::move(retireQueue[i]);
                    any = true;
                }
            }
        }
    }
    // `toFree` goes out of scope here on the background thread (never on the audio thread)
    (void)any;
}

void SampleEngine::retireAssetRT(std::shared_ptr<const SampleBufferAsset>& asset)
{
    if (asset == nullptr)
        return;

    const size_t idx = retireWriteIdx;
    retireWriteIdx = (retireWriteIdx + 1) % kRetireCapacity;
    retireQueue[idx] = std::move(asset);
}

std::shared_ptr<const LoadedInstrument> SampleEngine::cacheLookupLocked(const juce::String& key)
{
    const auto it = lruIndex.find(key);
    if (it == lruIndex.end())
        return nullptr;

    // Move accessed entry to MRU front
    lruList.splice(lruList.begin(), lruList, it->second);
    return it->second->instrument;
}

void SampleEngine::cacheInsertLocked(const juce::String& key, std::shared_ptr<const LoadedInstrument> inst)
{
    if (!inst)
        return;

    if (const auto existing = lruIndex.find(key); existing != lruIndex.end())
    {
        lruTotalBytes -= std::min(lruTotalBytes, existing->second->bytes);
        lruList.erase(existing->second);
        lruIndex.erase(existing);
    }

    const size_t entryBytes = inst->estimatedBytes;
    while (lruTotalBytes + entryBytes > kMaxLruCacheBytes && !lruList.empty())
    {
        const auto& last = lruList.back();
        lruTotalBytes -= std::min(lruTotalBytes, last.bytes);
        lruIndex.erase(last.key);
        lruList.pop_back();
    }

    lruList.push_front({ key, std::move(inst), entryBytes });
    lruIndex[key] = lruList.begin();
    lruTotalBytes += entryBytes;
}

void SampleEngine::pushLoadEvent(LoadSummary summary)
{
    const juce::ScopedLock lock(eventLock);
    loadEvents.push_back(std::move(summary));
    if (loadEvents.size() > 64)
        loadEvents.erase(loadEvents.begin());
}

std::vector<LoadSummary> SampleEngine::drainLoadEvents()
{
    const juce::ScopedLock lock(eventLock);
    std::vector<LoadSummary> out;
    out.swap(loadEvents);
    return out;
}

void SampleEngine::enqueueJob(LoadJob job)
{
    LoadSummary pending;
    pending.ok = false;
    pending.status = "loading";
    pending.target = targetToString(static_cast<int>(job.target));
    pending.targetIndex = job.index;
    pending.libraryId = job.libraryId;
    pending.fileName = job.fileName.isNotEmpty() ? job.fileName : job.file.getFileName();
    pushLoadEvent(std::move(pending));

    {
        const juce::ScopedLock lock(jobLock);
        jobQueue.push_back(std::move(job));
    }
    notify();
}

void SampleEngine::processJob(const LoadJob& job)
{
    const juce::String targetStr = targetToString(static_cast<int>(job.target));
    const juce::String fName = job.fileName.isNotEmpty() ? job.fileName : job.file.getFileName();

    InstrumentLoadResult res;

    if (job.kind == JobKind::File)
    {
        const juce::String libKey = job.libraryId.isNotEmpty()
                                  ? job.libraryId
                                  : ("native-" + juce::String::toHexString(job.file.getFullPathName().hashCode64()));

        {
            const juce::ScopedLock cLock(cacheLock);
            libraryFiles[libKey] = job.file;
            if (auto cached = cacheLookupLocked(makeCacheKey(libKey, job.targetBank, job.targetPreset)))
            {
                res.status = "loaded";
                res.instrument = std::move(cached);
            }
        }

        if (!res.ok())
        {
            res = SoundFontLoader::loadFromFile(job.file, formatManager, job.targetBank, job.targetPreset);
            if (res.ok())
            {
                const juce::ScopedLock cLock(cacheLock);
                cacheInsertLocked(makeCacheKey(libKey, job.targetBank, job.targetPreset), res.instrument);
                cacheInsertLocked(makeCacheKey(libKey, res.instrument->bank, res.instrument->preset), res.instrument);
            }
        }
    }
    else if (job.kind == JobKind::LibraryPreset)
    {
        juce::File fileOnDisk;
        {
            const juce::ScopedLock cLock(cacheLock);
            if (auto cached = cacheLookupLocked(makeCacheKey(job.libraryId, job.targetBank, job.targetPreset)))
            {
                res.status = "loaded";
                res.instrument = std::move(cached);
            }
            else if (const auto it = libraryFiles.find(job.libraryId); it != libraryFiles.end())
            {
                fileOnDisk = it->second;
            }
        }

        if (!res.ok())
        {
            if (fileOnDisk.existsAsFile())
            {
                res = SoundFontLoader::loadFromFile(fileOnDisk, formatManager, job.targetBank, job.targetPreset);
                if (res.ok())
                {
                    const juce::ScopedLock cLock(cacheLock);
                    cacheInsertLocked(makeCacheKey(job.libraryId, job.targetBank, job.targetPreset), res.instrument);
                    cacheInsertLocked(makeCacheKey(job.libraryId, res.instrument->bank, res.instrument->preset), res.instrument);
                }
            }
            else
            {
                res.status = "failed";
                res.errorMessage = "Arquivo de origem nao encontrado no cache nativo.";
            }
        }
    }
    else if (job.kind == JobKind::Memory)
    {
        res = SoundFontLoader::loadFromMemory(job.bytes.getData(), job.bytes.getSize(), fName, formatManager,
                                              job.targetBank, job.targetPreset);
    }

    // Swap pointer into active audio engine state (RT-safe via SpinLock; old shared_ptr released outside lock on worker thread)
    std::shared_ptr<const LoadedInstrument> oldInst;
    std::shared_ptr<const SampleBufferAsset> oldAsset;

    if (job.target == JobTarget::Channel && job.index >= 0 && job.index < kNumChannels)
    {
        const juce::SpinLock::ScopedLockType lock(stateLock);
        oldInst = std::move(channelInstruments[static_cast<size_t>(job.index)]);
        channelInstruments[static_cast<size_t>(job.index)] = res.ok() ? res.instrument : nullptr;
        presetGeneration.fetch_add(1, std::memory_order_relaxed);
    }
    else if (job.target == JobTarget::Drum && job.index >= 0 && job.index < kNumDrumPads)
    {
        const juce::SpinLock::ScopedLockType lock(stateLock);
        oldAsset = std::move(drumAssets[static_cast<size_t>(job.index)]);
        drumAssets[static_cast<size_t>(job.index)] = res.ok() ? res.instrument->zones[0].asset : nullptr;
    }
    else if (job.target == JobTarget::Pad)
    {
        std::shared_ptr<const SampleBufferAsset> chosenAsset;
        int chosenRoot = 60;
        if (res.ok() && res.instrument && !res.instrument->zones.empty())
        {
            const InstrumentZone* best = &res.instrument->zones[0];
            int bestScore = -100000;
            for (const auto& z : res.instrument->zones)
            {
                if (!z.asset || z.asset->buffer.getNumSamples() < 64)
                    continue;
                int score = -std::abs(z.rootKey - 60) * 10;
                if (z.loopEnabled && z.loopEnd > z.loopStart + 32)
                    score += 200;
                score += std::min(150, z.asset->buffer.getNumSamples() / 1024);
                if (score > bestScore)
                {
                    bestScore = score;
                    best = &z;
                }
            }
            chosenAsset = best->asset;
            chosenRoot = std::clamp(best->rootKey, 12, 108);
        }

        const juce::SpinLock::ScopedLockType lock(stateLock);
        oldAsset = std::move(continuousPadAsset);
        continuousPadAsset = std::move(chosenAsset);
        continuousPadRootKey = chosenRoot;
        rebuildPadVoicesLocked();
    }

    // Explicitly destroy old instruments/assets here on the background worker thread
    oldInst.reset();
    oldAsset.reset();

    pushLoadEvent(buildSummary(res, targetStr, job.index, job.libraryId, fName));
}

void SampleEngine::registerLibraryFile(const juce::String& libraryId, const juce::File& file)
{
    if (libraryId.isEmpty() || !file.existsAsFile())
        return;
    const juce::ScopedLock cLock(cacheLock);
    libraryFiles[libraryId] = file;
}

void SampleEngine::requestLoadChannelFile(int channelIndex,
                                          const juce::String& libraryId,
                                          const juce::File& file,
                                          int targetBank,
                                          int targetPreset)
{
    LoadJob job;
    job.kind = JobKind::File;
    job.target = JobTarget::Channel;
    job.index = channelIndex;
    job.libraryId = libraryId.isNotEmpty()
                  ? libraryId
                  : ("native-" + juce::String::toHexString(file.getFullPathName().hashCode64()));
    job.file = file;
    job.fileName = file.getFileName();
    job.targetBank = targetBank;
    job.targetPreset = targetPreset;
    enqueueJob(std::move(job));
}

void SampleEngine::requestLoadChannelByLibraryId(int channelIndex,
                                                 const juce::String& libraryId,
                                                 int targetBank,
                                                 int targetPreset)
{
    LoadJob job;
    job.kind = JobKind::LibraryPreset;
    job.target = JobTarget::Channel;
    job.index = channelIndex;
    job.libraryId = libraryId;
    job.targetBank = targetBank;
    job.targetPreset = targetPreset;
    enqueueJob(std::move(job));
}

void SampleEngine::requestLoadChannelFromMemory(int channelIndex,
                                                juce::MemoryBlock data,
                                                const juce::String& fileName)
{
    LoadJob job;
    job.kind = JobKind::Memory;
    job.target = JobTarget::Channel;
    job.index = channelIndex;
    job.fileName = fileName;
    job.bytes = std::move(data);
    enqueueJob(std::move(job));
}

void SampleEngine::requestLoadDrumPadFromMemory(int padIndex,
                                                juce::MemoryBlock data,
                                                const juce::String& fileName)
{
    LoadJob job;
    job.kind = JobKind::Memory;
    job.target = JobTarget::Drum;
    job.index = padIndex;
    job.fileName = fileName;
    job.bytes = std::move(data);
    enqueueJob(std::move(job));
}

void SampleEngine::requestLoadContinuousPadFromMemory(juce::MemoryBlock data,
                                                      const juce::String& fileName)
{
    LoadJob job;
    job.kind = JobKind::Memory;
    job.target = JobTarget::Pad;
    job.index = 0;
    job.fileName = fileName;
    job.bytes = std::move(data);
    enqueueJob(std::move(job));
}

void SampleEngine::prepare(double sampleRate, int maxBlockSize)
{
    currentSampleRate = sampleRate > 0.0 ? sampleRate : 44100.0;
    currentBlockSize = std::max(64, maxBlockSize);

    juce::dsp::ProcessSpec stereoSpec;
    stereoSpec.sampleRate = currentSampleRate;
    stereoSpec.maximumBlockSize = static_cast<juce::uint32>(currentBlockSize);
    stereoSpec.numChannels = 2;

    juce::dsp::ProcessSpec monoSpec;
    monoSpec.sampleRate = currentSampleRate;
    monoSpec.maximumBlockSize = static_cast<juce::uint32>(currentBlockSize);
    monoSpec.numChannels = 1;

    for (int i = 0; i < kNumChannels; ++i)
    {
        auto& bus = channelBuses[static_cast<size_t>(i)];
        bus.filter.prepare(stereoSpec);
        bus.filter.setType(juce::dsp::StateVariableTPTFilterType::lowpass);

        bus.mod1WahFilter.prepare(stereoSpec);
        bus.mod1WahFilter.setType(juce::dsp::StateVariableTPTFilterType::bandpass);
        bus.mod1WahFilter.setResonance(2.8f);

        bus.ampLowL.prepare(monoSpec);
        bus.ampLowR.prepare(monoSpec);
        bus.ampMidL.prepare(monoSpec);
        bus.ampMidR.prepare(monoSpec);
        bus.ampHighL.prepare(monoSpec);
        bus.ampHighR.prepare(monoSpec);
        bus.ampEqActive = false;
        bus.rotaryPhase = 0.0;

        bus.compressor.prepare(stereoSpec);
        bus.chorus.prepare(stereoSpec);
        bus.reverb.setSampleRate(currentSampleRate);
        bus.reverb.reset();

        const int maxDelay = static_cast<int>(std::min(190000.0, currentSampleRate * 2.0));
        bus.delayL.prepare(stereoSpec);
        bus.delayR.prepare(stereoSpec);
        bus.delayL.setMaximumDelayInSamples(maxDelay);
        bus.delayR.setMaximumDelayInSamples(maxDelay);

        bus.scratch.setSize(2, currentBlockSize, false, true, true);
        const int magicBufLen = std::max(8192, static_cast<int>(currentSampleRate * 0.75));
        bus.magic2Buf.setSize(2, magicBufLen, false, true, true);
        bus.magic2WritePos = 0;
        bus.magic1Phase = 0.0;
        bus.magic2StepPhase = 0.0;
        bus.magic2GrainPhase = 0.0;
        bus.magic2StepIndex = 0;
        bus.magic1LpL = 0.0f;
        bus.magic1LpR = 0.0f;
        bus.mod1Phase = 0.0;
        bus.mod1Env = 0.0f;
        bus.delayLpL = 0.0f;
        bus.delayLpR = 0.0f;
        bus.delayWowPhase = 0.0;
        bus.mod2Phase = 0.0;
        bus.phaserL.fill(0.0f);
        bus.phaserR.fill(0.0f);
        bus.chorusWasActive = false;
        bus.reverbWasActive = false;
        bus.delayWasActive = false;
        bus.magic1WasActive = false;
        bus.magic2WasActive = false;
        bus.mod1WasActive = false;
        bus.mod2WasActive = false;
        applyChannelDspParams(i);
    }

    padFilter.prepare(stereoSpec);
    padFilter.setType(juce::dsp::StateVariableTPTFilterType::lowpass);
    padFilter.setCutoffFrequency(std::clamp(padCutoffHz, 200.0f, 16000.0f));
    padFilter.setResonance(0.9f);
    padScratch.setSize(2, currentBlockSize, false, true, true);

    drumScratch.setSize(2, currentBlockSize, false, true, true);
    fxBusScratch.setSize(2, currentBlockSize, false, true, true);
    pluginHost.prepare(currentSampleRate, currentBlockSize);

    masterLowL.prepare(monoSpec);
    masterLowR.prepare(monoSpec);
    masterMidL.prepare(monoSpec);
    masterMidR.prepare(monoSpec);
    masterHighL.prepare(monoSpec);
    masterHighR.prepare(monoSpec);
    updateMasterEqCoeffs();

    masterLimiter.prepare(stereoSpec);
    masterLimiter.setThreshold(-1.0f);
    masterLimiter.setRelease(60.0f);
}

void SampleEngine::release()
{
    panic();
    for (auto& bus : channelBuses)
    {
        bus.filter.reset();
        bus.mod1WahFilter.reset();
        bus.ampLowL.reset();
        bus.ampLowR.reset();
        bus.ampMidL.reset();
        bus.ampMidR.reset();
        bus.ampHighL.reset();
        bus.ampHighR.reset();
        bus.compressor.reset();
        bus.chorus.reset();
        bus.reverb.reset();
        bus.delayL.reset();
        bus.delayR.reset();
        bus.magic2Buf.clear();
        bus.magic2WritePos = 0;
        bus.magic1Phase = 0.0;
        bus.magic2StepPhase = 0.0;
        bus.magic2GrainPhase = 0.0;
        bus.magic2StepIndex = 0;
        bus.mod1Phase = 0.0;
        bus.mod1Env = 0.0f;
        bus.rotaryPhase = 0.0;
        bus.delayLpL = 0.0f;
        bus.delayLpR = 0.0f;
        bus.delayWowPhase = 0.0;
        bus.mod2Phase = 0.0;
        bus.phaserL.fill(0.0f);
        bus.phaserR.fill(0.0f);
        bus.magic1LpL = 0.0f;
        bus.magic1LpR = 0.0f;
        bus.chorusWasActive = false;
        bus.reverbWasActive = false;
        bus.delayWasActive = false;
        bus.magic1WasActive = false;
        bus.magic2WasActive = false;
        bus.mod1WasActive = false;
        bus.mod2WasActive = false;
        bus.sustainDown = false;
        bus.expressionGain = 1.0f;
        bus.modWheel = 0.0f;
        bus.pitchBendRatio = 1.0f;
    }
    padFilter.reset();
    masterLowL.reset();
    masterLowR.reset();
    masterMidL.reset();
    masterMidR.reset();
    masterHighL.reset();
    masterHighR.reset();
    pluginHost.release();
    masterLimiter.reset();
}

void SampleEngine::clearChannelAudio(int channelIndex)
{
    if (channelIndex < 0 || channelIndex >= kNumChannels)
        return;

    std::shared_ptr<const LoadedInstrument> oldInst;
    {
        const juce::SpinLock::ScopedLockType lock(stateLock);
        oldInst = std::move(channelInstruments[static_cast<size_t>(channelIndex)]);

        const int gen = presetGeneration.load(std::memory_order_relaxed);
        for (auto& v : voices)
        {
            if (v.active && !v.isDrum && v.channelIndex == channelIndex && v.generation == gen)
                v.stage = EnvStage::Release;
        }
        auto& bus = channelBuses[static_cast<size_t>(channelIndex)];
        bus.reverb.reset();
        bus.delayL.reset();
        bus.delayR.reset();
        bus.chorus.reset();
        bus.magic2Buf.clear();
        bus.magic2WritePos = 0;
        bus.magic1Phase = 0.0;
        bus.magic2StepPhase = 0.0;
        bus.magic2GrainPhase = 0.0;
        bus.magic2StepIndex = 0;
        bus.magic1LpL = 0.0f;
        bus.magic1LpR = 0.0f;
        bus.chorusWasActive = false;
        bus.reverbWasActive = false;
        bus.delayWasActive = false;
        bus.magic1WasActive = false;
        bus.magic2WasActive = false;
    }
    oldInst.reset();
}

void SampleEngine::clearDrumPadAudio(int padIndex)
{
    if (padIndex < 0 || padIndex >= kNumDrumPads)
        return;
    std::shared_ptr<const SampleBufferAsset> oldAsset;
    {
        const juce::SpinLock::ScopedLockType lock(stateLock);
        oldAsset = std::move(drumAssets[static_cast<size_t>(padIndex)]);
    }
    oldAsset.reset();
}

void SampleEngine::clearContinuousPadAudio()
{
    std::shared_ptr<const SampleBufferAsset> oldAsset;
    {
        const juce::SpinLock::ScopedLockType lock(stateLock);
        oldAsset = std::move(continuousPadAsset);
        continuousPadRootKey = 60;
        for (auto& pv : padVoices)
            pv.active = false;
    }
    oldAsset.reset();
}

void SampleEngine::rebuildPadVoicesLocked()
{
    for (auto& pv : padVoices)
        pv.active = false;

    if (!continuousPadAsset || continuousPadAsset->buffer.getNumSamples() < 4)
        return;

    const int offsets[4] = { 0, 7, 12, padToneMode == 1 ? 19 : 12 };
    const float gains[4] = { 0.48f, 0.30f, 0.24f + padShimmer * 0.20f, padShimmer * 0.22f };
    const double srRatio = continuousPadAsset->sampleRate / currentSampleRate;

    for (size_t i = 0; i < 4; ++i)
    {
        if (gains[i] <= 0.01f)
            continue;
        auto& pv = padVoices[i];
        pv.active = true;
        pv.position = 0.0;
        const int targetMidi = std::clamp(padRootMidi + offsets[i] - continuousPadRootKey, -48, 48);
        pv.increment = std::pow(2.0, static_cast<double>(targetMidi) / 12.0) * srRatio;
        pv.gain = gains[i];
    }
}

void SampleEngine::setContinuousPadState(bool enabled,
                                         int rootMidiNote,
                                         float volume01,
                                         float cutoffHz,
                                         float shimmer01,
                                         int toneMode)
{
    const juce::SpinLock::ScopedLockType lock(stateLock);
    const bool rootChanged = (padRootMidi != rootMidiNote || padToneMode != toneMode);
    padEnabled = enabled;
    padRootMidi = std::clamp(rootMidiNote, 12, 108);
    padVolume = std::clamp(volume01, 0.0f, 1.0f);
    padCutoffHz = std::clamp(cutoffHz, 200.0f, 16000.0f);
    padShimmer = std::clamp(shimmer01, 0.0f, 1.0f);
    padToneMode = toneMode;
    padFilter.setCutoffFrequency(padCutoffHz);
    if (rootChanged)
        rebuildPadVoicesLocked();
    else
    {
        const float gains[4] = { 0.48f, 0.30f, 0.24f + padShimmer * 0.20f, padShimmer * 0.22f };
        for (size_t i = 0; i < 4; ++i)
            padVoices[i].gain = gains[i];
    }
}

void SampleEngine::setChannelConfig(int channelIndex, const ChannelConfig& cfg)
{
    if (channelIndex < 0 || channelIndex >= kNumChannels)
        return;

    const juce::SpinLock::ScopedLockType lock(stateLock);
    configs[static_cast<size_t>(channelIndex)] = cfg;
    applyChannelDspParams(channelIndex);
}

void SampleEngine::applyChannelDspParams(int ch)
{
    const auto& cfg = configs[static_cast<size_t>(ch)];
    auto& bus = channelBuses[static_cast<size_t>(ch)];

    bus.filter.setCutoffFrequency(std::clamp(cfg.cutoffHz, 200.0f, 18000.0f));
    bus.filter.setResonance(std::clamp(cfg.resonance, 0.5f, 12.0f));

    const float compAmt = cfg.fxEnabled ? std::clamp(cfg.compAmount, 0.0f, 1.0f) : 0.0f;
    bus.compressor.setThreshold(-compAmt * 32.0f);
    bus.compressor.setRatio(1.0f + compAmt * 10.0f);
    bus.compressor.setAttack(cfg.compFast ? 2.5f : 18.0f);
    bus.compressor.setRelease(140.0f);

    // 01. MOD 1 reset when turned off
    const float mod1Amt = cfg.fxEnabled ? std::clamp(cfg.mod1Amount, 0.0f, 1.0f) : 0.0f;
    const bool mod1Active = mod1Amt > 0.001f;
    if (bus.mod1WasActive && !mod1Active)
    {
        bus.mod1Phase = 0.0;
        bus.mod1Env = 0.0f;
        bus.mod1WahFilter.reset();
    }
    bus.mod1WasActive = mod1Active;

    // 02. AMP / EQ 3-band tone stack + model voicing (0 CPU when flat & inactive)
    const float sr = static_cast<float>(currentSampleRate > 0.0 ? currentSampleRate : 44100.0);
    float bassDb = cfg.fxEnabled ? (std::clamp(cfg.ampBass, 0.0f, 1.0f) - 0.5f) * 20.0f : 0.0f;
    float midDb  = cfg.fxEnabled ? (std::clamp(cfg.ampMid, 0.0f, 1.0f) - 0.5f) * 20.0f : 0.0f;
    float trebDb = cfg.fxEnabled ? (std::clamp(cfg.ampTreble, 0.0f, 1.0f) - 0.5f) * 20.0f : 0.0f;
    const float midFreq = 300.0f + std::clamp(cfg.ampMidFreq, 0.0f, 1.0f) * 3200.0f;
    float lowFreq = 180.0f;
    float highFreq = 4200.0f;

    if (cfg.fxEnabled)
    {
        switch (cfg.ampModel)
        {
            case 1: // jc: crisp bright clean
                trebDb += 3.0f;
                midDb -= 1.0f;
                break;
            case 2: // twin: warm scooped punch
                bassDb += 2.5f;
                midDb -= 2.5f;
                trebDb += 2.0f;
                break;
            case 4: // lp: warm dark tilt
                highFreq = 2600.0f;
                trebDb -= 6.5f;
                break;
            case 5: // hp: tight low cut
                lowFreq = 240.0f;
                bassDb -= 8.0f;
                break;
            default:
                break;
        }
    }

    const bool eqNeeded = cfg.fxEnabled && (std::abs(bassDb) > 0.1f || std::abs(midDb) > 0.1f || std::abs(trebDb) > 0.1f);
    bus.ampEqActive = eqNeeded;
    if (eqNeeded)
    {
        auto lc = juce::dsp::IIR::Coefficients<float>::makeLowShelf(sr, lowFreq, 0.707f, juce::Decibels::decibelsToGain(std::clamp(bassDb, -15.0f, 15.0f)));
        auto mc = juce::dsp::IIR::Coefficients<float>::makePeakFilter(sr, midFreq, 0.9f, juce::Decibels::decibelsToGain(std::clamp(midDb, -15.0f, 15.0f)));
        auto hc = juce::dsp::IIR::Coefficients<float>::makeHighShelf(sr, highFreq, 0.707f, juce::Decibels::decibelsToGain(std::clamp(trebDb, -15.0f, 15.0f)));
        bus.ampLowL.coefficients = lc;
        bus.ampLowR.coefficients = lc;
        bus.ampMidL.coefficients = mc;
        bus.ampMidR.coefficients = mc;
        bus.ampHighL.coefficients = hc;
        bus.ampHighR.coefficients = hc;
    }

    // 04. MOD 2 (chor / flang / vibe / ens use JUCE Chorus tuned per mode; phas & spin run custom zero-alloc DSP)
    const float chorusWet = cfg.fxEnabled ? std::clamp(cfg.chorusWet, 0.0f, 1.0f) : 0.0f;
    const float m2Rate = std::clamp(cfg.mod2Rate, 0.0f, 1.0f);
    const bool usesJuceChorus = (cfg.mod2Type == 0 || cfg.mod2Type == 1 || cfg.mod2Type == 3 || cfg.mod2Type == 4);
    const bool chorusActive = chorusWet > 0.001f && usesJuceChorus;

    if (cfg.mod2Type == 1) // flang
    {
        bus.chorus.setRate(0.15f + m2Rate * 2.2f);
        bus.chorus.setDepth(0.45f * chorusWet + 0.15f);
        bus.chorus.setCentreDelay(2.2f);
        bus.chorus.setFeedback(0.55f);
    }
    else if (cfg.mod2Type == 3) // vibe
    {
        bus.chorus.setRate(1.2f + m2Rate * 5.8f);
        bus.chorus.setDepth(0.65f * chorusWet + 0.1f);
        bus.chorus.setCentreDelay(4.5f);
        bus.chorus.setFeedback(0.0f);
    }
    else if (cfg.mod2Type == 4) // ens
    {
        bus.chorus.setRate(0.6f + m2Rate * 2.4f);
        bus.chorus.setDepth(0.52f);
        bus.chorus.setCentreDelay(11.0f);
        bus.chorus.setFeedback(0.22f);
    }
    else // chor (default)
    {
        bus.chorus.setRate(0.3f + m2Rate * 3.2f);
        bus.chorus.setDepth(0.28f);
        bus.chorus.setCentreDelay(7.0f);
        bus.chorus.setFeedback(0.08f);
    }
    bus.chorus.setMix(chorusActive ? chorusWet : 0.0f);
    if (bus.chorusWasActive && !chorusActive)
        bus.chorus.reset();
    bus.chorusWasActive = chorusActive;

    const bool mod2Active = chorusWet > 0.001f;
    if (bus.mod2WasActive && !mod2Active)
    {
        bus.mod2Phase = 0.0;
        bus.phaserL.fill(0.0f);
        bus.phaserR.fill(0.0f);
    }
    bus.mod2WasActive = mod2Active;

    // 06. REVERB presets per type + Bright damping switch
    const float revWet = cfg.fxEnabled ? std::clamp(cfg.reverbWet, 0.0f, 1.0f) : 0.0f;
    const bool revActive = revWet > 0.001f;
    juce::Reverb::Parameters revParams;
    switch (cfg.reverbType)
    {
        case 0: // room
            revParams.roomSize = 0.36f + revWet * 0.14f;
            revParams.damping = 0.58f;
            revParams.width = 0.78f;
            break;
        case 1: // booth
            revParams.roomSize = 0.22f + revWet * 0.10f;
            revParams.damping = 0.74f;
            revParams.width = 0.65f;
            break;
        case 2: // spring
            revParams.roomSize = 0.44f + revWet * 0.18f;
            revParams.damping = 0.42f;
            revParams.width = 0.55f;
            break;
        case 3: // stage
            revParams.roomSize = 0.58f + revWet * 0.16f;
            revParams.damping = 0.50f;
            revParams.width = 0.92f;
            break;
        case 5: // cath
            revParams.roomSize = 0.88f + revWet * 0.10f;
            revParams.damping = 0.30f;
            revParams.width = 1.0f;
            break;
        default: // 4 = hall
            revParams.roomSize = 0.70f + revWet * 0.18f;
            revParams.damping = 0.44f;
            revParams.width = 0.96f;
            break;
    }
    if (cfg.reverbBright)
        revParams.damping *= 0.50f;
    revParams.wetLevel = (revWet * revWet) * (cfg.reverbType == 5 ? 0.52f : 0.40f);
    revParams.dryLevel = 1.0f - revWet * 0.24f;
    bus.reverb.setParameters(revParams);
    if (bus.reverbWasActive && !revActive)
        bus.reverb.reset();
    bus.reverbWasActive = revActive;

    const float delayWet = cfg.fxEnabled ? std::clamp(cfg.delayWet, 0.0f, 1.0f) : 0.0f;
    const bool delayActive = delayWet > 0.001f;
    const float delaySamples = static_cast<float>(
        std::clamp(cfg.delayMs / 1000.0, 0.02, 1.9) * currentSampleRate);
    bus.delayL.setDelay(delaySamples);
    bus.delayR.setDelay(cfg.delayPingPong ? delaySamples * 1.25f : delaySamples);
    if (bus.delayWasActive && !delayActive)
    {
        bus.delayL.reset();
        bus.delayR.reset();
        bus.delayLpL = 0.0f;
        bus.delayLpR = 0.0f;
        bus.delayWowPhase = 0.0;
    }
    bus.delayWasActive = delayActive;

    const float magic1Amt = cfg.fxEnabled ? std::clamp(cfg.magic1Amount, 0.0f, 1.0f) : 0.0f;
    const bool magic1Active = magic1Amt > 0.001f;
    if (bus.magic1WasActive && !magic1Active)
    {
        bus.magic1Phase = 0.0;
        bus.magic1LpL = 0.0f;
        bus.magic1LpR = 0.0f;
    }
    bus.magic1WasActive = magic1Active;

    const float magic2Amt = cfg.fxEnabled ? std::clamp(cfg.magic2Amount, 0.0f, 1.0f) : 0.0f;
    const bool magic2Active = magic2Amt > 0.001f;
    if (bus.magic2WasActive && !magic2Active)
    {
        bus.magic2Buf.clear();
        bus.magic2WritePos = 0;
        bus.magic2StepPhase = 0.0;
        bus.magic2GrainPhase = 0.0;
        bus.magic2StepIndex = 0;
    }
    bus.magic2WasActive = magic2Active;
}

void SampleEngine::setMasterVolume(float volume)
{
    masterVolume.store(std::clamp(volume, 0.0f, 1.0f), std::memory_order_relaxed);
}

void SampleEngine::setMasterMuted(bool muted)
{
    masterMuted.store(muted, std::memory_order_relaxed);
}

void SampleEngine::updateMasterEqCoeffs()
{
    const float sr = static_cast<float>(currentSampleRate > 0.0 ? currentSampleRate : 44100.0);
    const float lowGain = juce::Decibels::decibelsToGain(std::clamp(masterEqLowDb.load(std::memory_order_relaxed), -12.0f, 12.0f));
    const float midGain = juce::Decibels::decibelsToGain(std::clamp(masterEqMidDb.load(std::memory_order_relaxed), -12.0f, 12.0f));
    const float highGain = juce::Decibels::decibelsToGain(std::clamp(masterEqHighDb.load(std::memory_order_relaxed), -12.0f, 12.0f));

    auto lowCoeffs = juce::dsp::IIR::Coefficients<float>::makeLowShelf(sr, 160.0f, 0.707f, lowGain);
    auto midCoeffs = juce::dsp::IIR::Coefficients<float>::makePeakFilter(sr, 1000.0f, 0.85f, midGain);
    auto highCoeffs = juce::dsp::IIR::Coefficients<float>::makeHighShelf(sr, 5500.0f, 0.707f, highGain);

    masterLowL.coefficients = lowCoeffs;
    masterLowR.coefficients = lowCoeffs;
    masterMidL.coefficients = midCoeffs;
    masterMidR.coefficients = midCoeffs;
    masterHighL.coefficients = highCoeffs;
    masterHighR.coefficients = highCoeffs;
    masterEqDirty.store(false, std::memory_order_relaxed);
}

void SampleEngine::setMasterEq(float lowDb, float midDb, float highDb)
{
    masterEqLowDb.store(std::clamp(lowDb, -12.0f, 12.0f), std::memory_order_relaxed);
    masterEqMidDb.store(std::clamp(midDb, -12.0f, 12.0f), std::memory_order_relaxed);
    masterEqHighDb.store(std::clamp(highDb, -12.0f, 12.0f), std::memory_order_relaxed);
    const juce::SpinLock::ScopedLockType lock(stateLock);
    updateMasterEqCoeffs();
}

void SampleEngine::setGlobalBpm(float bpm)
{
    globalBpm.store(std::clamp(bpm, 40.0f, 240.0f), std::memory_order_relaxed);
}

void SampleEngine::setDrumVolume(float volume)
{
    drumVolume.store(std::clamp(volume, 0.0f, 1.0f), std::memory_order_relaxed);
}

void SampleEngine::setMidiControllerForChannel(int channelIndex, int ccNumber, float value01)
{
    if (channelIndex < 0 || channelIndex >= kNumChannels)
        return;
    const float val = std::clamp(value01, 0.0f, 1.0f);
    const juce::SpinLock::ScopedLockType lock(stateLock);
    auto& bus = channelBuses[static_cast<size_t>(channelIndex)];

    if (ccNumber == 64)
    {
        const bool down = val >= 0.5f;
        const bool wasDown = bus.sustainDown;
        bus.sustainDown = down;
        if (wasDown && !down)
        {
            for (auto& v : voices)
            {
                if (v.active && !v.isDrum && v.channelIndex == channelIndex && v.sustainedByPedal)
                {
                    v.sustainedByPedal = false;
                    v.stage = EnvStage::Release;
                }
            }
        }
    }
    else if (ccNumber == 11)
    {
        bus.expressionGain = val;
    }
    else if (ccNumber == 1)
    {
        bus.modWheel = val;
    }
}

void SampleEngine::setPitchBendForChannel(int channelIndex, float norm01)
{
    if (channelIndex < 0 || channelIndex >= kNumChannels)
        return;
    const float centered = (std::clamp(norm01, 0.0f, 1.0f) - 0.5f) * 2.0f; // -1..+1
    const float ratio = static_cast<float>(std::pow(2.0, static_cast<double>(centered * 2.0f) / 12.0));
    const juce::SpinLock::ScopedLockType lock(stateLock);
    channelBuses[static_cast<size_t>(channelIndex)].pitchBendRatio = ratio;
}

void SampleEngine::handleIncomingMidiController(int midiChannel, int ccNumber, int ccValue)
{
    // Caller (process) already holds stateLock
    const float val = std::clamp(static_cast<float>(ccValue) / 127.0f, 0.0f, 1.0f);
    for (int i = 0; i < kNumChannels; ++i)
    {
        const auto& c = configs[static_cast<size_t>(i)];
        if (!c.power)
            continue;
        if (c.midiChannel != 0 && c.midiChannel != midiChannel)
            continue;

        auto& bus = channelBuses[static_cast<size_t>(i)];
        if (ccNumber == 64)
        {
            const bool down = ccValue >= 64;
            const bool wasDown = bus.sustainDown;
            bus.sustainDown = down;
            if (wasDown && !down)
            {
                for (auto& v : voices)
                {
                    if (v.active && !v.isDrum && v.channelIndex == i && v.sustainedByPedal)
                    {
                        v.sustainedByPedal = false;
                        v.stage = EnvStage::Release;
                    }
                }
            }
        }
        else if (ccNumber == 11)
        {
            bus.expressionGain = val;
        }
        else if (ccNumber == 1)
        {
            bus.modWheel = val;
        }
    }
}

void SampleEngine::handleIncomingPitchBend(int midiChannel, int pitchWheelValue)
{
    // Caller (process) already holds stateLock
    const float centered = (std::clamp(static_cast<float>(pitchWheelValue), 0.0f, 16383.0f) - 8192.0f) / 8192.0f;
    const float ratio = static_cast<float>(std::pow(2.0, static_cast<double>(centered * 2.0f) / 12.0));
    for (int i = 0; i < kNumChannels; ++i)
    {
        const auto& c = configs[static_cast<size_t>(i)];
        if (!c.power)
            continue;
        if (c.midiChannel != 0 && c.midiChannel != midiChannel)
            continue;
        channelBuses[static_cast<size_t>(i)].pitchBendRatio = ratio;
    }
}

void SampleEngine::beginPresetTransition()
{
    presetGeneration.fetch_add(1, std::memory_order_relaxed);
}

SampleEngine::Voice* SampleEngine::allocateVoiceSlot()
{
    Voice* oldestReleasing = nullptr;
    Voice* oldestActive = &voices[0];

    for (auto& v : voices)
    {
        if (!v.active)
            return &v;

        if (v.stage == EnvStage::Release)
        {
            if (oldestReleasing == nullptr || v.ageCounter < oldestReleasing->ageCounter)
                oldestReleasing = &v;
        }
        if (v.ageCounter < oldestActive->ageCounter)
            oldestActive = &v;
    }

    return oldestReleasing != nullptr ? oldestReleasing : oldestActive;
}

void SampleEngine::spawnInstrumentVoices(int channelIndex,
                                         int midiNoteForOff,
                                         int pitchMidiNote,
                                         float velocity01,
                                         const std::shared_ptr<const LoadedInstrument>& instrument,
                                         bool retriggerExisting)
{
    if (!instrument || instrument->zones.empty())
        return;

    const int midiVel = std::clamp(static_cast<int>(std::round(velocity01 * 127.0f)), 1, 127);
    const int clampedNote = std::clamp(pitchMidiNote, 0, 127);
    const int gen = presetGeneration.load(std::memory_order_relaxed);

    // Retrigger same note cleanly inside current generation (only for the primary trigger, not extra octave layers)
    if (retriggerExisting)
    {
        for (auto& existing : voices)
        {
            if (existing.active && !existing.isDrum
                && existing.generation == gen
                && existing.channelIndex == channelIndex
                && existing.midiNote == midiNoteForOff)
            {
                existing.stage = EnvStage::Release;
                existing.releaseCoeff = std::min(
                    0.999995f,
                    static_cast<float>(std::exp(-6.907755278982137 / std::max(1.0, currentSampleRate * 0.035))));
            }
        }
    }

    // Stack-allocated fixed buffer — ZERO heap allocations on audio thread!
    std::array<const InstrumentZone*, 32> matches {};
    size_t matchCount = 0;

    for (const auto& z : instrument->zones)
    {
        if (!z.asset || z.asset->buffer.getNumSamples() < 4)
            continue;
        if (clampedNote < z.keyLo || clampedNote > z.keyHi)
            continue;
        if (midiVel < z.velLo || midiVel > z.velHi)
            continue;
        matches[matchCount++] = &z;
        if (matchCount >= matches.size())
            break;
    }

    if (matchCount == 0)
        return;

    const float layerNorm = matchCount > 2
                          ? static_cast<float>(1.0 / std::sqrt(static_cast<double>(matchCount) * 0.65))
                          : 1.0f;
    const float velGain = std::clamp(velocity01, 0.05f, 1.0f);

    for (size_t mi = 0; mi < matchCount; ++mi)
    {
        const auto* z = matches[mi];
        Voice* slot = allocateVoiceSlot();
        const double semitoneDelta =
            static_cast<double>(clampedNote - z->rootKey) * (static_cast<double>(z->scaleTuning) / 100.0)
            + static_cast<double>(z->coarseTune)
            + static_cast<double>(z->fineTune) / 100.0;
        const double pitchRatio = std::clamp(std::pow(2.0, semitoneDelta / 12.0), 0.0625, 16.0);
        const double srRatio = z->asset->sampleRate / currentSampleRate;

        const float panAngle = (std::clamp(z->pan, -1.0f, 1.0f) + 1.0f) * 0.25f * juce::MathConstants<float>::pi;
        const float pL = std::cos(panAngle) * 1.41421356f;
        const float pR = std::sin(panAngle) * 1.41421356f;

        slot->active = true;
        slot->isDrum = false;
        slot->sustainedByPedal = false;
        slot->channelIndex = channelIndex;
        slot->generation = gen;
        slot->midiNote = midiNoteForOff;
        slot->position = 0.0;
        slot->increment = pitchRatio * srRatio;

        slot->loopEnabled = z->loopEnabled && (z->loopEnd > z->loopStart + 8);
        slot->loopStart = z->loopStart;
        slot->loopEnd = z->loopEnd;

        slot->velocityGain = velGain;
        slot->zoneGain = z->gain * layerNorm;
        slot->panL = pL;
        slot->panR = pR;

        slot->delaySamplesRemaining = static_cast<int>(z->delaySec * currentSampleRate);
        slot->holdSamplesRemaining = static_cast<int>(z->holdSec * currentSampleRate);
        slot->attackStep = static_cast<float>(1.0 / std::max(1.0, static_cast<double>(z->attackSec) * currentSampleRate));
        slot->sustainLevel = std::clamp(z->sustainLevel, 0.0001f, 1.0f);
        slot->decayCoeff = std::min(
            0.999995f,
            static_cast<float>(std::exp(-6.907755278982137 / std::max(1.0, static_cast<double>(z->decaySec) * currentSampleRate))));
        slot->releaseCoeff = std::min(
            0.999995f,
            static_cast<float>(std::exp(-6.907755278982137 / std::max(1.0, static_cast<double>(z->releaseSec) * currentSampleRate))));

        slot->stage = slot->delaySamplesRemaining > 0 ? EnvStage::Delay : EnvStage::Attack;
        slot->envGain = 0.0f;
        slot->ageCounter = ++voiceAgeSeq;

        if (slot->asset != nullptr)
            retireAssetRT(slot->asset);
        slot->asset = z->asset;
    }
}

void SampleEngine::noteOnChannel(int channelIndex, int midiNote, float velocity01)
{
    if (channelIndex < 0 || channelIndex >= kNumChannels)
        return;

    const juce::SpinLock::ScopedLockType lock(stateLock);
    const auto& cfg = configs[static_cast<size_t>(channelIndex)];
    if (!cfg.power || cfg.mute)
        return;

    const auto& inst = channelInstruments[static_cast<size_t>(channelIndex)];
    if (!inst)
        return;

    const int playedMidi = std::clamp(midiNote + cfg.octave * 12 + cfg.transpose, 0, 127);
    spawnInstrumentVoices(channelIndex, midiNote, playedMidi, velocity01, inst, true);
    if (cfg.plusOctave && cfg.plusOctaveShift != 0)
    {
        const int layerMidi = playedMidi + cfg.plusOctaveShift * 12;
        if (layerMidi >= 0 && layerMidi <= 127)
            spawnInstrumentVoices(channelIndex, midiNote, layerMidi, velocity01, inst, false);
    }
}

void SampleEngine::noteOffChannel(int channelIndex, int midiNote)
{
    if (channelIndex < 0 || channelIndex >= kNumChannels)
        return;

    const juce::SpinLock::ScopedLockType lock(stateLock);
    const bool sustainHeld = channelBuses[static_cast<size_t>(channelIndex)].sustainDown;
    for (auto& v : voices)
    {
        if (v.active && !v.isDrum && v.channelIndex == channelIndex && v.midiNote == midiNote)
        {
            if (sustainHeld)
                v.sustainedByPedal = true;
            else
                v.stage = EnvStage::Release;
        }
    }
}

void SampleEngine::handleIncomingMidiNoteOn(int midiChannel, int midiNote, float velocity01)
{
    // Caller (process) already holds stateLock via ScopedTryLock
    bool anySolo = false;
    for (const auto& c : configs)
    {
        if (c.power && c.solo)
        {
            anySolo = true;
            break;
        }
    }

    for (int i = 0; i < kNumChannels; ++i)
    {
        const auto& c = configs[static_cast<size_t>(i)];
        if (!c.power || c.mute || (anySolo && !c.solo))
            continue;
        if (c.midiChannel != 0 && c.midiChannel != midiChannel)
            continue;
        if (midiNote < c.splitLo || midiNote > c.splitHi)
            continue;

        const auto& inst = channelInstruments[static_cast<size_t>(i)];
        if (!inst)
            continue;

        const int playedMidi = std::clamp(midiNote + c.octave * 12 + c.transpose, 0, 127);
        spawnInstrumentVoices(i, midiNote, playedMidi, velocity01, inst, true);
        if (c.plusOctave && c.plusOctaveShift != 0)
        {
            const int layerMidi = playedMidi + c.plusOctaveShift * 12;
            if (layerMidi >= 0 && layerMidi <= 127)
                spawnInstrumentVoices(i, midiNote, layerMidi, velocity01, inst, false);
        }
    }
}

void SampleEngine::handleIncomingMidiNoteOff(int midiChannel, int midiNote)
{
    // Caller (process) already holds stateLock via ScopedTryLock
    for (auto& v : voices)
    {
        if (!v.active || v.isDrum || v.midiNote != midiNote)
            continue;
        const auto& c = configs[static_cast<size_t>(v.channelIndex)];
        if (c.midiChannel == 0 || c.midiChannel == midiChannel)
        {
            if (channelBuses[static_cast<size_t>(v.channelIndex)].sustainDown)
                v.sustainedByPedal = true;
            else
                v.stage = EnvStage::Release;
        }
    }
}

void SampleEngine::triggerDrumPad(int padIndex, float velocity01)
{
    if (padIndex < 0 || padIndex >= kNumDrumPads)
        return;

    const juce::SpinLock::ScopedTryLockType lock(stateLock);
    if (!lock.isLocked())
        return;

    const auto& asset = drumAssets[static_cast<size_t>(padIndex)];
    if (!asset || asset->buffer.getNumSamples() <= 0)
        return;

    Voice* slot = allocateVoiceSlot();
    slot->active = true;
    slot->isDrum = true;
    slot->channelIndex = padIndex;
    slot->generation = presetGeneration.load(std::memory_order_relaxed);
    slot->midiNote = padIndex;
    slot->position = 0.0;
    slot->increment = asset->sampleRate / currentSampleRate;
    slot->loopEnabled = false;
    slot->velocityGain = std::clamp(velocity01, 0.05f, 1.0f);
    slot->zoneGain = 1.0f;
    slot->panL = 1.0f;
    slot->panR = 1.0f;
    slot->stage = EnvStage::Sustain;
    slot->envGain = 1.0f;
    slot->ageCounter = ++voiceAgeSeq;

    if (slot->asset != nullptr)
        retireAssetRT(slot->asset);
    slot->asset = asset;
}

void SampleEngine::panic()
{
    const juce::SpinLock::ScopedLockType lock(stateLock);

    for (auto& v : voices)
    {
        v.active = false;
        v.sustainedByPedal = false;
        if (v.asset != nullptr)
            retireAssetRT(v.asset);
    }
    for (auto& bus : channelBuses)
    {
        bus.sustainDown = false;
        bus.expressionGain = 1.0f;
        bus.modWheel = 0.0f;
        bus.pitchBendRatio = 1.0f;
    }
}

void SampleEngine::process(juce::AudioBuffer<float>& output, const juce::MidiBuffer& midiMessages)
{
    const int numSamples = output.getNumSamples();
    const int numOutChannels = output.getNumChannels();
    output.clear();

    if (numSamples <= 0 || numOutChannels <= 0)
        return;

    const juce::SpinLock::ScopedTryLockType lock(stateLock);
    if (!lock.isLocked())
        return;

    for (const auto metadata : midiMessages)
    {
        const auto msg = metadata.getMessage();
        if (msg.isNoteOn())
            handleIncomingMidiNoteOn(msg.getChannel(), msg.getNoteNumber(), msg.getFloatVelocity());
        else if (msg.isNoteOff())
            handleIncomingMidiNoteOff(msg.getChannel(), msg.getNoteNumber());
        else if (msg.isController())
            handleIncomingMidiController(msg.getChannel(), msg.getControllerNumber(), msg.getControllerValue());
        else if (msg.isPitchWheel())
            handleIncomingPitchBend(msg.getChannel(), msg.getPitchWheelValue());
        else if (msg.isAllNotesOff() || msg.isAllSoundOff())
        {
            for (auto& v : voices)
            {
                v.active = false;
                v.sustainedByPedal = false;
                if (v.asset != nullptr)
                    retireAssetRT(v.asset);
            }
            for (auto& bus : channelBuses)
                bus.sustainDown = false;
        }
    }

    for (auto& bus : channelBuses)
        bus.scratch.clear();
    drumScratch.clear();
    padScratch.clear();
    fxBusScratch.clear();

    for (auto& v : voices)
    {
        if (!v.active || !v.asset)
            continue;

        const auto& buf = v.asset->buffer;
        const int srcLen = buf.getNumSamples();
        const int srcCh = buf.getNumChannels();
        if (srcLen <= 1)
        {
            v.active = false;
            retireAssetRT(v.asset);
            continue;
        }

        const float* srcL = buf.getReadPointer(0);
        const float* srcR = srcCh > 1 ? buf.getReadPointer(1) : srcL;

        auto& targetBuf = v.isDrum ? drumScratch : channelBuses[static_cast<size_t>(v.channelIndex)].scratch;
        const int targetLen = std::min(numSamples, targetBuf.getNumSamples());
        float* dstL = targetBuf.getWritePointer(0);
        float* dstR = targetBuf.getWritePointer(1);

        const float baseGain = v.velocityGain * v.zoneGain;
        const float chBend = v.isDrum ? 1.0f : channelBuses[static_cast<size_t>(v.channelIndex)].pitchBendRatio;
        const float chMod = v.isDrum ? 0.0f : channelBuses[static_cast<size_t>(v.channelIndex)].modWheel;
        const float vibOffset = (chMod > 0.005f)
            ? static_cast<float>(std::sin(modVibratoPhase * juce::MathConstants<double>::twoPi)) * chMod * 0.02f
            : 0.0f;
        const double stepInc = v.increment * static_cast<double>(chBend) * static_cast<double>(1.0f + vibOffset);

        for (int s = 0; s < targetLen; ++s)
        {
            if (!v.isDrum && v.stage == EnvStage::Delay)
            {
                if (--v.delaySamplesRemaining <= 0)
                    v.stage = EnvStage::Attack;
                continue;
            }

            const int idx0 = static_cast<int>(v.position);
            if (idx0 >= srcLen - 1)
            {
                v.active = false;
                retireAssetRT(v.asset);
                break;
            }

            const float frac = static_cast<float>(v.position - static_cast<double>(idx0));
            const float sampleL = srcL[idx0] + (srcL[idx0 + 1] - srcL[idx0]) * frac;
            const float sampleR = srcR[idx0] + (srcR[idx0 + 1] - srcR[idx0]) * frac;

            const float g = baseGain * v.envGain;
            dstL[s] += sampleL * g * v.panL;
            dstR[s] += sampleR * g * v.panR;

            v.position += stepInc;
            if (v.loopEnabled && v.stage != EnvStage::Release && v.position >= static_cast<double>(v.loopEnd))
            {
                const double loopLen = static_cast<double>(std::max(1, v.loopEnd - v.loopStart));
                while (v.position >= static_cast<double>(v.loopEnd))
                    v.position -= loopLen;
            }

            if (!v.isDrum)
            {
                switch (v.stage)
                {
                    case EnvStage::Delay:
                        break;
                    case EnvStage::Attack:
                        v.envGain += v.attackStep;
                        if (v.envGain >= 1.0f)
                        {
                            v.envGain = 1.0f;
                            v.stage = v.holdSamplesRemaining > 0 ? EnvStage::Hold : EnvStage::Decay;
                        }
                        break;
                    case EnvStage::Hold:
                        if (--v.holdSamplesRemaining <= 0)
                            v.stage = EnvStage::Decay;
                        break;
                    case EnvStage::Decay:
                        v.envGain = v.sustainLevel + (v.envGain - v.sustainLevel) * v.decayCoeff;
                        if (v.envGain - v.sustainLevel <= 0.0005f)
                        {
                            v.envGain = v.sustainLevel;
                            v.stage = EnvStage::Sustain;
                        }
                        break;
                    case EnvStage::Sustain:
                        break;
                    case EnvStage::Release:
                        v.envGain *= v.releaseCoeff;
                        if (v.envGain <= 0.0005f)
                        {
                            v.envGain = 0.0f;
                            v.active = false;
                            retireAssetRT(v.asset);
                            s = targetLen;
                        }
                        break;
                }
            }
        }
    }

    float* outL = output.getWritePointer(0);
    float* outR = numOutChannels > 1 ? output.getWritePointer(1) : nullptr;

    bool anyChannelSolo = false;
    for (const auto& c : configs)
    {
        if (c.power && c.solo)
        {
            anyChannelSolo = true;
            break;
        }
    }

    for (int ch = 0; ch < kNumChannels; ++ch)
    {
        auto& bus = channelBuses[static_cast<size_t>(ch)];
        const auto& cfg = configs[static_cast<size_t>(ch)];
        const int n = std::min(numSamples, bus.scratch.getNumSamples());

        float* chL = bus.scratch.getWritePointer(0);
        float* chR = bus.scratch.getWritePointer(1);

        const float delayWet = cfg.fxEnabled ? std::clamp(cfg.delayWet, 0.0f, 1.0f) * 0.45f : 0.0f;
        const float fb = std::clamp(cfg.delayFeedback, 0.0f, 0.85f);
        const float driveK = 1.0f + (cfg.fxEnabled ? std::clamp(cfg.drive, 0.0f, 1.0f) : 0.0f) * 12.0f;
        const float driveNorm = std::tanh(driveK);

        float pkL = 0.0f;
        float pkR = 0.0f;

        const bool chAudible = cfg.power && !cfg.mute && (!anyChannelSolo || cfg.solo);
        const float chGain = (chAudible ? faderPosToGain(cfg.volume) : 0.0f) * std::clamp(bus.expressionGain, 0.0f, 1.0f);
        const float panAngle = (std::clamp(cfg.pan, -1.0f, 1.0f) + 1.0f) * 0.25f * juce::MathConstants<float>::pi;
        const float gainL = chGain * std::cos(panAngle) * 1.414f;
        const float gainR = chGain * std::sin(panAngle) * 1.414f;

        const float mod1Amt = cfg.fxEnabled ? std::clamp(cfg.mod1Amount, 0.0f, 1.0f) : 0.0f;
        const float mod1RateNorm = std::clamp(cfg.mod1Rate, 0.0f, 1.0f);
        const float mod2Amt = cfg.fxEnabled ? std::clamp(cfg.chorusWet, 0.0f, 1.0f) : 0.0f;
        const float mod2RateNorm = std::clamp(cfg.mod2Rate, 0.0f, 1.0f);
        const bool isRotaryAmp = cfg.fxEnabled && cfg.ampModel == 3;
        const float twoPi = juce::MathConstants<float>::twoPi;

        const double mod1Hz = (cfg.mod1Type == 0)
            ? (20.0 + static_cast<double>(mod1RateNorm) * 380.0)
            : (0.4 + static_cast<double>(mod1RateNorm) * 8.6);
        const double mod1Inc = mod1Hz / currentSampleRate;
        const double rotaryInc = 3.2 / currentSampleRate;

        for (int s = 0; s < n; ++s)
        {
            float l = bus.filter.processSample(0, chL[s]);
            float r = bus.filter.processSample(1, chR[s]);

            // 01. MOD 1 (rm / trem / apan / awah / wah / pump)
            if (mod1Amt > 0.001f)
            {
                const float ph = static_cast<float>(bus.mod1Phase);
                const float lfoSin = std::sin(ph * twoPi);
                const float lfoUni = 0.5f + 0.5f * lfoSin;

                switch (cfg.mod1Type)
                {
                    case 0: // rm
                    {
                        const float carrier = lfoSin;
                        l = l * (1.0f - mod1Amt) + (l * carrier) * mod1Amt;
                        r = r * (1.0f - mod1Amt) + (r * carrier) * mod1Amt;
                        break;
                    }
                    case 2: // apan
                    {
                        const float gL = 1.0f - mod1Amt * (0.5f - 0.5f * lfoSin);
                        const float gR = 1.0f - mod1Amt * (0.5f + 0.5f * lfoSin);
                        l *= gL;
                        r *= gR;
                        break;
                    }
                    case 3: // awah (envelope follower)
                    {
                        const float peak = std::max(std::abs(l), std::abs(r));
                        bus.mod1Env = peak > bus.mod1Env ? peak : bus.mod1Env * 0.996f + peak * 0.004f;
                        const float fc = 280.0f + std::clamp(bus.mod1Env * 4.5f * (0.6f + mod1RateNorm), 0.0f, 1.0f) * 3200.0f;
                        bus.mod1WahFilter.setCutoffFrequency(fc);
                        const float wl = bus.mod1WahFilter.processSample(0, l);
                        const float wr = bus.mod1WahFilter.processSample(1, r);
                        l = l * (1.0f - mod1Amt) + wl * mod1Amt * 1.6f;
                        r = r * (1.0f - mod1Amt) + wr * mod1Amt * 1.6f;
                        break;
                    }
                    case 4: // wah (LFO swept)
                    {
                        const float fc = 320.0f + lfoUni * 2800.0f;
                        bus.mod1WahFilter.setCutoffFrequency(fc);
                        const float wl = bus.mod1WahFilter.processSample(0, l);
                        const float wr = bus.mod1WahFilter.processSample(1, r);
                        l = l * (1.0f - mod1Amt) + wl * mod1Amt * 1.55f;
                        r = r * (1.0f - mod1Amt) + wr * mod1Amt * 1.55f;
                        break;
                    }
                    case 5: // pump
                    {
                        const float duck = 1.0f - mod1Amt * 0.85f * std::pow(1.0f - ph, 2.0f);
                        l *= duck;
                        r *= duck;
                        break;
                    }
                    default: // 1 = trem
                    {
                        const float g = 1.0f - mod1Amt * 0.85f * (1.0f - lfoUni);
                        l *= g;
                        r *= g;
                        break;
                    }
                }

                bus.mod1Phase += mod1Inc;
                if (bus.mod1Phase >= 1.0)
                    bus.mod1Phase -= 1.0;
            }

            // 02. AMP / EQ drive, tone stack & optional rotary voicing
            if (driveK > 1.05f)
            {
                l = std::tanh(driveK * l) / driveNorm;
                r = std::tanh(driveK * r) / driveNorm;
            }

            if (bus.ampEqActive)
            {
                l = bus.ampHighL.processSample(bus.ampMidL.processSample(bus.ampLowL.processSample(l)));
                r = bus.ampHighR.processSample(bus.ampMidR.processSample(bus.ampLowR.processSample(r)));
            }

            if (isRotaryAmp)
            {
                const float rot = std::sin(static_cast<float>(bus.rotaryPhase) * twoPi);
                l *= 0.82f + 0.18f * rot;
                r *= 0.82f - 0.18f * rot;
                bus.rotaryPhase += rotaryInc;
                if (bus.rotaryPhase >= 1.0)
                    bus.rotaryPhase -= 1.0;
            }

            if (cfg.fxEnabled && cfg.compAmount > 0.01f)
            {
                l = bus.compressor.processSample(0, l);
                r = bus.compressor.processSample(1, r);
            }

            chL[s] = l;
            chR[s] = r;
        }

        // 04. MOD 2: chor/flang/vibe/ens (JUCE Chorus) or phas/spin (zero-allocation custom DSP)
        if (mod2Amt > 0.001f)
        {
            if (cfg.mod2Type == 2) // 4-stage stereo Phaser
            {
                const double phInc = (0.25 + static_cast<double>(mod2RateNorm) * 4.2) / currentSampleRate;
                for (int s = 0; s < n; ++s)
                {
                    const float lfo = 0.5f + 0.5f * std::sin(static_cast<float>(bus.mod2Phase) * twoPi);
                    const float c = -0.35f - lfo * 0.52f;
                    float pl = chL[s];
                    float pr = chR[s];
                    for (int st = 0; st < 4; ++st)
                    {
                        const float yl = c * pl + bus.phaserL[static_cast<size_t>(st)];
                        bus.phaserL[static_cast<size_t>(st)] = pl - c * yl;
                        pl = yl;

                        const float yr = c * pr + bus.phaserR[static_cast<size_t>(st)];
                        bus.phaserR[static_cast<size_t>(st)] = pr - c * yr;
                        pr = yr;
                    }
                    chL[s] = chL[s] * (1.0f - mod2Amt * 0.5f) + pl * (mod2Amt * 0.55f);
                    chR[s] = chR[s] * (1.0f - mod2Amt * 0.5f) + pr * (mod2Amt * 0.55f);
                    bus.mod2Phase += phInc;
                    if (bus.mod2Phase >= 1.0)
                        bus.mod2Phase -= 1.0;
                }
            }
            else if (cfg.mod2Type == 5) // Spin (rotary speaker modulation)
            {
                const double spInc = (0.8 + static_cast<double>(mod2RateNorm) * 6.8) / currentSampleRate;
                for (int s = 0; s < n; ++s)
                {
                    const float rot = std::sin(static_cast<float>(bus.mod2Phase) * twoPi);
                    const float gL = 1.0f - mod2Amt * (0.45f - 0.45f * rot);
                    const float gR = 1.0f - mod2Amt * (0.45f + 0.45f * rot);
                    chL[s] *= gL;
                    chR[s] *= gR;
                    bus.mod2Phase += spInc;
                    if (bus.mod2Phase >= 1.0)
                        bus.mod2Phase -= 1.0;
                }
            }
            else
            {
                juce::dsp::AudioBlock<float> chBlock(bus.scratch.getArrayOfWritePointers(), 2, static_cast<size_t>(n));
                juce::dsp::ProcessContextReplacing<float> chCtx(chBlock);
                bus.chorus.process(chCtx);
            }
        }

        // Magic FX 1: Rhythmic Pulse Acceleration (swell -> gated pulse + subtle stereo pan & warmth)
        const float magic1Amt = cfg.fxEnabled ? std::clamp(cfg.magic1Amount, 0.0f, 1.0f) : 0.0f;
        if (magic1Amt > 0.001f)
        {
            const double bpmVal = static_cast<double>(std::clamp(globalBpm.load(std::memory_order_relaxed), 40.0f, 240.0f));
            const double baseHz = bpmVal / 60.0;
            double pulseHz = 1.5 + static_cast<double>(magic1Amt) * 12.5;
            if (cfg.magic1Sync)
            {
                if (magic1Amt < 0.25f)      pulseHz = baseHz * 1.0; // 1/4
                else if (magic1Amt < 0.50f) pulseHz = baseHz * 2.0; // 1/8
                else if (magic1Amt < 0.75f) pulseHz = baseHz * 3.0; // 1/8T
                else                        pulseHz = baseHz * 4.0; // 1/16
            }
            const double phaseInc = pulseHz / currentSampleRate;
            const float depth = 0.25f + magic1Amt * 0.72f;
            const float shapeExp = 1.0f + magic1Amt * 2.2f;

            for (int s = 0; s < n; ++s)
            {
                const float phL = static_cast<float>(bus.magic1Phase);
                const float phR = static_cast<float>(bus.magic1Phase + 0.08 * static_cast<double>(magic1Amt));
                const float lfoL = 0.5f + 0.5f * std::cos(phL * twoPi);
                const float lfoR = 0.5f + 0.5f * std::cos(phR * twoPi);
                const float gateL = (1.0f - depth) + depth * std::pow(lfoL, shapeExp);
                const float gateR = (1.0f - depth) + depth * std::pow(lfoR, shapeExp);

                // Warm lowpass blend in pulse troughs to feel like a real rhythmic filter-pulse
                const float alpha = 0.14f + 0.78f * gateL;
                bus.magic1LpL += (chL[s] - bus.magic1LpL) * alpha;
                bus.magic1LpR += (chR[s] - bus.magic1LpR) * (0.14f + 0.78f * gateR);

                chL[s] = bus.magic1LpL * gateL * (1.0f + magic1Amt * 0.15f);
                chR[s] = bus.magic1LpR * gateR * (1.0f + magic1Amt * 0.15f);

                bus.magic1Phase += phaseInc;
                if (bus.magic1Phase >= 1.0)
                    bus.magic1Phase -= 1.0;
            }
        }

        // Magic FX 2: Real-time Speed / Arpeggio Shimmer (dual Hanning-windowed pitch grains)
        const float magic2Amt = cfg.fxEnabled ? std::clamp(cfg.magic2Amount, 0.0f, 1.0f) : 0.0f;
        if (magic2Amt > 0.001f && bus.magic2Buf.getNumSamples() > 1024)
        {
            const int bufLen = bus.magic2Buf.getNumSamples();
            float* gL = bus.magic2Buf.getWritePointer(0);
            float* gR = bus.magic2Buf.getWritePointer(1);

            const double stepHz = 2.0 + static_cast<double>(magic2Amt) * 10.0;
            const double stepInc = stepHz / currentSampleRate;
            const float grainWindowSec = 0.095f - magic2Amt * 0.03f;
            const double grainSamples = std::max(512.0, currentSampleRate * static_cast<double>(grainWindowSec));
            const double grainInc = 1.0 / grainSamples;

            // Musical shimmer arpeggio ratios: Unison -> Fifth -> Octave -> Octave
            static constexpr float kArpRatios[4] = { 1.0f, 1.498307f, 2.0f, 2.0f };
            static constexpr float kArpPanL[4] = { 0.85f, 1.0f, 0.65f, 1.0f };
            static constexpr float kArpPanR[4] = { 0.85f, 0.65f, 1.0f, 0.85f };

            const float dryMix = 1.0f - magic2Amt * 0.25f;
            const float wetMix = magic2Amt * 0.72f;
            const float pi = juce::MathConstants<float>::pi;

            auto readLinear = [&](const float* src, double readIdx) noexcept -> float
            {
                while (readIdx < 0.0)
                    readIdx += static_cast<double>(bufLen);
                while (readIdx >= static_cast<double>(bufLen))
                    readIdx -= static_cast<double>(bufLen);
                const int i0 = static_cast<int>(readIdx);
                const int i1 = (i0 + 1) % bufLen;
                const float frac = static_cast<float>(readIdx - static_cast<double>(i0));
                return src[i0] + (src[i1] - src[i0]) * frac;
            };

            for (int s = 0; s < n; ++s)
            {
                const float inL = chL[s];
                const float inR = chR[s];

                const int wp = bus.magic2WritePos;
                gL[wp] = inL;
                gR[wp] = inR;

                const int step = bus.magic2StepIndex & 3;
                const float pitchRatio = kArpRatios[step];
                const double speedDelta = static_cast<double>(pitchRatio - 1.0f);

                const double p0 = bus.magic2GrainPhase;
                const double p1 = (p0 + 0.5 >= 1.0) ? (p0 - 0.5) : (p0 + 0.5);

                const float w0 = 0.5f - 0.5f * std::cos(static_cast<float>(p0) * 2.0f * pi);
                const float w1 = 0.5f - 0.5f * std::cos(static_cast<float>(p1) * 2.0f * pi);

                const double maxOff = grainSamples;
                const double off0 = (speedDelta >= 0.0)
                                        ? (1.0 - p0) * speedDelta * maxOff + 24.0
                                        : p0 * (-speedDelta) * maxOff + 24.0;
                const double off1 = (speedDelta >= 0.0)
                                        ? (1.0 - p1) * speedDelta * maxOff + 24.0
                                        : p1 * (-speedDelta) * maxOff + 24.0;

                const float arpL = readLinear(gL, static_cast<double>(wp) - off0) * w0
                                 + readLinear(gL, static_cast<double>(wp) - off1) * w1;
                const float arpR = readLinear(gR, static_cast<double>(wp) - off0) * w0
                                 + readLinear(gR, static_cast<double>(wp) - off1) * w1;

                // Subtle rhythmic accent pulse synchronized with each arpeggio step
                const float stepAccent = 0.45f + 0.55f * (1.0f - static_cast<float>(bus.magic2StepPhase));

                chL[s] = inL * dryMix + arpL * wetMix * stepAccent * kArpPanL[step];
                chR[s] = inR * dryMix + arpR * wetMix * stepAccent * kArpPanR[step];

                bus.magic2WritePos = (wp + 1) % bufLen;
                bus.magic2GrainPhase += grainInc;
                if (bus.magic2GrainPhase >= 1.0)
                    bus.magic2GrainPhase -= 1.0;

                bus.magic2StepPhase += stepInc;
                if (bus.magic2StepPhase >= 1.0)
                {
                    bus.magic2StepPhase -= 1.0;
                    bus.magic2StepIndex = (bus.magic2StepIndex + 1) & 3;
                }
            }
        }

        if (delayWet > 0.001f)
        {
            const float filtAmt = std::clamp(cfg.delayFilter, 0.0f, 1.0f);
            const float lpAlpha = 0.95f - filtAmt * 0.80f; // 0 = bright open, 1 = warm dark tape
            const float analogAmt = std::clamp(cfg.delayAnalog, 0.0f, 1.0f);
            const float baseDelaySamples = static_cast<float>(
                std::clamp(cfg.delayMs / 1000.0, 0.02, 1.9) * currentSampleRate);
            const double wowInc = 0.85 / currentSampleRate;

            for (int s = 0; s < n; ++s)
            {
                const float l = chL[s];
                const float r = chR[s];

                if (analogAmt > 0.01f)
                {
                    const float mod = std::sin(static_cast<float>(bus.delayWowPhase) * twoPi) * analogAmt * 18.0f;
                    bus.delayL.setDelay(std::clamp(baseDelaySamples + mod, 64.0f, 189000.0f));
                    bus.delayR.setDelay(std::clamp((cfg.delayPingPong ? baseDelaySamples * 1.25f : baseDelaySamples) - mod, 64.0f, 189000.0f));
                    bus.delayWowPhase += wowInc;
                    if (bus.delayWowPhase >= 1.0)
                        bus.delayWowPhase -= 1.0;
                }

                float dl = bus.delayL.popSample(0);
                float dr = bus.delayR.popSample(1);

                // Darkening lowpass filter inside feedback/wet path
                bus.delayLpL += (dl - bus.delayLpL) * lpAlpha;
                bus.delayLpR += (dr - bus.delayLpR) * lpAlpha;
                dl = bus.delayLpL;
                dr = bus.delayLpR;

                float fbL = l + (cfg.delayPingPong ? dr : dl) * fb;
                float fbR = r + (cfg.delayPingPong ? dl : dr) * fb;
                if (analogAmt > 0.01f)
                {
                    const float sat = 1.0f + analogAmt * 1.6f;
                    const float satN = std::tanh(sat);
                    fbL = std::tanh(fbL * sat) / satN;
                    fbR = std::tanh(fbR * sat) / satN;
                }

                bus.delayL.pushSample(0, fbL);
                bus.delayR.pushSample(1, fbR);
                chL[s] = l + dl * delayWet;
                chR[s] = r + dr * delayWet;
            }
        }

        if (cfg.fxEnabled && cfg.reverbWet > 0.001f)
            bus.reverb.processStereo(chL, chR, n);

        const int nFx = std::min(n, fxBusScratch.getNumSamples());
        float* fxL = fxBusScratch.getWritePointer(0);
        float* fxR = fxBusScratch.getWritePointer(1);

        const float sendAmt = (cfg.vst3Enabled && pluginHost.hasActivePlugins())
                            ? std::clamp(cfg.vst3Send, 0.0f, 1.0f)
                            : 0.0f;

        for (int s = 0; s < n; ++s)
        {
            const float outSampleL = chL[s] * gainL;
            const float outSampleR = chR[s] * gainR;
            pkL = std::max(pkL, std::abs(outSampleL));
            pkR = std::max(pkR, std::abs(outSampleR));

            // Always preserve 100% of the channel's dry timbre at normal level
            outL[s] += outSampleL;
            if (outR != nullptr)
                outR[s] += outSampleR;

            // Parallel Aux Send to VST3/AU Effect Bus
            if (sendAmt > 0.001f && s < nFx)
            {
                fxL[s] += outSampleL * sendAmt;
                fxR[s] += outSampleR * sendAmt;
            }
        }

        bus.peakL.store(pkL, std::memory_order_relaxed);
        bus.peakR.store(pkR, std::memory_order_relaxed);
    }

    // Process VST3/AU Effect Bus exclusively for channels with Effect VST3 enabled
    // (always runs while active plugins are loaded so reverb/delay tails decay smoothly)
    {
        const int nFx = std::min(numSamples, fxBusScratch.getNumSamples());
        if (nFx > 0 && pluginHost.hasActivePlugins())
        {
            pluginHost.processBus(fxBusScratch, nFx);

            const float* fxL = fxBusScratch.getReadPointer(0);
            const float* fxR = fxBusScratch.getReadPointer(1);
            for (int s = 0; s < nFx; ++s)
            {
                outL[s] += fxL[s];
                if (outR != nullptr)
                    outR[s] += fxR[s];
            }
        }
    }

    // Continuous Pad playback
    float pPkL = 0.0f;
    float pPkR = 0.0f;
    const float targetPadEnv = (padEnabled && continuousPadAsset != nullptr) ? faderPosToGain(padVolume) : 0.0f;
    if (targetPadEnv > 0.0001f || padEnvGain > 0.0005f)
    {
        if (continuousPadAsset != nullptr && continuousPadAsset->buffer.getNumSamples() > 4)
        {
            const auto& pb = continuousPadAsset->buffer;
            const int pLen = pb.getNumSamples();
            const int pCh = pb.getNumChannels();
            const float* psL = pb.getReadPointer(0);
            const float* psR = pCh > 1 ? pb.getReadPointer(1) : psL;
            float* pdL = padScratch.getWritePointer(0);
            float* pdR = padScratch.getWritePointer(1);
            const int pN = std::min(numSamples, padScratch.getNumSamples());
            const float envSmooth = static_cast<float>(1.0 / std::max(1.0, currentSampleRate * 0.25));

            for (int s = 0; s < pN; ++s)
            {
                padEnvGain += (targetPadEnv - padEnvGain) * envSmooth;
                float sumL = 0.0f;
                float sumR = 0.0f;
                for (auto& pv : padVoices)
                {
                    if (!pv.active)
                        continue;
                    const int i0 = static_cast<int>(pv.position) % (pLen - 1);
                    const float frac = static_cast<float>(pv.position - std::floor(pv.position));
                    sumL += (psL[i0] + (psL[i0 + 1] - psL[i0]) * frac) * pv.gain;
                    sumR += (psR[i0] + (psR[i0 + 1] - psR[i0]) * frac) * pv.gain;
                    pv.position += pv.increment;
                    if (pv.position >= static_cast<double>(pLen - 1))
                        pv.position = std::fmod(pv.position, static_cast<double>(pLen - 1));
                }

                const float fl = padFilter.processSample(0, sumL * padEnvGain);
                const float fr = padFilter.processSample(1, sumR * padEnvGain);
                pdL[s] = fl;
                pdR[s] = fr;
                pPkL = std::max(pPkL, std::abs(fl));
                pPkR = std::max(pPkR, std::abs(fr));
                outL[s] += fl;
                if (outR != nullptr)
                    outR[s] += fr;
            }
        }
    }
    padPeakL.store(pPkL, std::memory_order_relaxed);
    padPeakR.store(pPkR, std::memory_order_relaxed);

    // Drum Pads
    const float dVol = faderPosToGain(drumVolume.load(std::memory_order_relaxed));
    const float* dL = drumScratch.getReadPointer(0);
    const float* dR = drumScratch.getReadPointer(1);
    const int dN = std::min(numSamples, drumScratch.getNumSamples());
    float dPkL = 0.0f;
    float dPkR = 0.0f;
    for (int s = 0; s < dN; ++s)
    {
        const float sl = dL[s] * dVol;
        const float sr = dR[s] * dVol;
        dPkL = std::max(dPkL, std::abs(sl));
        dPkR = std::max(dPkR, std::abs(sr));
        outL[s] += sl;
        if (outR != nullptr)
            outR[s] += sr;
    }
    drumPeakL.store(dPkL, std::memory_order_relaxed);
    drumPeakR.store(dPkR, std::memory_order_relaxed);

    // Advance gentle mod-wheel vibrato phase once per block (~5.4 Hz)
    modVibratoPhase += (5.4 * static_cast<double>(numSamples)) / std::max(1.0, currentSampleRate);
    if (modVibratoPhase >= 1.0)
        modVibratoPhase = std::fmod(modVibratoPhase, 1.0);

    // 3-Band Master EQ (bypassed cleanly when flat for zero coloration/CPU)
    const bool eqActive = std::abs(masterEqLowDb.load(std::memory_order_relaxed)) > 0.05f
                       || std::abs(masterEqMidDb.load(std::memory_order_relaxed)) > 0.05f
                       || std::abs(masterEqHighDb.load(std::memory_order_relaxed)) > 0.05f;
    if (eqActive)
    {
        for (int s = 0; s < numSamples; ++s)
        {
            float l = masterLowL.processSample(outL[s]);
            l = masterMidL.processSample(l);
            outL[s] = masterHighL.processSample(l);
            if (outR != nullptr)
            {
                float r = masterLowR.processSample(outR[s]);
                r = masterMidR.processSample(r);
                outR[s] = masterHighR.processSample(r);
            }
        }
    }

    const float mGain = masterMuted.load(std::memory_order_relaxed)
        ? 0.0f
        : faderPosToGain(masterVolume.load(std::memory_order_relaxed));
    if (mGain <= 0.0f)
    {
        output.clear();
    }
    else
    {
        output.applyGain(mGain);
        juce::dsp::AudioBlock<float> block(output);
        juce::dsp::ProcessContextReplacing<float> context(block);
        masterLimiter.process(context);

        for (int s = 0; s < numSamples; ++s)
        {
            outL[s] = safetySoftCeiling(outL[s]);
            if (outR != nullptr)
                outR[s] = safetySoftCeiling(outR[s]);
        }
    }

    float mPkL = 0.0f;
    float mPkR = 0.0f;
    for (int s = 0; s < numSamples; ++s)
    {
        mPkL = std::max(mPkL, std::abs(outL[s]));
        if (outR != nullptr)
            mPkR = std::max(mPkR, std::abs(outR[s]));
    }
    masterPeakL.store(mPkL, std::memory_order_relaxed);
    masterPeakR.store(outR != nullptr ? mPkR : mPkL, std::memory_order_relaxed);
}

std::pair<float, float> SampleEngine::getChannelLevels(int channelIndex) const
{
    if (channelIndex < 0 || channelIndex >= kNumChannels)
        return { 0.0f, 0.0f };
    const auto& bus = channelBuses[static_cast<size_t>(channelIndex)];
    return { bus.peakL.load(std::memory_order_relaxed), bus.peakR.load(std::memory_order_relaxed) };
}

std::pair<float, float> SampleEngine::getMasterLevels() const
{
    return { masterPeakL.load(std::memory_order_relaxed), masterPeakR.load(std::memory_order_relaxed) };
}

std::pair<float, float> SampleEngine::getDrumLevels() const
{
    return { drumPeakL.load(std::memory_order_relaxed), drumPeakR.load(std::memory_order_relaxed) };
}

std::pair<float, float> SampleEngine::getPadLevels() const
{
    return { padPeakL.load(std::memory_order_relaxed), padPeakR.load(std::memory_order_relaxed) };
}
} // namespace stageon
