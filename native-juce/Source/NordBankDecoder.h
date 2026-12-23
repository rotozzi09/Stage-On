#pragma once

#include "Sf2Engine.h"
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>

namespace nord {

struct CbinMetadata {
    bool valid = false;
    std::string formatTag;   // "npno", "nsmp", etc.
    uint32_t contentVersion = 0;
    std::string bankName;
    std::string bankLocation;
    size_t zonesCount = 0;
};

class NordBankDecoder {
public:
    static bool isCbinContainer(const void* data, size_t sizeBytes) noexcept;
    static CbinMetadata inspectCbinHeader(const void* data, size_t sizeBytes);

    static std::shared_ptr<const Sf2Bank> parseFromMemory(const std::string& sourceId,
                                                          const void* data,
                                                          size_t sizeBytes,
                                                          std::string* outError = nullptr);
};

} // namespace nord
