#include "PluginHostRack.h"

#include <algorithm>
#include <cmath>
#include <set>

namespace stageon
{
class PluginHostRack::PluginEditorWindow final : public juce::DocumentWindow
{
public:
    PluginEditorWindow(const juce::String& title, juce::AudioProcessorEditor* editor)
        : juce::DocumentWindow(title,
                               juce::Colour(0xff0b1322),
                               juce::DocumentWindow::closeButton | juce::DocumentWindow::minimiseButton)
    {
        setUsingNativeTitleBar(true);
        setContentOwned(editor, true);
        setResizable(editor->isResizable(), false);
        centreWithSize(getWidth(), getHeight());
        setVisible(true);
        toFront(true);
    }

    void closeButtonPressed() override
    {
        setVisible(false);
    }
};

PluginHostRack::PluginHostRack()
{
#if JUCE_PLUGINHOST_VST3
    formatManager.addFormat(new juce::VST3PluginFormat());
#endif
#if JUCE_PLUGINHOST_AU && JUCE_MAC
    formatManager.addFormat(new juce::AudioUnitPluginFormat());
#endif
}

PluginHostRack::~PluginHostRack()
{
    for (auto& slot : slots)
        slot->editorWindow.reset();

    const juce::SpinLock::ScopedLockType lock(audioLock);
    for (auto& slot : slots)
    {
        if (slot->instance != nullptr)
            slot->instance->releaseResources();
    }
    slots.clear();
    activeCount.store(0, std::memory_order_relaxed);
}

void PluginHostRack::prepare(double sampleRate, int maxBlockSize)
{
    currentSampleRate = sampleRate > 0.0 ? sampleRate : 48000.0;
    currentBlockSize = std::max(64, maxBlockSize);

    const juce::SpinLock::ScopedLockType lock(audioLock);
    dryScratch.setSize(2, currentBlockSize, false, true, true);
    emptyMidi.ensureSize(64);
    silentBlocks = 0;
    rackSleeping = false;

    for (auto& slot : slots)
    {
        if (slot->instance != nullptr)
        {
            slot->instance->setRateAndBufferSizeDetails(currentSampleRate, currentBlockSize);
            slot->instance->prepareToPlay(currentSampleRate, currentBlockSize);
        }
    }
}

void PluginHostRack::release()
{
    const juce::SpinLock::ScopedLockType lock(audioLock);
    silentBlocks = 0;
    rackSleeping = false;
    for (auto& slot : slots)
    {
        if (slot->instance != nullptr)
            slot->instance->releaseResources();
    }
}

void PluginHostRack::updateActiveCountLocked()
{
    int count = 0;
    for (const auto& s : slots)
    {
        if (s->instance != nullptr && !s->bypassed.load(std::memory_order_relaxed))
            ++count;
    }
    activeCount.store(count, std::memory_order_relaxed);
}

void PluginHostRack::processBus(juce::AudioBuffer<float>& fxBus, int numSamples)
{
    if (numSamples <= 0 || fxBus.getNumChannels() < 2)
        return;

    if (activeCount.load(std::memory_order_relaxed) <= 0)
        return;

    const juce::SpinLock::ScopedTryLockType lock(audioLock);
    if (!lock.isLocked())
        return;

    const int n = std::min(numSamples, std::min(fxBus.getNumSamples(), dryScratch.getNumSamples()));
    if (n <= 0)
        return;

    // Detect if any audio signal is entering the VST3/AU bus (> -85 dBFS)
    constexpr float kSilenceThreshold = 5.6234e-5f;
    float inPeak = 0.0f;
    const float* inL = fxBus.getReadPointer(0);
    const float* inR = fxBus.getReadPointer(1);
    for (int s = 0; s < n; ++s)
    {
        const float al = std::abs(inL[s]);
        const float ar = std::abs(inR[s]);
        if (al > inPeak) inPeak = al;
        if (ar > inPeak) inPeak = ar;
    }

    if (inPeak > kSilenceThreshold)
    {
        silentBlocks = 0;
        rackSleeping = false;
    }
    else if (rackSleeping)
    {
        fxBus.clear(0, n);
        return;
    }

    juce::AudioBuffer<float> blockView(fxBus.getArrayOfWritePointers(), 2, n);

    for (auto& slot : slots)
    {
        if (slot->instance == nullptr || slot->bypassed.load(std::memory_order_relaxed))
            continue;

        const float mix = std::clamp(slot->mix.load(std::memory_order_relaxed), 0.0f, 1.0f);
        if (mix <= 0.0005f)
            continue;

        if (mix < 0.9995f)
        {
            dryScratch.copyFrom(0, 0, blockView, 0, 0, n);
            dryScratch.copyFrom(1, 0, blockView, 1, 0, n);
        }

        emptyMidi.clear();
        slot->instance->processBlock(blockView, emptyMidi);

        if (mix < 0.9995f)
        {
            const float dryGain = 1.0f - mix;
            float* outL = blockView.getWritePointer(0);
            float* outR = blockView.getWritePointer(1);
            const float* dL = dryScratch.getReadPointer(0);
            const float* dR = dryScratch.getReadPointer(1);
            for (int s = 0; s < n; ++s)
            {
                outL[s] = dL[s] * dryGain + outL[s] * mix;
                outR[s] = dR[s] * dryGain + outR[s] * mix;
            }
        }
    }

    // Only enter idle sleep after ~9 seconds of < -85 dBFS on BOTH input and output (preserves long tails)
    if (inPeak <= kSilenceThreshold)
    {
        float outPeak = 0.0f;
        const float* outL = blockView.getReadPointer(0);
        const float* outR = blockView.getReadPointer(1);
        for (int s = 0; s < n; ++s)
        {
            const float al = std::abs(outL[s]);
            const float ar = std::abs(outR[s]);
            if (al > outPeak) outPeak = al;
            if (ar > outPeak) outPeak = ar;
        }

        if (outPeak <= kSilenceThreshold)
        {
            const int idleLimit = std::max(64, static_cast<int>((9.0 * currentSampleRate) / static_cast<double>(n)));
            if (++silentBlocks >= idleLimit)
                rackSleeping = true;
        }
        else
        {
            silentBlocks = 0;
        }
    }
}

std::vector<InstalledPluginEntry> PluginHostRack::listInstalledPlugins() const
{
    std::vector<InstalledPluginEntry> out;
    std::set<juce::String> seenPaths;

    auto scanDir = [&](const juce::File& dir, const juce::String& ext, const juce::String& fmtLabel)
    {
        if (!dir.isDirectory())
            return;

        juce::Array<juce::File> found;
        dir.findChildFiles(found, juce::File::findFilesAndDirectories, true, "*." + ext);
        for (const auto& f : found)
        {
            const auto fullPath = f.getFullPathName();
            // Skip nested bundles inside another .vst3/.component directory
            const auto parentPath = f.getParentDirectory().getFullPathName();
            if (parentPath.containsIgnoreCase(".vst3") || parentPath.containsIgnoreCase(".component"))
                continue;
            if (!seenPaths.insert(fullPath).second)
                continue;

            InstalledPluginEntry entry;
            entry.name = f.getFileNameWithoutExtension();
            entry.format = fmtLabel;
            entry.path = fullPath;
            out.push_back(std::move(entry));
        }
    };

#if JUCE_WINDOWS
    scanDir(juce::File("C:\\Program Files\\Common Files\\VST3"), "vst3", "VST3");
    const auto userAppData = juce::SystemStats::getEnvironmentVariable("LOCALAPPDATA", {});
    if (userAppData.isNotEmpty())
        scanDir(juce::File(userAppData).getChildFile("Programs").getChildFile("Common").getChildFile("VST3"), "vst3", "VST3");
#elif JUCE_MAC
    scanDir(juce::File("/Library/Audio/Plug-Ins/VST3"), "vst3", "VST3");
    scanDir(juce::File::getSpecialLocation(juce::File::userHomeDirectory)
                .getChildFile("Library/Audio/Plug-Ins/VST3"),
            "vst3",
            "VST3");
    #if JUCE_PLUGINHOST_AU
    scanDir(juce::File("/Library/Audio/Plug-Ins/Components"), "component", "AU");
    scanDir(juce::File::getSpecialLocation(juce::File::userHomeDirectory)
                .getChildFile("Library/Audio/Plug-Ins/Components"),
            "component",
            "AU");
    #endif
#endif

    std::sort(out.begin(), out.end(), [](const InstalledPluginEntry& a, const InstalledPluginEntry& b)
    {
        const int cmp = a.name.compareIgnoreCase(b.name);
        if (cmp != 0)
            return cmp < 0;
        return a.format.compareIgnoreCase(b.format) < 0;
    });

    return out;
}

LoadedPluginInfo PluginHostRack::loadPluginFromPath(const juce::String& filePath,
                                                    juce::String& outError,
                                                    const juce::String& initialStateBase64)
{
    LoadedPluginInfo info;
    outError.clear();

    const juce::File target(filePath);
    if (!target.exists())
    {
        outError = "Arquivo de plugin nao encontrado: " + filePath;
        return info;
    }

    juce::OwnedArray<juce::PluginDescription> foundTypes;
    juce::String detectedFormat;

    for (int i = 0; i < formatManager.getNumFormats(); ++i)
    {
        auto* fmt = formatManager.getFormat(i);
        if (fmt == nullptr)
            continue;

        juce::OwnedArray<juce::PluginDescription> temp;
        fmt->findAllTypesForFile(temp, filePath);
        if (!temp.isEmpty())
        {
            detectedFormat = fmt->getName().containsIgnoreCase("AudioUnit") ? "AU" : "VST3";
            for (auto* d : temp)
                foundTypes.add(d);
            temp.clear(false);
            break;
        }
    }

    if (foundTypes.isEmpty())
    {
        outError = "Nenhum plugin VST3/AU valido encontrado em: " + target.getFileName();
        return info;
    }

    const auto& desc = *foundTypes[0];
    juce::String loadErr;
    auto instance = formatManager.createPluginInstance(desc, currentSampleRate, currentBlockSize, loadErr);
    if (instance == nullptr)
    {
        outError = loadErr.isNotEmpty()
                       ? ("Falha ao instanciar " + desc.name + ": " + loadErr)
                       : ("Nao foi possivel instanciar " + desc.name + ".");
        return info;
    }

    instance->enableAllBuses();
    instance->setPlayConfigDetails(2, 2, currentSampleRate, currentBlockSize);
    instance->prepareToPlay(currentSampleRate, currentBlockSize);

    if (initialStateBase64.isNotEmpty())
    {
        juce::MemoryOutputStream decoded;
        if (juce::Base64::convertFromBase64(decoded, initialStateBase64) && decoded.getDataSize() > 0)
            instance->setStateInformation(decoded.getData(), static_cast<int>(decoded.getDataSize()));
    }

    auto slot = std::make_unique<HostedSlot>();
    slot->id = "fxplug-" + juce::String(idSeq.fetch_add(1, std::memory_order_relaxed));
    slot->name = desc.name.isNotEmpty() ? desc.name : target.getFileNameWithoutExtension();
    slot->manufacturer = desc.manufacturerName;
    slot->format = detectedFormat.isNotEmpty() ? detectedFormat : desc.pluginFormatName;
    slot->path = target.getFullPathName();
    slot->hasEditor = instance->hasEditor();
    slot->bypassed.store(false, std::memory_order_relaxed);
    slot->mix.store(1.0f, std::memory_order_relaxed);
    slot->instance = std::move(instance);

    info.id = slot->id;
    info.name = slot->name;
    info.manufacturer = slot->manufacturer;
    info.format = slot->format;
    info.path = slot->path;
    info.bypassed = false;
    info.mix = 1.0f;
    info.hasEditor = slot->hasEditor;

    {
        const juce::SpinLock::ScopedLockType lock(audioLock);
        slots.push_back(std::move(slot));
        silentBlocks = 0;
        rackSleeping = false;
        updateActiveCountLocked();
    }

    return info;
}

bool PluginHostRack::removePlugin(const juce::String& id)
{
    std::unique_ptr<HostedSlot> removed;
    {
        const juce::SpinLock::ScopedLockType lock(audioLock);
        for (auto it = slots.begin(); it != slots.end(); ++it)
        {
            if ((*it)->id == id)
            {
                removed = std::move(*it);
                slots.erase(it);
                updateActiveCountLocked();
                break;
            }
        }
    }

    if (removed == nullptr)
        return false;

    removed->editorWindow.reset();
    if (removed->instance != nullptr)
        removed->instance->releaseResources();
    return true;
}

bool PluginHostRack::setPluginParams(const juce::String& id, bool bypassed, float mix)
{
    const juce::SpinLock::ScopedLockType lock(audioLock);
    for (auto& slot : slots)
    {
        if (slot->id == id)
        {
            slot->bypassed.store(bypassed, std::memory_order_relaxed);
            slot->mix.store(std::clamp(mix, 0.0f, 1.0f), std::memory_order_relaxed);
            silentBlocks = 0;
            rackSleeping = false;
            updateActiveCountLocked();
            return true;
        }
    }
    return false;
}

bool PluginHostRack::openPluginEditor(const juce::String& id, juce::String& outError)
{
    outError.clear();
    HostedSlot* target = nullptr;
    {
        const juce::SpinLock::ScopedLockType lock(audioLock);
        for (auto& slot : slots)
        {
            if (slot->id == id)
            {
                target = slot.get();
                break;
            }
        }
    }

    if (target == nullptr || target->instance == nullptr)
    {
        outError = "Plugin nao encontrado no rack.";
        return false;
    }

    if (!target->hasEditor)
    {
        outError = "Este plugin nao possui interface grafica.";
        return false;
    }

    if (target->editorWindow != nullptr)
    {
        target->editorWindow->setVisible(true);
        target->editorWindow->toFront(true);
        return true;
    }

    auto* editor = target->instance->createEditorIfNeeded();
    if (editor == nullptr)
    {
        outError = "Falha ao abrir a interface grafica do plugin.";
        return false;
    }

    target->editorWindow = std::make_unique<PluginEditorWindow>(
        target->name + " (" + target->format + ")",
        editor);
    return true;
}

std::vector<LoadedPluginInfo> PluginHostRack::getLoadedPlugins() const
{
    std::vector<LoadedPluginInfo> out;
    const juce::SpinLock::ScopedLockType lock(audioLock);
    out.reserve(slots.size());
    for (const auto& s : slots)
    {
        LoadedPluginInfo info;
        info.id = s->id;
        info.name = s->name;
        info.manufacturer = s->manufacturer;
        info.format = s->format;
        info.path = s->path;
        info.bypassed = s->bypassed.load(std::memory_order_relaxed);
        info.mix = s->mix.load(std::memory_order_relaxed);
        info.hasEditor = s->hasEditor;
        out.push_back(std::move(info));
    }
    return out;
}

juce::String PluginHostRack::serializeStateJson() const
{
    juce::Array<juce::var> arr;

    struct Snapshot
    {
        juce::String name;
        juce::String path;
        bool bypassed = false;
        float mix = 1.0f;
        juce::AudioPluginInstance* raw = nullptr;
    };
    std::vector<Snapshot> snaps;
    {
        const juce::SpinLock::ScopedLockType lock(audioLock);
        snaps.reserve(slots.size());
        for (const auto& s : slots)
        {
            snaps.push_back({ s->name,
                              s->path,
                              s->bypassed.load(std::memory_order_relaxed),
                              s->mix.load(std::memory_order_relaxed),
                              s->instance.get() });
        }
    }

    for (const auto& sn : snaps)
    {
        auto* obj = new juce::DynamicObject();
        obj->setProperty("name", sn.name);
        obj->setProperty("path", sn.path);
        obj->setProperty("bypassed", sn.bypassed);
        obj->setProperty("mix", sn.mix);
        if (sn.raw != nullptr)
        {
            juce::MemoryBlock state;
            sn.raw->getStateInformation(state);
            if (state.getSize() > 0)
                obj->setProperty("stateBase64", juce::Base64::toBase64(state.getData(), state.getSize()));
        }
        arr.add(juce::var(obj));
    }

    return juce::JSON::toString(juce::var(arr), true);
}

bool PluginHostRack::restoreStateJson(const juce::String& json, juce::String& outError)
{
    outError.clear();
    if (json.isEmpty())
        return true;

    const juce::var parsed = juce::JSON::parse(json);
    if (!parsed.isArray())
    {
        outError = "Formato invalido para restaurar rack VST3/AU.";
        return false;
    }

    // Clear existing plugins cleanly outside audio lock
    std::vector<std::unique_ptr<HostedSlot>> oldSlots;
    {
        const juce::SpinLock::ScopedLockType lock(audioLock);
        oldSlots.swap(slots);
        updateActiveCountLocked();
    }
    for (auto& s : oldSlots)
    {
        s->editorWindow.reset();
        if (s->instance != nullptr)
            s->instance->releaseResources();
    }
    oldSlots.clear();

    bool allOk = true;
    for (const auto& item : *parsed.getArray())
    {
        if (auto* obj = item.getDynamicObject())
        {
            const juce::String path = obj->getProperty("path").toString();
            if (path.isEmpty())
                continue;

            const bool bypassed = obj->hasProperty("bypassed") ? static_cast<bool>(obj->getProperty("bypassed")) : false;
            const float mix = obj->hasProperty("mix") ? static_cast<float>(obj->getProperty("mix")) : 1.0f;
            const juce::String stateB64 = obj->getProperty("stateBase64").toString();

            juce::String loadErr;
            const auto info = loadPluginFromPath(path, loadErr, stateB64);
            if (info.id.isEmpty())
            {
                allOk = false;
                if (outError.isEmpty())
                    outError = loadErr;
                continue;
            }

            setPluginParams(info.id, bypassed, mix);
        }
    }

    return allOk;
}
} // namespace stageon
