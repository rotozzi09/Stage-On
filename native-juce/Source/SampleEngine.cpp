#include "SampleEngine.h"

#include <algorithm>
#include <cmath>

namespace stageon
{
namespace
{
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
    }
    else if (job.target == JobTarget::Drum && job.index >= 0 && job.index < kNumDrumPads)
    {
        const juce::SpinLock::ScopedLockType lock(stateLock);
        oldAsset = std::move(drumAssets[static_cast<size_t>(job.index)]);
        drumAssets[static_cast<size_t>(job.index)] = res.ok() ? res.instrument->zones[0].asset : nullptr;
    }
    else if (job.target == JobTarget::Pad)
    {
        const juce::SpinLock::ScopedLockType lock(stateLock);
        oldAsset = std::move(continuousPadAsset);
        continuousPadAsset = res.ok() ? res.instrument->zones[0].asset : nullptr;
        rebuildPadVoicesLocked();
    }

    // Explicitly destroy old instruments/assets here on the background worker thread
    oldInst.reset();
    oldAsset.reset();

    pushLoadEvent(buildSummary(res, targetStr, job.index, job.libraryId, fName));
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

    for (int i = 0; i < kNumChannels; ++i)
    {
        auto& bus = channelBuses[static_cast<size_t>(i)];
        bus.filter.prepare(stereoSpec);
        bus.filter.setType(juce::dsp::StateVariableTPTFilterType::lowpass);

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
        bus.chorusWasActive = false;
        bus.reverbWasActive = false;
        bus.delayWasActive = false;
        applyChannelDspParams(i);
    }

    padFilter.prepare(stereoSpec);
    padFilter.setType(juce::dsp::StateVariableTPTFilterType::lowpass);
    padFilter.setCutoffFrequency(std::clamp(padCutoffHz, 200.0f, 16000.0f));
    padFilter.setResonance(0.9f);
    padScratch.setSize(2, currentBlockSize, false, true, true);

    drumScratch.setSize(2, currentBlockSize, false, true, true);

    masterLimiter.prepare(stereoSpec);
    masterLimiter.setThreshold(-1.5f);
    masterLimiter.setRelease(80.0f);
}

void SampleEngine::release()
{
    panic();
    for (auto& bus : channelBuses)
    {
        bus.filter.reset();
        bus.compressor.reset();
        bus.chorus.reset();
        bus.reverb.reset();
        bus.delayL.reset();
        bus.delayR.reset();
        bus.chorusWasActive = false;
        bus.reverbWasActive = false;
        bus.delayWasActive = false;
    }
    padFilter.reset();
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
        bus.chorusWasActive = false;
        bus.reverbWasActive = false;
        bus.delayWasActive = false;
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
        const int targetMidi = std::clamp(padRootMidi + offsets[i] - 60, -36, 36);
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
    padRootMidi = std::clamp(rootMidiNote, 24, 96);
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

    const float chorusWet = cfg.fxEnabled ? std::clamp(cfg.chorusWet, 0.0f, 1.0f) : 0.0f;
    const bool chorusActive = chorusWet > 0.001f;
    bus.chorus.setRate(1.2f);
    bus.chorus.setDepth(0.25f);
    bus.chorus.setMix(chorusWet);
    if (bus.chorusWasActive && !chorusActive)
        bus.chorus.reset();
    bus.chorusWasActive = chorusActive;

    const float revWet = cfg.fxEnabled ? std::clamp(cfg.reverbWet, 0.0f, 1.0f) : 0.0f;
    const bool revActive = revWet > 0.001f;
    juce::Reverb::Parameters revParams;
    revParams.roomSize = 0.45f + revWet * 0.30f;
    revParams.damping = 0.55f;
    revParams.wetLevel = (revWet * revWet) * 0.38f;
    revParams.dryLevel = 1.0f - revWet * 0.25f;
    revParams.width = 0.90f;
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
    }
    bus.delayWasActive = delayActive;
}

void SampleEngine::setMasterVolume(float volume)
{
    masterVolume.store(std::clamp(volume, 0.0f, 1.0f), std::memory_order_relaxed);
}

void SampleEngine::setMasterMuted(bool muted)
{
    masterMuted.store(muted, std::memory_order_relaxed);
}

void SampleEngine::setDrumVolume(float volume)
{
    drumVolume.store(std::clamp(volume, 0.0f, 1.0f), std::memory_order_relaxed);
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
                                         const std::shared_ptr<const LoadedInstrument>& instrument)
{
    if (!instrument || instrument->zones.empty())
        return;

    const int midiVel = std::clamp(static_cast<int>(std::round(velocity01 * 127.0f)), 1, 127);
    const int clampedNote = std::clamp(pitchMidiNote, 0, 127);
    const int gen = presetGeneration.load(std::memory_order_relaxed);

    // Retrigger same note cleanly inside current generation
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

    const juce::SpinLock::ScopedTryLockType lock(stateLock);
    if (!lock.isLocked())
        return;

    const auto& inst = channelInstruments[static_cast<size_t>(channelIndex)];
    if (!inst)
        return;

    spawnInstrumentVoices(channelIndex, midiNote, midiNote, velocity01, inst);
}

void SampleEngine::noteOffChannel(int channelIndex, int midiNote)
{
    const juce::SpinLock::ScopedTryLockType lock(stateLock);
    if (!lock.isLocked())
        return;

    for (auto& v : voices)
    {
        if (v.active && !v.isDrum && v.channelIndex == channelIndex && v.midiNote == midiNote)
            v.stage = EnvStage::Release;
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
        spawnInstrumentVoices(i, midiNote, playedMidi, velocity01, inst);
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
            v.stage = EnvStage::Release;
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
    const juce::SpinLock::ScopedTryLockType lock(stateLock);
    if (!lock.isLocked())
        return;

    for (auto& v : voices)
    {
        v.active = false;
        if (v.asset != nullptr)
            retireAssetRT(v.asset);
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
        else if (msg.isAllNotesOff() || msg.isAllSoundOff())
        {
            for (auto& v : voices)
            {
                v.active = false;
                if (v.asset != nullptr)
                    retireAssetRT(v.asset);
            }
        }
    }

    for (auto& bus : channelBuses)
        bus.scratch.clear();
    drumScratch.clear();
    padScratch.clear();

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

            v.position += v.increment;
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

        const float chGain = cfg.volume;
        const float panAngle = (std::clamp(cfg.pan, -1.0f, 1.0f) + 1.0f) * 0.25f * juce::MathConstants<float>::pi;
        const float gainL = chGain * std::cos(panAngle) * 1.414f;
        const float gainR = chGain * std::sin(panAngle) * 1.414f;

        for (int s = 0; s < n; ++s)
        {
            float l = bus.filter.processSample(0, chL[s]);
            float r = bus.filter.processSample(1, chR[s]);

            if (driveK > 1.05f)
            {
                l = std::tanh(driveK * l) / driveNorm;
                r = std::tanh(driveK * r) / driveNorm;
            }

            if (cfg.fxEnabled && cfg.compAmount > 0.01f)
            {
                l = bus.compressor.processSample(0, l);
                r = bus.compressor.processSample(1, r);
            }

            chL[s] = l;
            chR[s] = r;
        }

        if (cfg.fxEnabled && cfg.chorusWet > 0.001f)
        {
            juce::dsp::AudioBlock<float> chBlock(bus.scratch.getArrayOfWritePointers(), 2, static_cast<size_t>(n));
            juce::dsp::ProcessContextReplacing<float> chCtx(chBlock);
            bus.chorus.process(chCtx);
        }

        if (delayWet > 0.001f)
        {
            for (int s = 0; s < n; ++s)
            {
                const float l = chL[s];
                const float r = chR[s];
                const float dl = bus.delayL.popSample(0);
                const float dr = bus.delayR.popSample(1);
                bus.delayL.pushSample(0, l + (cfg.delayPingPong ? dr : dl) * fb);
                bus.delayR.pushSample(1, r + (cfg.delayPingPong ? dl : dr) * fb);
                chL[s] = l + dl * delayWet;
                chR[s] = r + dr * delayWet;
            }
        }

        if (cfg.fxEnabled && cfg.reverbWet > 0.001f)
            bus.reverb.processStereo(chL, chR, n);

        for (int s = 0; s < n; ++s)
        {
            const float outSampleL = chL[s] * gainL;
            const float outSampleR = chR[s] * gainR;
            pkL = std::max(pkL, std::abs(outSampleL));
            pkR = std::max(pkR, std::abs(outSampleR));

            outL[s] += outSampleL;
            if (outR != nullptr)
                outR[s] += outSampleR;
        }

        bus.peakL.store(pkL, std::memory_order_relaxed);
        bus.peakR.store(pkR, std::memory_order_relaxed);
    }

    // Continuous Pad playback
    float pPkL = 0.0f;
    float pPkR = 0.0f;
    const float targetPadEnv = (padEnabled && continuousPadAsset != nullptr) ? padVolume : 0.0f;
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
    const float dVol = drumVolume.load(std::memory_order_relaxed);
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

    const float mGain = masterMuted.load(std::memory_order_relaxed) ? 0.0f : masterVolume.load(std::memory_order_relaxed);
    output.applyGain(mGain);

    juce::dsp::AudioBlock<float> block(output);
    juce::dsp::ProcessContextReplacing<float> context(block);
    masterLimiter.process(context);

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
