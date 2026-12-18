#pragma once

extern "C" {
#include <libavutil/pixfmt.h>
}

namespace anvil::app {

// Non-DV shaders reuse the otherwise unused enhancement rectangle. xy are
// normalized luma texel sizes, zw are chroma siting offsets in the same UV
// space. Keep unspecified streams centered for backwards compatibility.
inline void FillYuvSampling(float (&sampling)[4], int width, int height,
                            AVChromaLocation location) noexcept {
    sampling[0] = width > 0 ? 1.0f / static_cast<float>(width) : 0.0f;
    sampling[1] = height > 0 ? 1.0f / static_cast<float>(height) : 0.0f;
    const bool left = location == AVCHROMA_LOC_LEFT || location == AVCHROMA_LOC_TOPLEFT ||
                      location == AVCHROMA_LOC_BOTTOMLEFT;
    const bool top = location == AVCHROMA_LOC_TOP || location == AVCHROMA_LOC_TOPLEFT;
    const bool bottom = location == AVCHROMA_LOC_BOTTOM || location == AVCHROMA_LOC_BOTTOMLEFT;
    sampling[2] = left ? 0.5f * sampling[0] : 0.0f;
    sampling[3] = (top ? 0.5f : bottom ? -0.5f : 0.0f) * sampling[1];
}

// One definition for original frames and both interpolation endpoints. P010
// samples are R16_UNORM reads of code << 6, not code / 1023. Limited-range
// P016 uses the same scaled legal endpoints but has a different full white.
inline constexpr char kYuvSamplingHlsl[] = R"(
float3 yuv_to_rgb(float y, float2 uv, uint4 mode) {
    bool full = (mode.y & 1) != 0;
    bool wide = (mode.w & 1) != 0;
    bool p016 = (mode.y & 2) != 0;
    float scale = wide ? 65535.0 / 256.0 : 255.0;
    float span = wide ? (p016 ? 65535.0 / 256.0 : 1023.0 / 4.0) : 255.0;
    float yy = max(0.0, (y * scale - (full ? 0.0 : 16.0)) / (full ? span : 219.0));
    float2 c = (uv * scale - 128.0) / (full ? span : 224.0);
    float kr = mode.x == 3 ? 0.2627 : (mode.x == 2 ? 0.2990 : 0.2126);
    float kb = mode.x == 3 ? 0.0593 : (mode.x == 2 ? 0.1140 : 0.0722);
    float kg = 1.0 - kr - kb;
    return max(float3(yy + 2.0 * (1.0 - kr) * c.y,
                      yy - 2.0 * (kb * (1.0 - kb) * c.x + kr * (1.0 - kr) * c.y) / kg,
                      yy + 2.0 * (1.0 - kb) * c.x), 0.0);
}

float3 sample_yuv420(Texture2DArray<float> luma, Texture2DArray<float2> chroma,
                     SamplerState linearSampler, float2 uv, float4 rect,
                     float4 sampling, float2 pixelStep, uint4 mode) {
    float2 texel = sampling.xy;
    float2 low = rect.xy + 0.5 * texel;
    float2 high = rect.zw - 0.5 * texel;
    // For a reduction above 2:1, one bilinear fetch misses entire rows.
    // At 3:1 and 4:1 these four taps integrate the full luma footprint.
    float2 d = min(pixelStep * 0.25, max(0.0, pixelStep - 2.0 * texel) * (2.0 / 3.0));
    float y;
    [branch] if (any(d > texel * 0.001)) {
        float2 p = clamp(uv - d, low, high);
        float2 q = clamp(uv + d, low, high);
        y = 0.25 * (luma.SampleLevel(linearSampler, float3(p,0), 0) +
                    luma.SampleLevel(linearSampler, float3(q,0), 0) +
                    luma.SampleLevel(linearSampler, float3(p.x,q.y,0), 0) +
                    luma.SampleLevel(linearSampler, float3(q.x,p.y,0), 0));
    } else {
        y = luma.SampleLevel(linearSampler, float3(clamp(uv,low,high),0), 0);
    }
    float2 c = clamp(uv + sampling.zw, rect.xy + texel, rect.zw - texel);
    return yuv_to_rgb(y, chroma.SampleLevel(linearSampler, float3(c,0), 0), mode);
}
)";

}  // namespace anvil::app
