#include "AnvilPlayer/App/hdr10plus_mapping.h"

#include <Windows.h>
#include <libplacebo/tone_mapping.h>

#include <algorithm>
#include <cmath>

namespace anvil::app {
namespace {

// The CPU tone mapper is independent of the optional D3D11On12 device.
struct ToneMapper {
    HMODULE module = LoadLibraryExW(L"libplacebo-387.dll", nullptr,
        LOAD_LIBRARY_SEARCH_APPLICATION_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
    decltype(&pl_tone_map_generate) generate = nullptr;
    const pl_tone_map_function* function = nullptr;

    ToneMapper() {
        if (!module) return;
        generate = reinterpret_cast<decltype(generate)>(GetProcAddress(module, "pl_tone_map_generate"));
        function = reinterpret_cast<const pl_tone_map_function*>(GetProcAddress(module, "pl_tone_map_st2094_40"));
    }
    ~ToneMapper() { if (module) FreeLibrary(module); }
};

float Fallback(const Hdr10PlusWindow& w, float x, float target) noexcept {
    const float source = w.sourcePeakNits;
    if (w.toneMappingPresent && x > w.kneePointX) {
        const float t = (x - w.kneePointX) / (1.0f - w.kneePointX);
        float points[17]{};
        const int count = std::min<int>(w.anchorCount, 15);
        std::copy_n(w.bezierAnchors.begin(), count, points + 1);
        points[count + 1] = 1.0f;
        for (int level = count + 1; level > 0; --level) {
            for (int i = 0; i < level; ++i) points[i] = std::lerp(points[i], points[i + 1], t);
        }
        return target * std::lerp(w.kneePointY, 1.0f, points[0]);
    }
    if (w.toneMappingPresent) return target * x * w.kneePointY / w.kneePointX;
    const float knee = target * 0.5f;
    const float y = x * source;
    if (y <= knee || source <= target) return y;
    const float ratio = (source - knee) / (target - knee);
    const float t = (y - knee) / (source - knee);
    return knee + (y - knee) / (1.0f + (ratio - 1.0f) * t);
}

void FillWindow(float (&dst)[20][4], const Hdr10PlusWindow& w, const float peak) noexcept {
    if (!w.valid || w.sourcePeakNits <= 0.0f) return;
    const float target = std::min(peak, w.sourcePeakNits);
    dst[0][0] = w.sourcePeakNits;
    dst[0][1] = w.saturationWeight;
    dst[0][2] = target;
    dst[0][3] = w.layering ? 1.0f : 0.0f;
    std::copy(w.bounds.begin(), w.bounds.end(), dst[1]);
    dst[2][0] = w.centerX;
    dst[2][1] = w.centerY;
    dst[2][2] = std::cos(w.angle);
    dst[2][3] = std::sin(w.angle);
    dst[3][0] = 1.0f / std::max(w.majorRadius, 1.0f);
    dst[3][1] = 1.0f / std::max(w.minorRadius, 1.0f);
    dst[3][2] = w.majorRadius / std::max(1.0f, w.majorRadius - w.innerRadius);

    static const ToneMapper mapper;
    float samples[64]{};
    const bool reference = mapper.generate && mapper.function && target < w.sourcePeakNits &&
                           (!w.toneMappingPresent || w.anchorCount);
    if (reference) {
        pl_tone_map_params p{};
        p.function = mapper.function;
        p.constants = { PL_TONE_MAP_CONSTANTS };
        p.input_scaling = PL_HDR_SQRT;
        p.output_scaling = PL_HDR_NITS;
        p.lut_size = std::size(samples);
        p.input_max = std::sqrt(w.sourcePeakNits / PL_COLOR_SDR_WHITE);
        p.input_avg = std::sqrt(std::clamp(w.averageMaxRgbNits, 0.0f, w.sourcePeakNits) / PL_COLOR_SDR_WHITE);
        p.output_max = target;
        if (w.toneMappingPresent) {
            auto& curve = p.hdr.ootf;
            curve.target_luma = w.targetedPeakNits;
            curve.knee_x = w.kneePointX;
            curve.knee_y = w.kneePointY;
            curve.num_anchors = std::min<uint8_t>(w.anchorCount, 15);
            std::copy_n(w.bezierAnchors.begin(), curve.num_anchors, curve.anchors);
        }
        mapper.generate(samples, &p);
    }
    float previous = 0.0f;
    for (int i = 0; i < 64; ++i) {
        const float x = static_cast<float>(i) / 63.0f;
        float nits = samples[i];
        if (!reference || !std::isfinite(nits)) {
            nits = target >= w.sourcePeakNits ? x * x * target : Fallback(w, x * x, target);
        }
        previous = std::clamp(nits, previous, target);
        dst[4 + i / 4][i % 4] = std::sqrt(previous);
    }
}

}  // namespace

Hdr10PlusMap BuildHdr10PlusMap(const Hdr10PlusFrameMetadata& metadata, float peak,
                              int width, int height) noexcept {
    peak = std::clamp(peak, 1.0f, 10000.0f);
    struct Entry {
        uint64_t key = 0;
        float target = 0;
        Hdr10PlusMap map;
    };
    // The renderer and interpolation endpoints commonly share scene data.
    thread_local Entry recent[3];
    thread_local unsigned next = 0;
    for (const auto& e : recent) {
        if (e.key && e.key == metadata.fingerprint && e.target == peak &&
            e.map.window[0][1][0] == width - 1 && e.map.window[0][1][1] == height - 1) return e.map;
    }
    auto& e = recent[next++ % 3];
    e = {};
    e.key = metadata.fingerprint;
    e.target = peak;
    FillWindow(e.map.window[0], metadata, peak);
    e.map.window[0][1][0] = static_cast<float>(width - 1);
    e.map.window[0][1][1] = static_cast<float>(height - 1);
    for (int i = 1; i < std::min<int>(3, metadata.numWindows); ++i) {
        FillWindow(e.map.window[i], metadata.regions[i - 1], peak);
    }
    return e.map;
}

}  // namespace anvil::app
