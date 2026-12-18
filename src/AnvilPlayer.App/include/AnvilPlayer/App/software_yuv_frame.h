#pragma once

#include "AnvilPlayer/App/software_yuv_upload_layout.h"

extern "C" {
#include <libavutil/frame.h>
#include <libavutil/pixfmt.h>
}

#include <emmintrin.h>
#include <cstdint>
#include <cstring>

namespace anvil::app {

struct Software420Layout {
    int bitDepth = 0;
    int rowBytes = 0;
    bool planar = false;
    std::size_t retainedBytes = 0;
};

// FFmpeg owns the input rows. Their pitch may be negative or larger than the
// picture. Charge the retained AVBuffers, not just the visible rectangle.
inline Software420Layout InspectSoftware420(const AVFrame& frame) noexcept {
    const bool planar = frame.format == AV_PIX_FMT_YUV420P ||
                        frame.format == AV_PIX_FMT_YUV420P10LE;
    if (!planar && frame.format != AV_PIX_FMT_NV12 && frame.format != AV_PIX_FMT_P010LE) return {};
    const bool ten = frame.format == AV_PIX_FMT_YUV420P10LE || frame.format == AV_PIX_FMT_P010LE;
    if (!frame.buf[0] || frame.width <= 0 || frame.height <= 0 ||
        frame.width % 2 || frame.height % 2 ||
        frame.width > std::numeric_limits<int>::max() / 2 ||
        frame.crop_left || frame.crop_top || frame.crop_right || frame.crop_bottom) return {};
    const int bytes = frame.width * (ten ? 2 : 1);
    std::size_t total = 0;
    for (const auto* buffer : frame.buf) {
        if (!buffer) break;
        if (buffer->size > std::numeric_limits<std::size_t>::max() - total) return {};
        total += buffer->size;
    }
    for (int plane = 0; plane < (planar ? 3 : 2); ++plane) {
        const int active = plane && planar ? bytes / 2 : bytes;
        const int stride = frame.linesize[plane];
        if (!frame.data[plane] || (stride < active && stride > -active)) return {};
        const auto displacement = static_cast<int64_t>((plane ? frame.height / 2 : frame.height) - 1) * stride;
        const auto origin = reinterpret_cast<uintptr_t>(frame.data[plane]);
        const auto length = static_cast<uint64_t>(displacement < 0 ? -displacement : displacement) + active;
        bool contained = false;
        for (const auto* buffer : frame.buf) {
            if (!buffer) break;
            const auto base = reinterpret_cast<uintptr_t>(buffer->data);
            if (origin < base || length > buffer->size) continue;
            const auto offset = origin - base;
            const auto prefix = static_cast<uint64_t>(displacement < 0 ? -displacement : 0);
            if (offset >= prefix && offset - prefix <= buffer->size - length) {
                contained = true;
                break;
            }
        }
        if (!contained) return {};
    }
    return {ten ? 10 : 8, bytes, planar, total};
}

// P010 stores its ten significant bits at the top of each 16-bit word.
// Unaligned loads are required for cropped decodes. Never read the write-
// combined upload heap or write outside the texture's visible row bytes.
inline void WriteSoftware420(const AVFrame& src, const Software420Layout layout,
                             uint8_t* y, const std::size_t yPitch,
                             uint8_t* uv, const std::size_t uvPitch) noexcept {
    const auto row = [&](int plane, int index) {
        return src.data[plane] + static_cast<std::ptrdiff_t>(index) * src.linesize[plane];
    };
    const auto load = [](const uint8_t* p) {
        return _mm_loadu_si128(reinterpret_cast<const __m128i*>(p));
    };
    const auto store = [](uint8_t* p, __m128i value) {
        _mm_storeu_si128(reinterpret_cast<__m128i*>(p), value);
    };
    const auto writeTen = [](uint8_t* dst, const uint8_t* p) {
        const auto sample = static_cast<uint16_t>((p[0] | (p[1] << 8)) << 6);
        std::memcpy(dst, &sample, sizeof(sample));
    };
    for (int i = 0; i < src.height; ++i) {
        const auto* in = row(0, i);
        auto* dst = y + i * yPitch;
        if (!layout.planar || layout.bitDepth == 8) {
            std::memcpy(dst, in, layout.rowBytes);
            continue;
        }
        int x = 0;
        for (; x <= src.width - 8; x += 8) store(dst + 2*x, _mm_slli_epi16(load(in + 2*x), 6));
        for (; x < src.width; ++x) writeTen(dst + 2*x, in + 2*x);
    }
    const int pairs = src.width / 2;
    for (int i = 0; i < src.height / 2; ++i) {
        const auto* u = row(1, i);
        auto* dst = uv + i * uvPitch;
        if (!layout.planar) {
            std::memcpy(dst, u, layout.rowBytes);
            continue;
        }
        const auto* v = row(2, i);
        int x = 0;
        if (layout.bitDepth == 8) {
            for (; x <= pairs - 16; x += 16) {
                const auto a = load(u + x), b = load(v + x);
                store(dst + 2*x, _mm_unpacklo_epi8(a, b));
                store(dst + 2*x + 16, _mm_unpackhi_epi8(a, b));
            }
            for (; x < pairs; ++x) {
                dst[2*x] = u[x];
                dst[2*x + 1] = v[x];
            }
        } else {
            for (; x <= pairs - 8; x += 8) {
                const auto a = _mm_slli_epi16(load(u + 2*x), 6);
                const auto b = _mm_slli_epi16(load(v + 2*x), 6);
                store(dst + 4*x, _mm_unpacklo_epi16(a, b));
                store(dst + 4*x + 16, _mm_unpackhi_epi16(a, b));
            }
            for (; x < pairs; ++x) {
                writeTen(dst + 4*x, u + 2*x);
                writeTen(dst + 4*x + 2, v + 2*x);
            }
        }
    }
}

}  // namespace anvil::app
