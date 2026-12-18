#pragma once

extern "C" {
#include <libavcodec/bsf.h>
#include <libavutil/opt.h>
}

namespace anvil::app {

// FFmpeg dovi_split is stateless and produces at most one access unit per
// input. Retain the original packet until the BL filter has succeeded so a
// missing EL or a malformed sample cannot take down basic HEVC playback.
class DoviPacketSplitter {
public:
    DoviPacketSplitter() = default;
    DoviPacketSplitter(const DoviPacketSplitter&) = delete;
    DoviPacketSplitter& operator=(const DoviPacketSplitter&) = delete;
    ~DoviPacketSplitter() {
        av_bsf_free(&base_);
        av_bsf_free(&enhancement_);
        av_packet_free(&scratch_);
        av_packet_free(&layer_);
    }

    bool Open(const AVCodecParameters* parameters, AVRational timeBase) {
        const auto* filter = av_bsf_get_by_name("dovi_split");
        if (!filter || !parameters || parameters->codec_id != AV_CODEC_ID_HEVC || base_) return false;
        auto initialize = [&](AVBSFContext** ctx, const char* mode) {
            if (av_bsf_alloc(filter, ctx) < 0) return false;
            (*ctx)->time_base_in = timeBase;
            return avcodec_parameters_copy((*ctx)->par_in, parameters) >= 0 &&
                   av_opt_set((*ctx)->priv_data, "mode", mode, 0) >= 0 &&
                   av_bsf_init(*ctx) >= 0 &&
                   av_cmp_q((*ctx)->time_base_out, timeBase) == 0;
        };
        scratch_ = av_packet_alloc();
        layer_ = av_packet_alloc();
        return scratch_ && layer_ && initialize(&base_, "bl_rpu") && initialize(&enhancement_, "el");
    }

    const AVCodecParameters* BaseParameters() const { return base_->par_out; }
    const AVCodecParameters* EnhancementParameters() const { return enhancement_->par_out; }
    const AVPacket* EnhancementPacket() const { return layer_->size ? layer_ : nullptr; }

    void Flush() {
        if (base_) av_bsf_flush(base_);
        if (enhancement_) av_bsf_flush(enhancement_);
        if (scratch_) av_packet_unref(scratch_);
        if (layer_) av_packet_unref(layer_);
    }

    int Split(AVPacket* packet) {
        av_packet_unref(layer_);
        auto filter = [&](AVBSFContext* ctx, AVPacket* output) {
            av_packet_unref(scratch_);
            int result = av_packet_ref(scratch_, packet);
            if (result >= 0) result = av_bsf_send_packet(ctx, scratch_);
            if (result >= 0) result = av_bsf_receive_packet(ctx, output);
            return result;
        };
        const int el = filter(enhancement_, layer_);
        // EAGAIN means that this packet contained no NALs of that layer.
        if (el < 0 && el != AVERROR(EAGAIN)) {
            Flush();
            return el;
        }
        const int bl = filter(base_, scratch_);
        if (bl >= 0) {
            av_packet_unref(packet);
            av_packet_move_ref(packet, scratch_);
        } else if (bl == AVERROR(EAGAIN)) {
            av_packet_unref(packet);
        } else {
            Flush();
            return bl;
        }
        return 0;
    }

private:
    AVBSFContext* base_ = nullptr;
    AVBSFContext* enhancement_ = nullptr;
    AVPacket* scratch_ = nullptr;
    AVPacket* layer_ = nullptr;
};

}  // namespace anvil::app
