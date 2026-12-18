#pragma once

#include "AnvilPlayer/App/color_metadata_util.h"

namespace anvil::app {

// One full-frame map and up to two local elliptical selectors. The graphics
// and tensor shaders use the same float4 layout and the same evaluator.
struct Hdr10PlusMap {
    float window[3][20][4]{};
};

Hdr10PlusMap BuildHdr10PlusMap(const Hdr10PlusFrameMetadata& metadata, float peak,
                              int width, int height) noexcept;

inline constexpr char kHdr10PlusHlsl[] = R"(
float3 hdr_window(uint e, uint w, float3 rgb, float peak) {
    float4 info = dynamicHdr[e][w][0];
    float t = sqrt(saturate(peak / max(info.x, 0.001))) * 63.0;
    int i = min((int)t,62), j = i + 1;
    float a = dynamicHdr[e][w][4+i/4][i%4];
    float b = dynamicHdr[e][w][4+j/4][j%4];
    float y = lerp(a,b,t-i);
    float3 mapped = rgb * (y*y / max(peak,0.000001));
    float luma = dot(mapped,float3(0.2627,0.6780,0.0593));
    float3 chroma = (mapped - luma) * info.y;
    // Keep the chroma direction when a saturation trim exceeds the target.
    float high = max(max(chroma.r,chroma.g),chroma.b);
    float low = min(min(chroma.r,chroma.g),chroma.b);
    float limit = min(luma/max(-low,0.000001), (info.z-luma)/max(high,0.000001));
    return max(luma + chroma * saturate(limit), 0.0);
}
float3 dynamic_map(uint e, float2 uv, float3 source) {
    float3 rgb = max(source,0.0);
    float peak = max(rgb.r,max(rgb.g,rgb.b));
    if (peak <= 0.000001) return rgb;
    float3 base = hdr_window(e,0,rgb,peak);
    float3 local = 0;
    float sum = 0;
    [unroll] for (uint w=1; w<3; ++w) {
        float4 info = dynamicHdr[e][w][0];
        float4 bounds = dynamicHdr[e][w][1];
        [branch] if (info.x > 0 && all(uv >= bounds.xy) && all(uv <= bounds.zw)) {
            float4 rot = dynamicHdr[e][w][2];
            float4 axes = dynamicHdr[e][w][3];
            float2 p = uv * dynamicHdr[e][0][1].xy - rot.xy;
            float2 axis = float2(dot(p,rot.zw),dot(p,float2(-rot.w,rot.z)));
            float weight = saturate((1.0-length(axis*axes.xy))*axes.z);
            float3 result = hdr_window(e,w,rgb,peak);
            if (info.w > 0.5) base = lerp(base,result,weight);
            else { local += result*weight; sum += weight; }
        }
    }
    return base * (1.0-saturate(sum)) + local/max(sum,1.0);
}
)";

}  // namespace anvil::app
