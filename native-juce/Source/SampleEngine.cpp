#include "SampleEngine.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>

extern "C" int stb_vorbis_decode_memory(const unsigned char* mem,
                                        int len,
                                        int* channels,
                                        int* sample_rate,
                                        short** output);

namespace stageon
{
SampleEngine::SampleEngine()
{
    formatManager.registerBasicFormats();
    for (int i = 0; i < kNumChannels; ++i)
        configs[static_cast<size_t>(i)].power = (i < 4);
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

        bus.delayL.prepare(stereoSpec);
        bus.delayR.prepare(stereoSpec);
        bus.delayL.setMaximumDelayInSamples(static_cast<int>(currentSampleRate * 2.0));
        bus.delayR.setMaximumDelayInSamples(static_cast<int>(currentSampleRate * 2.0));

        bus.scratch.setSize(2, currentBlockSize, false, true, true);
        applyChannelDspParams(i);
    }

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
    }
    masterLimiter.reset();
}

std::shared_ptr<const SampleBufferAsset> SampleEngine::decodeFileToAsset(const juce::File& file)
{
    if (!file.existsAsFile())
        return nullptr;

    if (auto reader = std::unique_ptr<juce::AudioFormatReader>(formatManager.createReaderFor(file)))
    {
        const auto numSamples = static_cast<int>(
            std::min<juce::int64>(reader->lengthInSamples, static_cast<juce::int64>(reader->sampleRate * 180.0)));
        if (numSamples <= 0)
            return nullptr;

        auto asset = std::make_shared<SampleBufferAsset>();
        asset->sampleRate = reader->sampleRate > 0.0 ? reader->sampleRate : 44100.0;
        asset->fileName = file.getFileName();
        asset->buffer.setSize(static_cast<int>(std::max<unsigned int>(1u, std::min<unsigned int>(2u, reader->numChannels))),
                              numSamples);
        reader->read(&asset->buffer, 0, numSamples, 0, true, reader->numChannels > 1);
        return asset;
    }

    // Fallback Ogg Vorbis / .sf3 packet memory decode via stb_vorbis
    juce::MemoryBlock raw;
    if (file.loadFileAsData(raw) && raw.getSize() > 0)
    {
        int ch = 0;
        int sr = 0;
        short* decoded = nullptr;
        const int frames = stb_vorbis_decode_memory(
            static_cast<const unsigned char*>(raw.getData()),
            static_cast<int>(raw.getSize()),
            &ch,
            &sr,
            &decoded);
        if (frames > 0 && decoded != nullptr && ch > 0)
        {
            auto asset = std::make_shared<SampleBufferAsset>();
            asset->sampleRate = sr > 0 ? static_cast<double>(sr) : 44100.0;
            asset->fileName = file.getFileName();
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
        if (decoded != nullptr)
            std::free(decoded);
    }

    return nullptr;
}

bool SampleEngine::loadChannelAudioFile(int channelIndex, const juce::File& file)
{
    if (channelIndex < 0 || channelIndex >= kNumChannels)
        return false;

    auto asset = decodeFileToAsset(file);
    const juce::SpinLock::ScopedLockType lock(stateLock);
    channelAssets[static_cast<size_t>(channelIndex)] = std::move(asset);
    return channelAssets[static_cast<size_t>(channelIndex)] != nullptr;
}

void SampleEngine::clearChannelAudio(int channelIndex)
{
    if (channelIndex < 0 || channelIndex >= kNumChannels)
        return;
    const juce::SpinLock::ScopedLockType lock(stateLock);
    channelAssets[static_cast<size_t>(channelIndex)].reset();
}

bool SampleEngine::loadDrumPadAudioFile(int padIndex, const juce::File& file)
{
    if (padIndex < 0 || padIndex >= kNumDrumPads)
        return false;
    auto asset = decodeFileToAsset(file);
    const juce::SpinLock::ScopedLockType lock(stateLock);
    drumAssets[static_cast<size_t>(padIndex)] = std::move(asset);
    return drumAssets[static_cast<size_t>(padIndex)] != nullptr;
}

void SampleEngine::clearDrumPadAudio(int padIndex)
{
    if (padIndex < 0 || padIndex >= kNumDrumPads)
        return;
    const juce::SpinLock::ScopedLockType lock(stateLock);
    drumAssets[static_cast<size_t>(padIndex)].reset();
}

bool SampleEngine::loadContinuousPadAudioFile(const juce::File& file)
{
    auto asset = decodeFileToAsset(file);
    const juce::SpinLock::ScopedLockType lock(stateLock);
    continuousPadAsset = std::move(asset);
    return continuousPadAsset != nullptr;
}

void SampleEngine::clearContinuousPadAudio()
{
    const juce::SpinLock::ScopedLockType lock(stateLock);
    continuousPadAsset.reset();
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

    bus.chorus.setRate(1.2f);
    bus.chorus.setDepth(0.25f);
    bus.chorus.setMix(cfg.fxEnabled ? std::clamp(cfg.chorusWet, 0.0f, 1.0f) : 0.0f);

    juce::Reverb::Parameters revParams;
    revParams.roomSize = 0.65f;
    revParams.damping = 0.45f;
    revParams.wetLevel = cfg.fxEnabled ? std::clamp(cfg.reverbWet, 0.0f, 1.0f) * 0.6f : 0.0f;
    revParams.dryLevel = 1.0f;
    revParams.width = 1.0f;
    bus.reverb.setParameters(revParams);

    const float delaySamples = static_cast<float>(
        std::clamp(cfg.delayMs / 1000.0, 0.02, 1.9) * currentSampleRate);
    bus.delayL.setDelay(delaySamples);
    bus.delayR.setDelay(cfg.delayPingPong ? delaySamples * 1.25f : delaySamples);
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
    // Bump generation so sustaining voices from the previous preset keep playing until released (Patch Remain)
    presetGeneration.fetch_add(1, std::memory_order_relaxed);
}

void SampleEngine::noteOnChannel(int channelIndex, int midiNote, float velocity01)
{
    if (channelIndex < 0 || channelIndex >= kNumChannels)
        return;

    const juce::SpinLock::ScopedLockType lock(stateLock);
    const auto asset = channelAssets[static_cast<size_t>(channelIndex)];
    if (!asset || asset->buffer.getNumSamples() <= 0)
        return;

    const int gen = presetGeneration.load(std::memory_order_relaxed);

    Voice* slot = nullptr;
    for (auto& v : voices)
    {
        if (!v.active)
        {
            slot = &v;
            break;
        }
    }
    if (slot == nullptr)
        slot = &voices[0];

    const double pitchRatio = std::pow(2.0, static_cast<double>(midiNote - 60) / 12.0);
    const double srRatio = asset->sampleRate / currentSampleRate;

    slot->active = true;
    slot->releasing = false;
    slot->isDrum = false;
    slot->channelIndex = channelIndex;
    slot->generation = gen;
    slot->midiNote = midiNote;
    slot->position = 0.0;
    slot->increment = pitchRatio * srRatio;
    slot->velocityGain = std::clamp(velocity01, 0.05f, 1.0f);
    slot->envGain = 1.0f;
    slot->releaseStep = static_cast<float>(1.0 / std::max(1.0, currentSampleRate * 0.22));
    slot->asset = asset;
}

void SampleEngine::noteOffChannel(int channelIndex, int midiNote)
{
    const juce::SpinLock::ScopedLockType lock(stateLock);
    for (auto& v : voices)
    {
        if (v.active && !v.isDrum && v.channelIndex == channelIndex && v.midiNote == midiNote)
            v.releasing = true;
    }
}

void SampleEngine::handleIncomingMidiNoteOn(int midiChannel, int midiNote, float velocity01)
{
    const juce::SpinLock::ScopedLockType lock(stateLock);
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

        const int playedMidi = std::clamp(midiNote + c.octave * 12 + c.transpose, 0, 127);
        const auto asset = channelAssets[static_cast<size_t>(i)];
        if (!asset || asset->buffer.getNumSamples() <= 0)
            continue;

        Voice* slot = nullptr;
        for (auto& v : voices)
        {
            if (!v.active)
            {
                slot = &v;
                break;
            }
        }
        if (slot == nullptr)
            slot = &voices[0];

        const double pitchRatio = std::pow(2.0, static_cast<double>(playedMidi - 60) / 12.0);
        const double srRatio = asset->sampleRate / currentSampleRate;

        slot->active = true;
        slot->releasing = false;
        slot->isDrum = false;
        slot->channelIndex = i;
        slot->generation = presetGeneration.load(std::memory_order_relaxed);
        slot->midiNote = midiNote;
        slot->position = 0.0;
        slot->increment = pitchRatio * srRatio;
        slot->velocityGain = std::clamp(velocity01, 0.05f, 1.0f);
        slot->envGain = 1.0f;
        slot->releaseStep = static_cast<float>(1.0 / std::max(1.0, currentSampleRate * 0.22));
        slot->asset = asset;
    }
}

void SampleEngine::handleIncomingMidiNoteOff(int /*midiChannel*/, int midiNote)
{
    const juce::SpinLock::ScopedLockType lock(stateLock);
    for (auto& v : voices)
    {
        if (v.active && !v.isDrum && v.midiNote == midiNote)
            v.releasing = true;
    }
}

void SampleEngine::triggerDrumPad(int padIndex, float velocity01)
{
    if (padIndex < 0 || padIndex >= kNumDrumPads)
        return;

    const juce::SpinLock::ScopedLockType lock(stateLock);
    const auto asset = drumAssets[static_cast<size_t>(padIndex)];
    if (!asset || asset->buffer.getNumSamples() <= 0)
        return;

    Voice* slot = nullptr;
    for (auto& v : voices)
    {
        if (!v.active)
        {
            slot = &v;
            break;
        }
    }
    if (slot == nullptr)
        slot = &voices[0];

    slot->active = true;
    slot->releasing = false;
    slot->isDrum = true;
    slot->channelIndex = padIndex;
    slot->generation = presetGeneration.load(std::memory_order_relaxed);
    slot->midiNote = padIndex;
    slot->position = 0.0;
    slot->increment = asset->sampleRate / currentSampleRate;
    slot->velocityGain = std::clamp(velocity01, 0.05f, 1.0f);
    slot->envGain = 1.0f;
    slot->releaseStep = 0.0f;
    slot->asset = asset;
}

void SampleEngine::panic()
{
    const juce::SpinLock::ScopedLockType lock(stateLock);
    for (auto& v : voices)
    {
        v.active = false;
        v.asset.reset();
    }
}

void SampleEngine::process(juce::AudioBuffer<float>& output, const juce::MidiBuffer& midiMessages)
{
    const int numSamples = output.getNumSamples();
    const int numOutChannels = output.getNumChannels();
    output.clear();

    if (numSamples <= 0 || numOutChannels <= 0)
        return;

    for (const auto metadata : midiMessages)
    {
        const auto msg = metadata.getMessage();
        if (msg.isNoteOn())
            handleIncomingMidiNoteOn(msg.getChannel(), msg.getNoteNumber(), msg.getFloatVelocity());
        else if (msg.isNoteOff())
            handleIncomingMidiNoteOff(msg.getChannel(), msg.getNoteNumber());
        else if (msg.isAllNotesOff() || msg.isAllSoundOff())
            panic();
    }

    const juce::SpinLock::ScopedTryLockType lock(stateLock);
    if (!lock.isLocked())
        return;

    for (auto& bus : channelBuses)
        bus.scratch.clear();
    drumScratch.clear();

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
            continue;
        }

        const float* srcL = buf.getReadPointer(0);
        const float* srcR = srcCh > 1 ? buf.getReadPointer(1) : srcL;

        auto& targetBuf = v.isDrum ? drumScratch : channelBuses[static_cast<size_t>(v.channelIndex)].scratch;
        const int targetLen = std::min(numSamples, targetBuf.getNumSamples());
        float* dstL = targetBuf.getWritePointer(0);
        float* dstR = targetBuf.getWritePointer(1);

        for (int s = 0; s < targetLen; ++s)
        {
            const int idx0 = static_cast<int>(v.position);
            if (idx0 >= srcLen - 1)
            {
                v.active = false;
                v.asset.reset();
                break;
            }

            const float frac = static_cast<float>(v.position - static_cast<double>(idx0));
            const float sampleL = srcL[idx0] + (srcL[idx0 + 1] - srcL[idx0]) * frac;
            const float sampleR = srcR[idx0] + (srcR[idx0 + 1] - srcR[idx0]) * frac;

            const float gain = v.velocityGain * v.envGain;
            dstL[s] += sampleL * gain;
            dstR[s] += sampleR * gain;

            v.position += v.increment;
            if (v.releasing)
            {
                v.envGain -= v.releaseStep;
                if (v.envGain <= 0.0f)
                {
                    v.active = false;
                    v.asset.reset();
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

        const float delayWet = cfg.fxEnabled ? std::clamp(cfg.delayWet, 0.0f, 1.0f) * 0.6f : 0.0f;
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

            if (delayWet > 0.001f)
            {
                const float dl = bus.delayL.popSample(0);
                const float dr = bus.delayR.popSample(1);
                bus.delayL.pushSample(0, l + (cfg.delayPingPong ? dr : dl) * fb);
                bus.delayR.pushSample(1, r + (cfg.delayPingPong ? dl : dr) * fb);
                l += dl * delayWet;
                r += dr * delayWet;
            }

            chL[s] = l;
            chR[s] = r;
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

    const float dVol = drumVolume.load(std::memory_order_relaxed);
    const float* dL = drumScratch.getReadPointer(0);
    const float* dR = drumScratch.getReadPointer(1);
    const int dN = std::min(numSamples, drumScratch.getNumSamples());
    for (int s = 0; s < dN; ++s)
    {
        outL[s] += dL[s] * dVol;
        if (outR != nullptr)
            outR[s] += dR[s] * dVol;
    }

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
} // namespace stageon
