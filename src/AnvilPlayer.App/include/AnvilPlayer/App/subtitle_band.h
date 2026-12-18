#pragma once

#include <algorithm>
#include <cmath>

namespace anvil::app {

struct SubtitleBand {
    int top;
    int height;
};

// Preserve the antialiased edge of the stroked glyph bounds. Rounding height
// up keeps the D3D texture reusable across cues with slightly different fonts.
inline SubtitleBand BuildSubtitleBand(const int surfaceHeight, const float top, const float height) {
    if (surfaceHeight <= 0) return {};
    if (!std::isfinite(top) || !std::isfinite(height) || height < 0) return {0, surfaceHeight};
    const auto clip = [surfaceHeight](const double y) {
        return static_cast<int>(std::clamp(y, 0.0, static_cast<double>(surfaceHeight)));
    };
    const int first = clip(std::floor(static_cast<double>(top)) - 4);
    const int last = clip(std::ceil(static_cast<double>(top) + height) + 4);
    const int rows = std::max(1, last - first);
    const int band = clip(std::ceil(rows / 128.0) * 128.0);
    return {std::min(first, surfaceHeight - band), band};
}

}  // namespace anvil::app
