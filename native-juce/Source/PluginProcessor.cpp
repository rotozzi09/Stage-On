#include "PluginProcessor.h"
#include "PluginEditor.h"

StageOnAudioProcessor::StageOnAudioProcessor()
    : AudioProcessor(BusesProperties().withOutput("Output", juce::AudioChannelSet::stereo(), true))
{
}

void StageOnAudioProcessor::prepareToPlay(double sampleRate, int samplesPerBlock)
{
    engine.prepare(sampleRate, samplesPerBlock);
}

void StageOnAudioProcessor::releaseResources()
{
    engine.release();
}

bool StageOnAudioProcessor::isBusesLayoutSupported(const BusesLayout& layouts) const
{
    return layouts.getMainOutputChannelSet() == juce::AudioChannelSet::stereo()
        || layouts.getMainOutputChannelSet() == juce::AudioChannelSet::mono();
}

void StageOnAudioProcessor::processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midiMessages)
{
    juce::ScopedNoDenormals noDenormals;

    const auto totalNumInputChannels = getTotalNumInputChannels();
    const auto totalNumOutputChannels = getTotalNumOutputChannels();
    for (auto i = totalNumInputChannels; i < totalNumOutputChannels; ++i)
        buffer.clear(i, 0, buffer.getNumSamples());

    engine.process(buffer, midiMessages);
}

juce::AudioProcessorEditor* StageOnAudioProcessor::createEditor()
{
    return new StageOnAudioProcessorEditor(*this);
}

void StageOnAudioProcessor::setSerializedUiState(const juce::String& jsonState)
{
    const juce::ScopedLock lock(uiStateLock);
    serializedUiState = jsonState.isNotEmpty() ? jsonState : "{}";
}

juce::String StageOnAudioProcessor::getSerializedUiState() const
{
    const juce::ScopedLock lock(uiStateLock);
    return serializedUiState;
}

void StageOnAudioProcessor::getStateInformation(juce::MemoryBlock& destData)
{
    juce::ValueTree state("StageOnState");
    state.setProperty("uiJson", getSerializedUiState(), nullptr);
    state.setProperty("fxHostJson", engine.getPluginHost().serializeStateJson(), nullptr);

    if (auto xml = state.createXml())
        copyXmlToBinary(*xml, destData);
}

void StageOnAudioProcessor::setStateInformation(const void* data, int sizeInBytes)
{
    if (auto xmlState = getXmlFromBinary(data, sizeInBytes))
    {
        auto tree = juce::ValueTree::fromXml(*xmlState);
        if (tree.isValid())
        {
            if (tree.hasProperty("uiJson"))
                setSerializedUiState(tree.getProperty("uiJson").toString());
            if (tree.hasProperty("fxHostJson"))
            {
                juce::String err;
                engine.getPluginHost().restoreStateJson(tree.getProperty("fxHostJson").toString(), err);
            }
        }
    }
}

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter()
{
    return new StageOnAudioProcessor();
}
