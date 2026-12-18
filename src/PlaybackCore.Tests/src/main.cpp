#include <winsock2.h>
#include <ws2tcpip.h>
#include <roapi.h>
#include <d3d11.h>
#include <d3dcompiler.h>
#include <wrl/client.h>

#include "AnvilPlayer/Playback/PlayerController.h"
#include "AnvilPlayer/Playback/PlaybackPlan.h"
#include "AnvilPlayer/App/color_metadata_util.h"
#include "AnvilPlayer/App/app_update.h"
#include "AnvilPlayer/App/display_hdr.h"
#include "AnvilPlayer/App/dovi_packet_splitter.h"
#include "AnvilPlayer/App/d3d12_dolby_vision.h"
#include "AnvilPlayer/App/hdr10plus_mapping.h"
#include "AnvilPlayer/App/emby_report_relay.h"
#include "AnvilPlayer/App/frame_interpolation_policy.h"
#include "AnvilPlayer/App/playback_timing_math.h"
#include "AnvilPlayer/App/software_yuv_upload_layout.h"
#include "AnvilPlayer/App/software_yuv_frame.h"
#include "AnvilPlayer/App/yuv_sampling.h"
#include "AnvilPlayer/App/subtitle_band.h"
#include "AnvilPlayer/App/ui_animation_math.h"
#include "AnvilPlayer/App/video_texture_sampling_math.h"

extern "C" {
#include <libavutil/frame.h>
#include <libavutil/dovi_meta.h>
#include <libavutil/hdr_dynamic_metadata.h>
}

#include <algorithm>
#include <atomic>
#include <cassert>
#include <cmath>
#include <chrono>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <future>
#include <iostream>
#include <process.h>
#include <thread>
#include <vector>

using anvil::playback::PlaybackState;
using anvil::playback::PlayerController;
using anvil::playback::InMemoryLogSink;
using anvil::playback::LogLevel;

namespace {

void TestAppUpdates() {
    using namespace anvil::app;
    assert(IsNewerStableVersion(L"1.10.0", L"1.9.9"));
    assert(!IsNewerStableVersion(L"1.10.0", L"1.10.0"));
    assert(!IsNewerStableVersion(L"1.10.0", L"2.0.0"));
    for (auto bad : {L"1.2", L"1..3", L"1.2.0-preview.3", L"1.02.0", L"1.2.3.4", L"65536.0.0"}) {
        assert(!IsNewerStableVersion(bad, L"1.0.0"));
    }

    const auto hr = RoInitialize(RO_INIT_MULTITHREADED);
    assert(SUCCEEDED(hr));
    const std::string json = R"({
        "tag_name":"v1.10.0","draft":false,"prerelease":false,
        "assets":[{"state":"uploaded","name":"AnvilPlayer-1.10.0-x64-Setup.exe","size":3,
        "browser_download_url":"https://github.com/spideytznn/anvil-player/releases/download/v1.10.0/AnvilPlayer-1.10.0-x64-Setup.exe",
        "digest":"sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"}]})";
    const auto asset = ParseUpdateRelease(json, L"1.9.9");
    assert(asset && asset->version == L"1.10.0" && asset->bytes == 3);
    assert(!ParseUpdateRelease(json, L"1.10.0"));
    assert(!ParseUpdateRelease(R"({"draft":false,"prerelease":true})", L"1.0.0"));
    assert(!ParseUpdateRelease(R"({"draft":true})", L"1.0.0"));
    for (std::string key : {"github.com", "sha256", "uploaded", "x64-Setup", "v1.10.0"}) {
        auto invalid = json;
        invalid.replace(invalid.find(key), key.size(), "invalid");
        bool rejected = false;
        try {
            ParseUpdateRelease(invalid, L"1.9.9");
        } catch (...) {
            rejected = true;
        }
        assert(rejected);
    }
    if (SUCCEEDED(hr)) RoUninitialize();

    const auto path = std::filesystem::temp_directory_path() /
        (L"anvil-update-" + std::to_wstring(GetCurrentProcessId()) + L".tmp");
    HANDLE file = CreateFileW(path.c_str(), GENERIC_WRITE | GENERIC_READ, 0, nullptr,
        CREATE_NEW, FILE_FLAG_DELETE_ON_CLOSE, nullptr);
    assert(file != INVALID_HANDLE_VALUE);
    DWORD written = 0;
    const auto ok = WriteFile(file, "abc", 3, &written, nullptr);
    assert(ok && written == 3 && VerifyUpdateHandle(file, *asset));
    auto wrong = *asset;
    wrong.bytes++;
    assert(!VerifyUpdateHandle(file, wrong));
    wrong = *asset;
    wrong.sha256.front() = L'0';
    assert(!VerifyUpdateHandle(file, wrong));
    std::stop_source cancel;
    cancel.request_stop();
    assert(!VerifyUpdateHandle(file, *asset, cancel.get_token()));
    CloseHandle(file);
}

void AssertNear(const float actual, const float expected) {
    assert(std::abs(actual - expected) < 0.000001f);
}

void TestDisplayHdrRestoresEachOriginalAcrossVideos() {
    using namespace anvil::app;
    const DisplayHdrTarget first{{1, 0}, 7};
    const DisplayHdrTarget second{{2, 0}, 7};
    const DisplayHdrTarget unsupported{{1, 0}, 8};
    DisplayHdrSession session;
    const auto confirm = [](DisplayHdrChange& change) {
        change.accepted = true;
        change.confirmed = true;
    };
    int batches = 0;
    session.Match({{first, false, true}, {second, true, true}, {unsupported, false, false},
                   {first, false, true}}, true, [&](auto& changes) {
        ++batches;
        assert(changes.size() == 1 && changes[0].target == first && changes[0].enabled);
        confirm(changes[0]);
    });
    assert(session.Active());
    assert(session.Tracks(first) && session.Tracks(second));
    assert(!session.Tracks(unsupported));
    session.Match({{second, true, true}, {first, true, true}}, true, [](auto&) { assert(false); });
    session.Match({{second, true, true}, {first, true, true}}, false, [&](auto& changes) {
        ++batches;
        assert(changes.size() == 2);
        for (auto& change : changes) {
            assert(!change.enabled);
            confirm(change);
        }
    });
    session.Restore([&](auto& changes) {
        ++batches;
        assert(changes.size() == 2);
        assert(changes[0].target == first && !changes[0].enabled);
        assert(changes[1].target == second && changes[1].enabled);
        for (auto& change : changes) confirm(change);
    });
    assert(!session.Active());
    assert(!session.Tracks(first) && !session.Tracks(second));
    assert(batches == 3);
    session.Restore([](auto&) { assert(false); });
}

void TestDisplayHdrPartialFailureAndRestoreRetry() {
    using namespace anvil::app;
    const DisplayHdrTarget failed{{1, 0}, 1};
    const DisplayHdrTarget delayed{{1, 0}, 2};
    const DisplayHdrTarget matched{{1, 0}, 3};
    const DisplayHdrTarget unchanged{{1, 0}, 4};
    DisplayHdrSession session;
    session.Match({{failed, true, true}, {delayed, true, true},
                   {matched, true, true}, {unchanged, false, true}}, false, [](auto& changes) {
        assert(changes.size() == 3);
        changes[1].accepted = true;
        changes[2].accepted = changes[2].confirmed = true;
    });
    int attempts = 0;
    session.Restore([&](auto& changes) {
        ++attempts;
        assert(changes.size() == 2);
        assert(changes[0].target == delayed && changes[0].enabled);
        assert(changes[1].target == matched && changes[1].enabled);
        changes[1].confirmed = true;
    });
    assert(session.Tracks(delayed) && !session.Tracks(matched) && !session.Tracks(failed));
    session.Restore([&](auto& changes) {
        ++attempts;
        assert(changes.size() == 1 && changes[0].target == delayed && changes[0].enabled);
        changes[0].confirmed = true;
    });
    assert(attempts == 2);
    session.Restore([](auto&) { assert(false); });
}

void TestButtonPressRetargetsWithoutJumping() {
    using namespace std::chrono_literals;
    using namespace anvil::app;
    const auto start = std::chrono::steady_clock::time_point{} + 1s;
    UiMotionValue press{0.0, 0.0, 0.0, start};
    bool done = true;
    UpdateButtonPress(press, start + 25ms, done);
    assert(!done && press.amount > 0.5 && press.amount < 1.0);
    UpdateButtonPress(press, start + 55ms, done);
    assert(!done && press.amount == 1.0);
    UpdateButtonPress(press, start + 110ms, done);
    const double partial = press.amount;
    assert(!done && partial > 0.0 && partial < 1.0);
    press.startAmount = partial;
    press.startedAt = start + 110ms;
    UpdateButtonPress(press, start + 110ms, done);
    assert(!done && press.amount == partial);
    UpdateButtonPress(press, start + 330ms, done);
    assert(done && press.amount == 0.0);
}

void TestSubtitleMenuContentTiming() {
    using namespace std::chrono_literals;
    using anvil::app::SubtitleContentAmount;
    assert(SubtitleContentAmount(0ms, true, 0.0) == 0.0);
    assert(SubtitleContentAmount(258ms, true, 0.0) == 0.0);
    const double opening = SubtitleContentAmount(310ms, true, 0.0);
    assert(opening > 0.0 && opening < 1.0);
    assert(SubtitleContentAmount(560ms, true, 0.0) < 1.0);
    assert(SubtitleContentAmount(610ms, true, 0.0) == 1.0);
    assert(SubtitleContentAmount(0ms, false, opening) == opening);
    assert(SubtitleContentAmount(80ms, false, opening) < opening);
    assert(SubtitleContentAmount(160ms, false, 1.0) == 0.0);
    assert(SubtitleContentAmount(260ms, false, 1.0) == 0.0);
}

void TestEmbyReportRelaySurvivesLostDeliveryUntilMatchingAck() {
    anvil::app::EmbyReportRelayState relay;
    relay.Queue(L"report-a", L"{\"id\":\"report-a\"}");

    assert(relay.HasPending());
    assert(relay.ReportId() == L"report-a");
    assert(relay.ReportJson() == L"{\"id\":\"report-a\"}");
    for (int attempt = 1; attempt <= 100; ++attempt) {
        assert(relay.NoteDeliveryAttempt() == attempt);
    }
    // Exhausting a delivery window must not discard a report: the player can
    // request it again after a cold start or WebView recreation.
    assert(relay.HasPending());
    relay.RestartDelivery();
    assert(relay.DeliveryAttempts() == 0);

    assert(!relay.Acknowledge(L""));
    assert(!relay.Acknowledge(L"report-b"));
    assert(relay.HasPending());
    assert(relay.Acknowledge(L"report-a"));
    assert(!relay.HasPending());

    // A newer playback supersedes the native pending copy, and a late ACK for
    // the previous playback must never consume the new report.
    relay.Queue(L"report-a", L"{\"id\":\"report-a\"}");
    relay.Queue(L"report-b", L"{\"id\":\"report-b\"}");
    assert(!relay.Acknowledge(L"report-a"));
    assert(relay.HasPending());
    assert(relay.ReportId() == L"report-b");
    assert(relay.Acknowledge(L"report-b"));
    assert(!relay.HasPending());
}

void TestSubtitleBandKeepsOutlineInsideSurface() {
    using anvil::app::BuildSubtitleBand;
    const auto oneLine = BuildSubtitleBand(2160, 1982.5f, 54.5f);
    assert(oneLine.top == 1978 && oneLine.height == 128);
    const auto multiLine = BuildSubtitleBand(2160, 1890.5f, 142.5f);
    assert(multiLine.height == 256 && multiLine.top + multiLine.height <= 2160);
    const auto bottom = BuildSubtitleBand(1080, 1070.0f, 40.0f);
    assert(bottom.top + bottom.height == 1080);
    const auto top = BuildSubtitleBand(64, -10.0f, 60.0f);
    assert(top.top == 0 && top.height == 64);
    assert(BuildSubtitleBand(0, 0.0f, 0.0f).height == 0);
}

void TestVideoTextureSamplingRegion() {
    const auto padded = anvil::app::BuildVideoTextureSamplingRegion(3832, 1592, 3840, 1664);
    assert(padded.valid);
    assert(padded.visibleWidth == 3832);
    assert(padded.visibleHeight == 1592);
    AssertNear(padded.uvRect.left, 0.0f);
    AssertNear(padded.uvRect.top, 0.0f);
    AssertNear(padded.uvRect.right, 3832.0f / 3840.0f);
    AssertNear(padded.uvRect.bottom, 1592.0f / 1664.0f);

    const auto exact = anvil::app::BuildVideoTextureSamplingRegion(3840, 2160, 3840, 2160);
    assert(exact.valid);
    AssertNear(exact.uvRect.left, 0.0f);
    AssertNear(exact.uvRect.top, 0.0f);
    AssertNear(exact.uvRect.right, 1.0f);
    AssertNear(exact.uvRect.bottom, 1.0f);

    const auto cropped = anvil::app::BuildVideoTextureSamplingRegion(
        3824, 2148, 3840, 2176, 8, 4);
    assert(cropped.valid);
    assert(cropped.visibleWidth == 3816);
    assert(cropped.visibleHeight == 2144);
    AssertNear(cropped.uvRect.left, 8.0f / 3840.0f);
    AssertNear(cropped.uvRect.top, 4.0f / 2176.0f);
    AssertNear(cropped.uvRect.right, 3824.0f / 3840.0f);
    AssertNear(cropped.uvRect.bottom, 2148.0f / 2176.0f);

    assert(!anvil::app::BuildVideoTextureSamplingRegion(3840, 2160, 3839, 2160).valid);
    assert(!anvil::app::BuildVideoTextureSamplingRegion(0, 2160, 3840, 2160).valid);
    assert(!anvil::app::BuildVideoTextureSamplingRegion(3840, 2160, 3840, 2160, -1, 0).valid);
}

void TestSoftware420Upload() {
    using namespace anvil::app;
    // Non-vector-aligned tail, FFmpeg padding and bottom-up presentation.
    for (const auto format : {AV_PIX_FMT_YUV420P, AV_PIX_FMT_YUV420P10LE,
                              AV_PIX_FMT_NV12, AV_PIX_FMT_P010LE}) {
        AVFrame* frame = av_frame_alloc();
        assert(frame);
        frame->format = format;
        frame->width = 38;
        frame->height = 6;
        const int result = av_frame_get_buffer(frame, 64);
        assert(result == 0);
        const auto layout = InspectSoftware420(*frame);
        const bool ten = format == AV_PIX_FMT_P010LE || format == AV_PIX_FMT_YUV420P10LE;
        const bool planar = format == AV_PIX_FMT_YUV420P || format == AV_PIX_FMT_YUV420P10LE;
        const int bytes = ten ? 2 : 1;
        assert(layout.planar == planar && layout.bitDepth == (ten ? 10 : 8));
        assert(layout.rowBytes == frame->width * bytes && layout.retainedBytes >= 38u * 9 * bytes);
        const auto code = [ten](int plane, int row, int x) {
            return (plane * 303 + row * 79 + x * 17) & (ten ? 1023 : 255);
        };
        for (int plane = 0; plane < 3; ++plane) {
            const int index = planar ? plane : std::min(plane, 1);
            for (int row = 0; row < (plane ? 3 : 6); ++row) {
                for (int x = 0; x < (plane ? 19 : 38); ++x) {
                    const int column = planar || !plane ? x : 2 * x + plane - 1;
                    auto* p = frame->data[index] + row * frame->linesize[index] + column * bytes;
                    const int value = code(plane, row, x) << (format == AV_PIX_FMT_P010LE ? 6 : 0);
                    p[0] = static_cast<uint8_t>(value);
                    if (ten) p[1] = static_cast<uint8_t>(value >> 8);
                }
            }
        }
        for (int index = 0; index < (planar ? 3 : 2); ++index) {
            frame->data[index] += (index ? 2 : 5) * frame->linesize[index];
            frame->linesize[index] *= -1;
        }
        assert(InspectSoftware420(*frame).bitDepth == layout.bitDepth);
        constexpr int pitch = 96;
        std::vector<uint8_t> upload(pitch * 9, 0xa5);
        WriteSoftware420(*frame, layout, upload.data(), pitch, upload.data() + 6 * pitch, pitch);
        for (int row = 0; row < 9; ++row) {
            const auto* p = upload.data() + pitch * row;
            for (int x = 0; x < 38; ++x) {
                const int expected = row < 6 ? code(0, 5 - row, x) : code(1 + x % 2, 8 - row, x / 2);
                const int packed = ten ? p[2*x] | (p[2*x+1] << 8) : p[x];
                assert(packed == (ten ? expected << 6 : expected));
            }
            for (int x = layout.rowBytes; x < pitch; ++x) assert(p[x] == 0xa5);
        }
        frame->crop_right = 1;
        assert(!InspectSoftware420(*frame).bitDepth);
        frame->crop_right = 0;
        frame->linesize[1] = 1;
        assert(!InspectSoftware420(*frame).bitDepth);
        frame->linesize[1] = -100000;
        assert(!InspectSoftware420(*frame).bitDepth);
        av_frame_free(&frame);
    }
}

void TestYuvChromaSiting() {
    float sampling[4]{};
    anvil::app::FillYuvSampling(sampling, 1920, 1088, AVCHROMA_LOC_CENTER);
    AssertNear(sampling[2], 0.0f);
    AssertNear(sampling[3], 0.0f);
    anvil::app::FillYuvSampling(sampling, 1920, 1088, AVCHROMA_LOC_LEFT);
    AssertNear(sampling[2], 0.5f / 1920);
    AssertNear(sampling[3], 0.0f);
    anvil::app::FillYuvSampling(sampling, 1920, 1088, AVCHROMA_LOC_TOPLEFT);
    AssertNear(sampling[3], 0.5f / 1088);
    anvil::app::FillYuvSampling(sampling, 1920, 1088, AVCHROMA_LOC_BOTTOM);
    AssertNear(sampling[2], 0.0f);
    AssertNear(sampling[3], -0.5f / 1088);
}

void TestDoviDisplayTrimTargets() {
    using namespace anvil::app;
    auto meta = std::make_shared<anvil::playback::DolbyVisionFrameMetadata>();
    meta->valid = true;
    meta->dmLevel8Present = true;
    meta->dmLevel8Count = 5;
    meta->level8[0].target = 49;
    meta->level8[1].target = 28;
    meta->level8[1].slope = 2160;
    meta->level8[2].target = 27;
    meta->level8[3].target = 1;
    meta->level8[4].target = 255;
    meta->dmLevel2Present = true;
    meta->dmLevel2Count = 1;
    const auto sdr = SelectDoviDisplayTrim(meta.get(), 100);
    assert(sdr.targetIndex == 1 && !sdr.enabled);
    const auto hdr = SelectDoviDisplayTrim(meta.get(), 620);
    assert(hdr.targetIndex == 28 && hdr.enabled && hdr.slope > 1);
    assert(SelectDoviDisplayTrim(meta.get(), 1000).targetIndex == 49);
    meta->dmLevel10Count = 1;
    meta->level10[0] = {255, 2540, 0, 2}; // ~300 nits
    meta->level8[4].midContrast = 2200;
    std::swap(meta->level8[0], meta->level8[4]);
    const auto custom = SelectDoviDisplayTrim(meta.get(), 300);
    assert(custom.targetIndex == 255 && custom.midContrast > 0);
    assert(SelectDoviDisplayTrim(meta.get(), 600).targetIndex == 28);
    NativeVideoFrame mel;
    mel.enhancementDovi = meta;
    DoviShaderConstantsPair dc{};
    FillDoviShaderConstants(dc, 0, mel, 100);
    FillDoviShaderConstants(dc, 1, mel, 600);
    assert(dc.signalMeta[0][0] == 1 && dc.composerMeta[0][0] == 0);
    assert(dc.trimA[0][0] == 0 && dc.trimA[1][0] == 1);
    meta->dmLevel8Count = 1;
    meta->level8[0].target = 42;
    assert(SelectDoviDisplayTrim(meta.get(), 100).source == DoviDisplayTrimSource::Level2);
}

anvil::app::DoviShaderConstantsPair TestDoviNativeFallback() {
    using namespace anvil::app;
    using namespace anvil::playback;
    VideoSettings settings;
    settings.autoDisplayFormat = true;
    settings.dolbyVisionSystemPipelineExperimental = true;
    assert(DefaultNativeDoviTrims(settings, true));
    assert(!DefaultNativeDoviTrims(settings, false));
    NativeVideoFrame frame;
    frame.width = 3840;
    frame.height = 2160;
    auto meta = std::make_shared<DolbyVisionFrameMetadata>();
    frame.dovi = meta;
    meta->valid = meta->dmLevel3Present = meta->dmLevel5Present = meta->dmLevel8Present = true;
    meta->dmLevel8Count = 1;
    meta->level8[0].target = 1;
    meta->dmLevel3MinPqOffset = meta->dmLevel3MaxPqOffset = 2048;
    meta->dmLevel3AvgPqOffset = 1195;
    meta->profile = 5;
    meta->dmLevel5TopOffset = meta->dmLevel5BottomOffset = 280;
    DoviShaderConstantsPair dc{};
    FillDoviRgbConstants(dc, 0, frame, 604, DefaultNativeDoviTrims(settings, true),
                         {0.0f, 0.1f, 1.0f, 0.9f});
    assert(std::abs(dc.trimC[0][3] - (0.1f + 0.8f * 280 / 2160)) < 0.00001f);
    assert(dc.trimA[0][0] == 1 && dc.trimB[0][3] < 0);
    meta->profile = 8;
    meta->dmLevel3AvgPqOffset = 2910;
    meta->dmLevel5TopOffset = meta->dmLevel5BottomOffset = 0;
    meta->dmLevel5LeftOffset = meta->dmLevel5RightOffset = 280;
    FillDoviRgbConstants(dc, 1, frame, 604, DefaultNativeDoviTrims(settings, true));
    assert(dc.trimA[1][0] == 1 && dc.trimB[1][3] > 0);
    auto probe = dc;
    meta->level8[0].slope = 3072;
    FillDoviRgbConstants(probe, 0, frame, 604, true);
    assert(probe.trimA[0][1] > 1 && probe.trimC[0][3] == 0);
    FillDoviRgbConstants(probe, 0, frame, 604, false);
    assert(probe.trimA[0][0] == 0 && probe.trimC[0][2] > 0);
    meta->profile = 7;
    FillDoviRgbConstants(probe, 0, frame, 604, true);
    assert(probe.signalMeta[0][0] == 0);
    settings.dolbyVision = DolbyVisionMode::Off;
    assert(!DefaultNativeDoviTrims(settings, true));
    return dc;
}

void TestYuvShaderConversion() {
    // WARP makes the shader regression deterministic on machines without a
    // discrete GPU. Use the exact shader source used by graphics and compute.
    using Microsoft::WRL::ComPtr;
    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11DeviceContext> context;
    const auto check = [](HRESULT result) {
        if (FAILED(result)) {
            std::cerr << "YUV shader test failed, HRESULT = " << result << '\n';
            std::abort();
        }
    };
    check(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_WARP, nullptr, 0, nullptr, 0,
                            D3D11_SDK_VERSION, &device, nullptr, &context));
    const std::string shader = std::string(anvil::app::kYuvSamplingHlsl) +
        std::string(anvil::app::D3D12DolbyVisionHlsl()) + R"(
RWBuffer<float4> results : register(u0);
Texture2DArray<float> luma : register(t0);
Texture2DArray<float2> chroma : register(t1);
SamplerState clampLinear : register(s0);
[numthreads(1,1,1)]
void main() {
    uint4 nv12 = uint4(1,0,1,0);
    uint4 wide = uint4(1,0,1,1);
    results[0] = float4(yuv_to_rgb(16.0/255, 128.0/255, nv12), 1);
    results[1] = float4(yuv_to_rgb(235.0/255, 128.0/255, nv12), 1);
    results[2] = float4(yuv_to_rgb(4096.0/65535, 32768.0/65535, wide), 1);
    results[3] = float4(yuv_to_rgb(60160.0/65535, 32768.0/65535, wide), 1);
    results[4] = float4(yuv_to_rgb(32128.0/65535, 32768.0/65535, wide), 1);
    wide.y = 1;
    results[5] = float4(yuv_to_rgb(65472.0/65535, 32768.0/65535, wide), 1);
    wide.y = 3;
    results[6] = float4(yuv_to_rgb(1, 32768.0/65535, wide), 1);
    float4 visible = float4(0,0,0.5,1);
    float4 sampling = float4(1.0/8,1.0/4,0,0);
    results[7] = float4(sample_yuv420(luma, chroma, clampLinear, float2(0.25,0.5),
                                      visible, sampling, float2(0.5,1), nv12), 1);
    results[8] = float4(sample_yuv420(luma, chroma, clampLinear, float2(0.499,0.25),
                                      visible, sampling, float2(0.01,0.01), nv12), 1);
    float3 weights = float3(0.2126,0.7152,0.0722);
    results[9] = float4(dovi_gamut(float3(50,50,50),weights,100),1);
    float3 test = float3(155,45,-25);
    float3 compressed = dovi_gamut(test,weights,100);
    results[10] = float4(dot(compressed-test,weights),
                         any(compressed<0) ? 1 : 0,any(compressed>100) ? 1 : 0,1);
    float3 gray = float3(100,100,100);
    results[11] = float4(dovi_apply_display_trim(0,gray,604).r < 99 ? 1 : 0,
                         dovi_apply_display_trim(1,gray,604).r > 101 ? 1 : 0,
                         dovi_outside_active_area(0,float2(0.5,0.15)) ? 1 : 0,1);
    results[12] = float4(dovi_outside_active_area(1,float2(0.04,0.5)) ? 1 : 0,
                         dovi_outside_active_area(1,float2(0.5,0.15)) ? 0 : 1,
                         dovi_outside_active_area(0,float2(0.04,0.5)) ? 0 : 1,1);
})";
    ComPtr<ID3DBlob> compiled;
    check(D3DCompile(shader.data(), shader.size(), nullptr, nullptr, nullptr, "main",
                     "cs_5_0", D3DCOMPILE_OPTIMIZATION_LEVEL3, 0, &compiled, nullptr));
    ComPtr<ID3D11ComputeShader> compute;
    check(device->CreateComputeShader(compiled->GetBufferPointer(), compiled->GetBufferSize(),
                                      nullptr, &compute));
    context->CSSetShader(compute.Get(), nullptr, 0);
    const auto endpoints = TestDoviNativeFallback();
    D3D11_BUFFER_DESC constants{};
    constants.ByteWidth = sizeof(endpoints);
    constants.Usage = D3D11_USAGE_IMMUTABLE;
    constants.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
    D3D11_SUBRESOURCE_DATA initial{&endpoints, 0, 0};
    ComPtr<ID3D11Buffer> trims;
    check(device->CreateBuffer(&constants, &initial, &trims));
    context->CSSetConstantBuffers(1, 1, trims.GetAddressOf());
    constexpr float expected[]{0, 1, 0, 1, 0.5f, 1, 1, 0.5f, 1, 50, 0, 1, 1};
    D3D11_BUFFER_DESC buffer{};
    buffer.ByteWidth = sizeof(expected) * 4;
    buffer.BindFlags = D3D11_BIND_UNORDERED_ACCESS;
    ComPtr<ID3D11Buffer> output, readback;
    check(device->CreateBuffer(&buffer, nullptr, &output));
    buffer.Usage = D3D11_USAGE_STAGING;
    buffer.BindFlags = 0;
    buffer.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    check(device->CreateBuffer(&buffer, nullptr, &readback));
    D3D11_UNORDERED_ACCESS_VIEW_DESC view{};
    view.ViewDimension = D3D11_UAV_DIMENSION_BUFFER;
    view.Format = DXGI_FORMAT_R32G32B32A32_FLOAT;
    view.Buffer.NumElements = static_cast<UINT>(std::size(expected));
    ComPtr<ID3D11UnorderedAccessView> destination;
    check(device->CreateUnorderedAccessView(output.Get(), &view, &destination));
    context->CSSetUnorderedAccessViews(0, 1, destination.GetAddressOf(), nullptr);

    // Each row is white, black, black, white, then four padding pixels.
    // A single bilinear fetch would miss both white columns at 4:1.
    for (UINT plane = 0; plane < 2; ++plane) {
        uint8_t bytes[32]{};
        for (UINT i = 0; i < 32; ++i) {
            bytes[i] = plane ? (i % 8 < 4 ? 128 : 0) : (i % 8 == 0 || i % 8 == 3 ? 235 : 16);
        }
        D3D11_TEXTURE2D_DESC desc{};
        desc.Width = 8u >> plane;
        desc.Height = 4u >> plane;
        desc.ArraySize = desc.MipLevels = desc.SampleDesc.Count = 1;
        desc.Format = plane ? DXGI_FORMAT_R8G8_UNORM : DXGI_FORMAT_R8_UNORM;
        desc.BindFlags = D3D11_BIND_SHADER_RESOURCE;
        const D3D11_SUBRESOURCE_DATA init{bytes, 8, 0};
        ComPtr<ID3D11Texture2D> texture;
        check(device->CreateTexture2D(&desc, &init, &texture));
        D3D11_SHADER_RESOURCE_VIEW_DESC srv{};
        srv.ViewDimension = D3D11_SRV_DIMENSION_TEXTURE2DARRAY;
        srv.Texture2DArray.ArraySize = srv.Texture2DArray.MipLevels = 1;
        srv.Format = desc.Format;
        ComPtr<ID3D11ShaderResourceView> source;
        check(device->CreateShaderResourceView(texture.Get(), &srv, &source));
        context->CSSetShaderResources(plane, 1, source.GetAddressOf());
    }
    D3D11_SAMPLER_DESC samplerDesc{};
    samplerDesc.Filter = D3D11_FILTER_MIN_MAG_LINEAR_MIP_POINT;
    samplerDesc.AddressU = samplerDesc.AddressV = samplerDesc.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
    samplerDesc.MaxLOD = D3D11_FLOAT32_MAX;
    ComPtr<ID3D11SamplerState> sampler;
    check(device->CreateSamplerState(&samplerDesc, &sampler));
    context->CSSetSamplers(0, 1, sampler.GetAddressOf());
    context->Dispatch(1, 1, 1);
    context->CopyResource(readback.Get(), output.Get());
    D3D11_MAPPED_SUBRESOURCE mapping{};
    check(context->Map(readback.Get(), 0, D3D11_MAP_READ, 0, &mapping));
    const auto* pixels = static_cast<const float*>(mapping.pData);
    for (std::size_t i = 0; i < std::size(expected); ++i) {
        for (int channel = 0; channel < 3; ++channel) {
            assert(std::abs(pixels[4 * i + channel] - expected[i]) < 0.0001f);
        }
    }
    context->Unmap(readback.Get(), 0);
}

void TestSoftwareYuvUploadLayoutContract() {
    using anvil::app::BuildSoftwareYuvUploadLayout;
    using anvil::app::SoftwareYuvTextureFormat;

    const auto nv12 = BuildSoftwareYuvUploadLayout(4, 2, 4, 4, 8, 12);
    assert(nv12.valid);
    assert(nv12.format == SoftwareYuvTextureFormat::Nv12);
    assert(nv12.lumaOffset == 0);
    assert(nv12.chromaOffset == 8);
    assert(nv12.lumaRowBytes == 4);
    assert(nv12.chromaRowBytes == 4);
    assert(nv12.lumaRows == 2);
    assert(nv12.chromaRows == 1);

    const auto paddedP010 = BuildSoftwareYuvUploadLayout(4, 2, 12, 12, 10, 36);
    assert(paddedP010.valid);
    assert(paddedP010.format == SoftwareYuvTextureFormat::P010);
    assert(paddedP010.chromaOffset == 24);
    assert(paddedP010.lumaRowBytes == 8);
    assert(paddedP010.chromaRowBytes == 8);

    assert(!BuildSoftwareYuvUploadLayout(3, 2, 6, 6, 10, 18).valid);
    assert(!BuildSoftwareYuvUploadLayout(4, 3, 8, 8, 10, 40).valid);
    assert(!BuildSoftwareYuvUploadLayout(4, 2, 7, 8, 10, 24).valid);
    assert(!BuildSoftwareYuvUploadLayout(4, 2, 8, 7, 10, 24).valid);
    assert(!BuildSoftwareYuvUploadLayout(4, 2, 8, 8, 12, 24).valid);
    assert(!BuildSoftwareYuvUploadLayout(4, 2, 8, 8, 10, 23).valid);
}

void TestWasapiEndpointClockMath() {
    using namespace std::chrono_literals;

    const auto normal = anvil::app::EndpointClockMediaPosition(
        5s, 100, 144100, 48000, 1.0);
    assert(normal == 8s);

    const auto doubleRate = anvil::app::EndpointClockMediaPosition(
        5s, 100, 144100, 48000, 2.0);
    assert(doubleRate == 11s);
    assert(anvil::app::EndpointClockMediaPosition(5s, 100, 100, 48000, 1.0) == 5s);
    assert(anvil::app::EndpointClockMediaPosition(5s, 100, 200, 0, 1.0) == 5s);
}

void TestNetworkRebufferPolicyHysteresis() {
    using anvil::app::EvaluateNetworkRebuffer;
    using anvil::app::NetworkRebufferPolicyInput;
    using anvil::app::NetworkRebufferTransition;
    using namespace std::chrono_literals;

    NetworkRebufferPolicyInput input;
    input.networkSource = true;
    input.renderedFrames = 12;
    assert(EvaluateNetworkRebuffer(input) == NetworkRebufferTransition::Enter);

    input.buffering = true;
    input.decodedFrameDepth = 1;
    assert(EvaluateNetworkRebuffer(input) == NetworkRebufferTransition::Hold);

    input.decodedFrameDepth = 2;
    input.packetDepth = 5;
    input.readAheadDuration = 1000ms;
    assert(EvaluateNetworkRebuffer(input) == NetworkRebufferTransition::Exit);

    input.readAheadDuration = 0ms;
    input.packetDepth = 0;
    input.decodedFrameDepth = 1;
    input.decodedFrameCapacity = 1;
    assert(EvaluateNetworkRebuffer(input) == NetworkRebufferTransition::Exit);

    input.decodedFrameDepth = 0;
    input.paused = true;
    assert(EvaluateNetworkRebuffer(input) == NetworkRebufferTransition::Exit);

    input = {};
    input.renderedFrames = 12;
    assert(EvaluateNetworkRebuffer(input) == NetworkRebufferTransition::None);
}

void TestFixed2xInterpolationRespectsRefreshCeiling() {
    using anvil::app::Fixed2xInterpolationMultiplier;

    assert(Fixed2xInterpolationMultiplier(24.0, 48.0) == 2);
    assert(Fixed2xInterpolationMultiplier(24000.0 / 1001.0,
                                          48000.0 / 1001.0) == 2);
    assert(Fixed2xInterpolationMultiplier(30000.0 / 1001.0,
                                          60000.0 / 1001.0) == 2);
    assert(Fixed2xInterpolationMultiplier(30.0, 60000.0 / 1001.0) == 1);
    assert(Fixed2xInterpolationMultiplier(60.0, 120.0) == 2);
    assert(Fixed2xInterpolationMultiplier(60.0, 60.0) == 1);
    assert(Fixed2xInterpolationMultiplier(0.0, 120.0) == 1);
}

void TestInterpolationTensorExtentUsesConfigurableResolutionCap() {
    using anvil::app::SelectCappedInterpolationExtent;

    const auto uhd = SelectCappedInterpolationExtent(3840, 2160, 1080);
    assert(uhd.width == 1920 && uhd.height == 1088);
    const auto fullHd = SelectCappedInterpolationExtent(1920, 1080, 1080);
    assert(fullHd.width == 1920 && fullHd.height == 1088);
    const auto hd = SelectCappedInterpolationExtent(1280, 720, 1080);
    assert(hd.width == 1280 && hd.height == 736);
    const auto sd = SelectCappedInterpolationExtent(854, 480, 1080);
    assert(sd.width == 864 && sd.height == 480);
    const auto ultrawide = SelectCappedInterpolationExtent(2560, 1080, 1080);
    assert(ultrawide.width == 1920 && ultrawide.height == 800);
    const auto portrait = SelectCappedInterpolationExtent(1080, 1920, 1080);
    assert(portrait.width == 608 && portrait.height == 1088);
    assert(SelectCappedInterpolationExtent(0, 1080, 1080).width == 0);

    const auto uhdAt1440p =
        SelectCappedInterpolationExtent(3840, 2160, 1440);
    assert(uhdAt1440p.width == 2560 && uhdAt1440p.height == 1440);
    const auto qhdAt1440p =
        SelectCappedInterpolationExtent(2560, 1440, 1440);
    assert(qhdAt1440p.width == 2560 && qhdAt1440p.height == 1440);
    const auto uhdAt2160p =
        SelectCappedInterpolationExtent(3840, 2160, 2160);
    assert(uhdAt2160p.width == 3840 && uhdAt2160p.height == 2176);

    // Persisted or bridged values are bounded to the supported UI range.
    assert(SelectCappedInterpolationExtent(3840, 2160, 720).width == 1920);
    assert(SelectCappedInterpolationExtent(7680, 4320, 4320).width == 3840);
}

void TestInterpolationEndpointsExcludePresentationOverlays() {
    anvil::app::NativeVideoFrame frame;
    frame.subtitleText = L"presentation only";
    frame.subtitleBitmaps.emplace_back();
    frame.subtitlesPrepared = true;
    frame.color.transfer = anvil::playback::VideoTransferCharacteristic::Srgb;
    auto endpointDovi =
        std::make_shared<anvil::playback::DolbyVisionFrameMetadata>();
    endpointDovi->valid = true;
    endpointDovi->dynamicMetadataFingerprint = 84;
    frame.dovi = endpointDovi;
    frame.timelineSerial = 7;

    anvil::app::StripInterpolationPresentationData(frame);

    assert(frame.subtitleText.empty());
    assert(frame.subtitleBitmaps.empty());
    assert(!frame.subtitlesPrepared);
    // Endpoint color/RPU state remains independent. Only overlays are removed
    // before A and B are mapped into their shared target display domain.
    assert(frame.color.transfer ==
           anvil::playback::VideoTransferCharacteristic::Srgb);
    assert(frame.dovi == endpointDovi);
    assert(frame.dovi->dynamicMetadataFingerprint == 84);
    assert(frame.timelineSerial == 7);

    assert(!anvil::app::IsInterpolationDisplayDomainBoundary(
        true, true, true, true));
    assert(anvil::app::IsInterpolationDisplayDomainBoundary(
        true, false, true, false));
}

void TestInterpolationPresentationChangesInvalidateDisplayDomainFrames() {
    anvil::playback::VideoSettings settings;
    settings.frameInterpolationEnabled = true;
    anvil::playback::DisplayCapabilities display;
    display.hdrEnabled = true;
    display.reportedPeakBrightnessNits = 1000;
    anvil::playback::VideoColorMetadata color;
    color.primaries = anvil::playback::VideoColorPrimaries::Bt2020;
    color.transfer = anvil::playback::VideoTransferCharacteristic::Pq;

    assert(!anvil::app::InterpolationPresentationConfigChanged(
        settings, display, color, settings, display, color));

    auto unrelated = settings;
    unrelated.hardwareDecode = anvil::playback::HardwareDecodeMode::Off;
    assert(!anvil::app::InterpolationPresentationConfigChanged(
        settings, display, color, unrelated, display, color));

    auto toneMapping = settings;
    toneMapping.toneMapping = anvil::playback::ToneMappingMode::PreserveHighlights;
    assert(anvil::app::InterpolationPresentationConfigChanged(
        settings, display, color, toneMapping, display, color));

    auto interpolationResolution = settings;
    interpolationResolution.frameInterpolationMaximumHeight = 1440;
    assert(anvil::app::InterpolationPresentationConfigChanged(
        settings, display, color, interpolationResolution, display, color));

    auto movedDisplay = display;
    movedDisplay.reportedPeakBrightnessNits = 1600;
    assert(anvil::app::InterpolationPresentationConfigChanged(
        settings, display, color, settings, movedDisplay, color));

    auto changedMetadata = color;
    changedMetadata.contentLight.hasValues = true;
    changedMetadata.contentLight.maxContentLightLevelNits = 4000;
    assert(anvil::app::InterpolationPresentationConfigChanged(
        settings, display, color, settings, display, changedMetadata));
}

void TestInterpolationSceneChangePolicy() {
    using anvil::app::IsDolbyVisionSceneBoundary;
    using anvil::app::IsHardSceneCut;
    using anvil::app::SceneChangeMetrics;

    assert(!IsHardSceneCut(SceneChangeMetrics{0.05, 0.20, 0.45, 0.44}));
    // A uniform fade changes almost every sample but is explained by its
    // global luminance shift and must not be classified as a hard cut.
    assert(!IsHardSceneCut(SceneChangeMetrics{0.25, 0.90, 0.60, 0.35}));
    assert(IsHardSceneCut(SceneChangeMetrics{0.28, 0.82, 0.48, 0.50}));

    anvil::playback::DolbyVisionFrameMetadata dovi;
    dovi.valid = true;
    assert(!IsDolbyVisionSceneBoundary(&dovi));
    dovi.sceneRefreshFlag = 1;
    assert(IsDolbyVisionSceneBoundary(&dovi));
    dovi.valid = false;
    assert(!IsDolbyVisionSceneBoundary(&dovi));
    assert(!IsDolbyVisionSceneBoundary(nullptr));
}

std::filesystem::path MakeTempMediaFile() {
    static int counter = 0;
    auto path = std::filesystem::temp_directory_path() /
        (L"anvil-player-core-test-" + std::to_wstring(_getpid()) + L"-" + std::to_wstring(counter++) + L".mp4");
    std::ofstream file(path, std::ios::binary | std::ios::trunc);
    file << "anvil";
    return path;
}

void TestCapabilityProbeDoesNotBlockRepeatedPrepare() {
#if defined(_DEBUG)
    // The probe worker reads this once before it starts. If capability
    // collection ever moves back onto PrepareMedia's call stack, this test
    // deterministically exceeds the deadline below.
    assert(_wputenv_s(L"ANVIL_PLAYER_TEST_CAPABILITY_DELAY_MS", L"5000") == 0);
#endif

    const auto path = MakeTempMediaFile();
    const auto startedAt = std::chrono::steady_clock::now();
    PlayerController controller;
    const auto initialReport = controller.CollectCapabilityReport();
    const auto first = controller.PrepareMedia(
        path,
        false,
        anvil::playback::MediaProbeOptions{{}, std::chrono::milliseconds{250}});
    const auto second = controller.PrepareMedia(
        path,
        false,
        anvil::playback::MediaProbeOptions{{}, std::chrono::milliseconds{250}});
    const auto elapsed = std::chrono::steady_clock::now() - startedAt;

#if defined(_DEBUG)
    assert(_wputenv_s(L"ANVIL_PLAYER_TEST_CAPABILITY_DELAY_MS", L"") == 0);
#endif
    std::filesystem::remove(path);

    assert(first.succeeded);
    assert(second.succeeded);
    assert(!initialReport.gpu.adapterName.empty());
    assert(!initialReport.gpu.d3dFeatureLevel.empty());
    assert(!initialReport.gpu.hardwareDecodeProfiles.empty());
    assert(elapsed < std::chrono::milliseconds{2500});

#if defined(_DEBUG)
    // Keep the process alive until the deliberately delayed worker has run.
    // This catches ABI/lifetime regressions in the real _beginthreadex entry
    // instead of letting the test executable exit while the probe still sleeps.
    std::this_thread::sleep_for(std::chrono::milliseconds{5250});
    const auto completedReport = controller.CollectCapabilityReport();
    assert(!completedReport.display.colorSpace.empty());
    assert(!completedReport.gpu.adapterName.empty());
#endif
}

void TestOpenAndTransport() {
    PlayerController controller;
    const auto path = MakeTempMediaFile();

    assert(controller.OpenMedia(path));
    auto snapshot = controller.Snapshot();
    assert(snapshot.state == PlaybackState::Ready);
    assert(snapshot.media.has_value());
    assert(snapshot.media->container == L"MP4");

    controller.Play();
    snapshot = controller.Snapshot();
    assert(snapshot.state == PlaybackState::Playing);

    controller.Pause();
    snapshot = controller.Snapshot();
    assert(snapshot.state == PlaybackState::Paused);

    controller.Stop();
    snapshot = controller.Snapshot();
    assert(snapshot.state == PlaybackState::Stopped);
    assert(snapshot.position.count() == 0);

    std::filesystem::remove(path);
}

void TestStartupResumePositionSurvivesPlay() {
    using namespace std::chrono_literals;

    PlayerController controller;
    const auto path = MakeTempMediaFile();
    assert(controller.OpenMedia(path));

    constexpr auto resumePosition = 30min;
    controller.Seek(resumePosition);
    controller.Play();

    const auto snapshot = controller.Snapshot();
    assert(snapshot.state == PlaybackState::Playing);
    assert(snapshot.position >= resumePosition);
    assert(snapshot.position < resumePosition + 1s);

    std::filesystem::remove(path);
}

void TestSeekAndVolumeClamp() {
    PlayerController controller;
    const auto path = MakeTempMediaFile();
    assert(controller.OpenMedia(path));

    controller.Seek(std::chrono::hours{10});
    auto snapshot = controller.Snapshot();
    assert(snapshot.media.has_value());
    assert(snapshot.position == snapshot.media->duration);

    controller.SeekRelative(-std::chrono::hours{20});
    snapshot = controller.Snapshot();
    assert(snapshot.position.count() == 0);

    controller.SetVolume(2.0);
    assert(controller.Snapshot().volume == 1.0);

    controller.SetVolume(-1.0);
    assert(controller.Snapshot().volume == 0.0);

    controller.SetPlaybackRate(2.0);
    assert(controller.Snapshot().playbackRate == 2.0);

    controller.SetPlaybackRate(10.0);
    assert(controller.Snapshot().playbackRate == 4.0);

    std::filesystem::remove(path);
}

void TestMissingFileLogsError() {
    PlayerController controller;
    const auto missing = std::filesystem::temp_directory_path() /
        (L"anvil-player-missing-" + std::to_wstring(_getpid()) + L".mkv");
    std::filesystem::remove(missing);
    assert(!controller.OpenMedia(missing));
    const auto snapshot = controller.Snapshot();
    assert(snapshot.state == PlaybackState::Error);
    assert(!snapshot.lastError.empty());
    assert(!controller.LogSink()->Entries().empty());
}

void TestPrepareCommitKeepsControllerResponsive() {
    PlayerController controller;
    const auto path = MakeTempMediaFile();

    auto prepared = controller.PrepareMedia(path, false);
    assert(prepared.succeeded);
    // Preparation is side-effect free. A UI Snapshot never waits on or sees a
    // partially probed descriptor; only the short commit changes state.
    auto snapshot = controller.Snapshot();
    assert(snapshot.state == PlaybackState::Empty);
    assert(!snapshot.media.has_value());

    assert(controller.CommitMedia(std::move(prepared)));
    snapshot = controller.Snapshot();
    assert(snapshot.state == PlaybackState::Ready);
    assert(snapshot.media.has_value());
    std::filesystem::remove(path);
}

void TestCancelledPrepareDoesNotCommit() {
    PlayerController controller;
    const auto path = MakeTempMediaFile();
    std::stop_source cancellation;
    cancellation.request_stop();

    const auto startedAt = std::chrono::steady_clock::now();
    auto prepared = controller.PrepareMedia(
        path,
        false,
        anvil::playback::MediaProbeOptions{cancellation.get_token(), std::chrono::seconds{1}});
    const auto elapsed = std::chrono::steady_clock::now() - startedAt;
    assert(prepared.probe.cancelled);
    assert(!prepared.succeeded);
    assert(elapsed < std::chrono::milliseconds{100});
    assert(!controller.CommitMedia(std::move(prepared)));
    assert(controller.Snapshot().state == PlaybackState::Empty);
    std::filesystem::remove(path);
}

void TestProbeDeadlineDoesNotBlockSnapshots() {
    WSADATA winsock{};
    assert(WSAStartup(MAKEWORD(2, 2), &winsock) == 0);

    const SOCKET listener = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    assert(listener != INVALID_SOCKET);
    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    address.sin_port = 0;
    assert(bind(listener, reinterpret_cast<const sockaddr*>(&address), sizeof(address)) == 0);
    assert(listen(listener, 1) == 0);
    int addressLength = sizeof(address);
    assert(getsockname(listener, reinterpret_cast<sockaddr*>(&address), &addressLength) == 0);

    std::atomic_bool stopServer{false};
    std::atomic_bool accepted{false};
    std::thread server([&]() {
        const SOCKET client = accept(listener, nullptr, nullptr);
        if (client != INVALID_SOCKET) {
            accepted.store(true);
            while (!stopServer.load()) {
                std::this_thread::sleep_for(std::chrono::milliseconds{2});
            }
            shutdown(client, SD_BOTH);
            closesocket(client);
        }
    });

    PlayerController controller;
    const std::wstring url = L"http://127.0.0.1:" + std::to_wstring(ntohs(address.sin_port)) + L"/stall";
    const auto probeStartedAt = std::chrono::steady_clock::now();
    auto preparation = std::async(std::launch::async, [&]() {
        return controller.PrepareMedia(
            std::filesystem::path{url},
            false,
            anvil::playback::MediaProbeOptions{{}, std::chrono::milliseconds{250}});
    });

    const auto acceptDeadline = std::chrono::steady_clock::now() + std::chrono::seconds{1};
    while (!accepted.load() && std::chrono::steady_clock::now() < acceptDeadline) {
        std::this_thread::sleep_for(std::chrono::milliseconds{2});
    }
    const auto snapshotStartedAt = std::chrono::steady_clock::now();
    const auto snapshot = controller.Snapshot();
    const auto snapshotElapsed = std::chrono::steady_clock::now() - snapshotStartedAt;
    assert(snapshot.state == PlaybackState::Empty);
    assert(snapshotElapsed < std::chrono::milliseconds{50});

    auto prepared = preparation.get();
    const auto probeElapsed = std::chrono::steady_clock::now() - probeStartedAt;
    stopServer.store(true);
    closesocket(listener);
    server.join();
    WSACleanup();

    assert(prepared.probe.timedOut);
    assert(!prepared.succeeded);
    assert(probeElapsed < std::chrono::seconds{2});
}

void TestLogFilteringAndFileOutput() {
    auto logPath = std::filesystem::temp_directory_path() /
        (L"anvil-player-log-test-" + std::to_wstring(_getpid()) + L".log");
    std::filesystem::remove(logPath);

    InMemoryLogSink sink(LogLevel::Info);
    sink.SetFilePath(logPath);
    sink.Write(LogLevel::Debug, L"test", L"hidden");
    assert(sink.Entries().empty());
    assert(!std::filesystem::exists(logPath));

    sink.Write(LogLevel::Info, L"test", L"visible");
    assert(sink.Entries().size() == 1);
    assert(sink.Flush(std::chrono::seconds{2}));
    assert(std::filesystem::exists(logPath));
    assert(std::filesystem::file_size(logPath) > 0);

    sink.SetMinimumLevel(LogLevel::Debug);
    sink.Write(LogLevel::Debug, L"test", L"debug-visible");
    assert(sink.Entries().size() == 2);
    assert(sink.FormatLatest(2).find(L"debug-visible") != std::wstring::npos);

    assert(sink.Flush(std::chrono::seconds{2}));
    sink.SetFilePath({});
    assert(sink.Flush(std::chrono::seconds{2}));
    std::filesystem::remove(logPath);
}

void TestConcurrentLogWritesAreBufferedAndFlushed() {
    const auto logPath = std::filesystem::temp_directory_path() /
        (L"anvil-player-concurrent-log-test-" + std::to_wstring(_getpid()) + L".log");
    std::filesystem::remove(logPath);

    constexpr int threadCount = 4;
    constexpr int entriesPerThread = 100;
    InMemoryLogSink sink(LogLevel::Debug);
    sink.SetFilePath(logPath);

    std::vector<std::thread> writers;
    for (int threadIndex = 0; threadIndex < threadCount; ++threadIndex) {
        writers.emplace_back([&sink, threadIndex] {
            for (int entryIndex = 0; entryIndex < entriesPerThread; ++entryIndex) {
                sink.Write(LogLevel::Info,
                           L"concurrent",
                           L"thread=" + std::to_wstring(threadIndex) +
                               L" entry=" + std::to_wstring(entryIndex));
            }
        });
    }
    for (auto& writer : writers) {
        writer.join();
    }

    const auto entries = sink.Entries();
    assert(entries.size() == static_cast<std::size_t>(threadCount * entriesPerThread));
    assert(sink.Flush(std::chrono::seconds{5}));
    sink.SetFilePath({});
    assert(sink.Flush(std::chrono::seconds{2}));

    std::ifstream file(logPath, std::ios::binary);
    const std::string contents((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
    assert(contents.size() > 3);
    assert(static_cast<unsigned char>(contents[0]) == 0xEF);
    assert(static_cast<unsigned char>(contents[1]) == 0xBB);
    assert(static_cast<unsigned char>(contents[2]) == 0xBF);
    assert(std::count(contents.begin(), contents.end(), '\n') == threadCount * entriesPerThread);

    file.close();
    std::filesystem::remove(logPath);
}

void TestInMemoryLogRetentionIsBounded() {
    InMemoryLogSink sink(LogLevel::Debug);
    for (int index = 0; index < 700; ++index) {
        sink.Write(LogLevel::Debug, L"bounded", L"entry=" + std::to_wstring(index));
    }

    const auto entries = sink.Entries();
    assert(entries.size() == 500);
    assert(entries.front().message == L"entry=200");
    assert(entries.back().message == L"entry=699");
    const auto latest = sink.LatestEntries(14);
    assert(latest.size() == 14);
    assert(latest.front().message == L"entry=686");
    assert(latest.back().message == L"entry=699");
}

void TestLogRedactsUrlCredentials() {
    InMemoryLogSink sink(LogLevel::Debug);
    sink.Write(LogLevel::Info,
               L"network",
               L"open path=http://media-user:secret-password@example.test/library/movie.mkv");

    const auto entries = sink.Entries();
    assert(entries.size() == 1);
    assert(entries[0].message ==
           L"open path=http://[credentials]@example.test/library/movie.mkv");
    assert(entries[0].message.find(L"media-user") == std::wstring::npos);
    assert(entries[0].message.find(L"secret-password") == std::wstring::npos);

    sink.Write(LogLevel::Info,
               L"network",
               L"open path=https://example.test/stream.mkv?UserId=42&api_key=token-value&Static=true");
    const auto tokenEntries = sink.Entries();
    assert(tokenEntries.size() == 2);
    assert(tokenEntries[1].message.find(L"api_key=[redacted]") != std::wstring::npos);
    assert(tokenEntries[1].message.find(L"token-value") == std::wstring::npos);
}

void TestInvalidMediaFallsBackToExtensionProbe() {
    PlayerController controller;
    const auto path = MakeTempMediaFile();
    assert(controller.OpenMedia(path));
    const auto snapshot = controller.Snapshot();
    assert(snapshot.media.has_value());
    assert(snapshot.media->duration == std::chrono::minutes{90});
    assert(snapshot.media->videoCodec.find(L"probe pending") != std::wstring::npos);
    assert(snapshot.media->previewImagePath.empty());
    std::filesystem::remove(path);
}

void TestRealAvformatProbeWhenFfmpegToolIsAvailable() {
    if (_wsystem(L"ffmpeg -version >NUL 2>NUL") != 0) {
        return;
    }

    const auto path = std::filesystem::temp_directory_path() /
        (L"anvil-player-core-real-probe-" + std::to_wstring(_getpid()) + L".mp4");
    const std::wstring command =
        L"ffmpeg -hide_banner -loglevel error -y "
        L"-f lavfi -i testsrc2=size=64x36:rate=15:duration=1 "
        L"-f lavfi -i sine=frequency=440:duration=1 "
        L"-c:v mpeg4 -c:a aac \"" +
        path.wstring() + L"\" >NUL 2>NUL";

    if (_wsystem(command.c_str()) != 0) {
        return;
    }

    PlayerController controller;
    assert(controller.OpenMedia(path));
    const auto snapshot = controller.Snapshot();
    assert(snapshot.media.has_value());
    assert(snapshot.media->container == L"MP4");
    assert(snapshot.media->duration >= std::chrono::milliseconds{900});
    assert(snapshot.media->duration <= std::chrono::milliseconds{1200});
    assert(snapshot.media->videoCodec == L"MPEG-4 Part 2");
    assert(snapshot.media->videoWidth == 64);
    assert(snapshot.media->videoHeight == 36);
    assert(snapshot.media->videoFrameRate >= 14.5);
    assert(snapshot.media->videoFrameRate <= 15.5);
    assert(snapshot.media->audioCodec == L"AAC");
    assert(snapshot.media->selectedDecodePath == L"ffmpeg_software");
    assert(snapshot.media->streams.size() >= 2);
    assert(!snapshot.media->previewImagePath.empty());
    assert(std::filesystem::exists(snapshot.media->previewImagePath));
    assert(std::filesystem::file_size(snapshot.media->previewImagePath) > 0);

    std::filesystem::remove(path);
}

void TestCapabilityReportHasD3DShape() {
    PlayerController controller;
    const auto report = controller.CollectCapabilityReport();
    assert(!report.gpu.adapterName.empty());
    assert(!report.gpu.d3dFeatureLevel.empty());
    assert(!report.gpu.hardwareDecodeProfiles.empty());
    assert(!report.display.colorSpace.empty());
}

void TestHdrPlaybackPlanUsesStructuredColorMetadata() {
    anvil::playback::MediaDescriptor media;
    media.hasVideo = true;
    media.videoCodec = L"HEVC";
    media.videoColor.primaries = anvil::playback::VideoColorPrimaries::Bt2020;
    media.videoColor.transfer = anvil::playback::VideoTransferCharacteristic::Pq;
    media.videoColor.matrix = anvil::playback::VideoMatrixCoefficients::Bt2020Ncl;
    media.videoColor.range = anvil::playback::VideoColorRange::Limited;

    anvil::playback::PlayerSettings settings;
    anvil::playback::CapabilityReport capabilities;
    capabilities.display.hdrEnabled = true;

    auto plan = anvil::playback::PlaybackPlanner::Build(media, settings, capabilities);
    assert(plan.videoDecoder == L"ffmpeg_d3d12va");
    assert(plan.videoMode == L"hdr10_output");

    media.videoColor.transfer = anvil::playback::VideoTransferCharacteristic::Hlg;
    plan = anvil::playback::PlaybackPlanner::Build(media, settings, capabilities);
    assert(plan.videoMode == L"hlg_output");

    capabilities.display.hdrEnabled = false;
    plan = anvil::playback::PlaybackPlanner::Build(media, settings, capabilities);
    assert(plan.videoMode == L"tone_mapped_sdr");

    capabilities.display.hdrEnabled = true;
    settings.video.hdrOutput = anvil::playback::HdrOutputMode::ForceSdr;
    plan = anvil::playback::PlaybackPlanner::Build(media, settings, capabilities);
    assert(plan.videoMode == L"tone_mapped_sdr");
}

void TestDolbyVisionPlaybackPlanPrefersSystemExtensions() {
    anvil::playback::MediaDescriptor media;
    media.hasVideo = true;
    media.videoCodec = L"HEVC";
    media.hdrFormat = L"Dolby Vision Profile 5";
    media.dolbyVisionDetected = true;

    anvil::playback::PlayerSettings settings;
    anvil::playback::CapabilityReport capabilities;
    capabilities.display.hdrEnabled = true;

    auto plan = anvil::playback::PlaybackPlanner::Build(media, settings, capabilities);
    assert(plan.videoDecoder == L"ffmpeg_d3d12va");
    assert(plan.videoReason == L"hardware_decode_candidate");
    assert(plan.videoMode == L"dolby_vision_software_reshape");

    capabilities.codecs.dolbyVisionExtensionDetected = true;
    plan = anvil::playback::PlaybackPlanner::Build(media, settings, capabilities);
    assert(plan.videoMode == L"dolby_vision_software_reshape");

    settings.video.dolbyVisionSystemPipelineExperimental = true;
    plan = anvil::playback::PlaybackPlanner::Build(media, settings, capabilities);
    assert(plan.videoMode == L"dolby_vision_system_extensions");

    settings.video.dolbyVision = anvil::playback::DolbyVisionMode::Off;
    plan = anvil::playback::PlaybackPlanner::Build(media, settings, capabilities);
    assert(plan.videoDecoder == L"ffmpeg_d3d12va");
    assert(plan.videoMode == L"dolby_vision_disabled_tone_map");
}

void TestDisplayMetadataPassthroughDefaults() {
    const auto settings = anvil::playback::MakeDefaultSettings();
    assert(!settings.video.frameInterpolationEnabled);
    assert(settings.video.frameInterpolationMaximumHeight == 1080);
    assert(!settings.video.displayMetadataPassthrough);
    assert(!settings.video.dolbyVisionSystemPipelineExperimental);
    // Zero means auto: use the player window's current monitor peak and let
    // the renderer fall back to 1000 nits only when Windows reports none.
    assert(settings.video.displayPeakBrightnessNits == 0);
}

void TestAudioPassthroughPlanningFallsBackToPcm() {
    anvil::playback::MediaDescriptor media;
    media.hasAudio = true;
    media.audioCodec = L"AC-3";
    auto settings = anvil::playback::MakeDefaultSettings();
    anvil::playback::CapabilityReport capabilities;

    auto plan = anvil::playback::PlaybackPlanner::Build(media, settings, capabilities);
    assert(plan.audioOutput == L"wasapi_shared_pcm");

    settings.audio.passthroughPreferred = true;
    for (const std::wstring codec : {L"AC-3", L"E-AC-3", L"TrueHD", L"DTS"}) {
        media.audioCodec = codec;
        plan = anvil::playback::PlaybackPlanner::Build(media, settings, capabilities);
        assert(plan.audioOutput == L"wasapi_exclusive_bitstream");
    }

    media.audioCodec = L"AAC";
    plan = anvil::playback::PlaybackPlanner::Build(media, settings, capabilities);
    assert(plan.audioOutput == L"wasapi_shared_pcm");
    assert(plan.audioReason == L"codec_not_bitstream_candidate_fallback_pcm");
}

void TestDolbyVisionLayerSplit() {
    auto* parameters = avcodec_parameters_alloc();
    parameters->codec_id = AV_CODEC_ID_HEVC;
    parameters->codec_type = AVMEDIA_TYPE_VIDEO;
    parameters->width = 3840;
    parameters->height = 2160;
    std::size_t size = 0;
    auto* config = av_dovi_alloc(&size);
    config->dv_profile = 7;
    config->rpu_present_flag = config->bl_present_flag = config->el_present_flag = 1;
    auto* data = av_packet_side_data_add(&parameters->coded_side_data, &parameters->nb_coded_side_data,
        AV_PKT_DATA_DOVI_CONF, reinterpret_cast<uint8_t*>(config), size, 0);
    assert(data);
    anvil::app::DoviPacketSplitter splitter;
    const bool opened = splitter.Open(parameters, {1, 90000});
    avcodec_parameters_free(&parameters);
    if (!opened) std::abort();
    assert(splitter.EnhancementParameters()->width == 1920);
    constexpr uint8_t au[]{
        0,0,0,1, 0x02,1,0x81,
        0,0,1, 0x7c,1,0x82,
        0,0,1, 0x7e,1,0x02,1,0x83
    };
    constexpr uint8_t expectedBase[]{0,0,0,1, 0x02,1,0x81, 0,0,0,1, 0x7c,1,0x82};
    AVPacket* packet = av_packet_alloc();
    for (int length : {21, 13, 21}) {
        if (av_new_packet(packet, length) < 0) std::abort();
        std::memcpy(packet->data, au, length);
        packet->pts = 90000;
        packet->dts = 86000;
        if (splitter.Split(packet) < 0) std::abort();
        assert(packet->size == 14 && std::memcmp(packet->data, expectedBase, 14) == 0);
        const auto* el = splitter.EnhancementPacket();
        if (length == 21) {
            assert(el && el->size == 7 && el->data[4] == 2 && el->data[6] == 0x83);
            assert(el->pts == 90000 && el->dts == 86000 && packet->pts == el->pts);
        } else {
            assert(!el);
        }
        av_packet_unref(packet);
        splitter.Flush();
    }
    av_packet_free(&packet);
    anvil::playback::DolbyVisionFrameMetadata metadata;
    metadata.profile = 7;
    metadata.valid = true;
    metadata.residualDisabled = false;
    metadata.coefLog2Denom = 12;
    metadata.nlqMethod = anvil::playback::DoviNlqMethod::LinearDeadzone;
    for (auto& limit : metadata.nlqVdrInMax) limit = 4096;
    assert(!metadata.HasFelResidual());
    metadata.nlqLinearDeadzoneSlope[1] = 1;
    assert(metadata.HasFelResidual());
    metadata.residualDisabled = true;
    assert(!metadata.HasFelResidual());
}

void TestHdrSignalUnits() {
    using namespace anvil::app;
    assert(SignedColorCoefficient({-4096, 8192}) == -0.5);
    assert(SignedColorCoefficient({-4096, 16384}) == -0.25);
    assert(SignedColorCoefficient({42, 0}) == 0.0);
    assert(RationalToDouble({-1, 1000}) == 0.0);
    assert(DxgiMasteringPeak(1000.0) == 1000);
    assert(DxgiMasteringBlack(0.005) == 50);
    assert(DxgiMasteringPeak(std::numeric_limits<double>::infinity()) == 0);
    assert(DxgiMasteringBlack(-1.0) == 0);
}

void TestHdr10PlusFrameMetadataExtraction() {
    AVFrame* frame = av_frame_alloc();
    assert(frame);
    AVDynamicHDRPlus* source = av_dynamic_hdr_plus_create_side_data(frame);
    assert(source);
    source->itu_t_t35_country_code = 0xB5;
    source->application_version = 0;
    source->num_windows = 1;
    source->targeted_system_display_maximum_luminance = AVRational{1000, 1};

    auto& transform = source->params[0];
    transform.maxscl[0] = AVRational{1, 10};
    transform.maxscl[1] = AVRational{8, 100};
    transform.maxscl[2] = AVRational{6, 100};
    transform.average_maxrgb = AVRational{3, 100};
    transform.tone_mapping_flag = 1;
    transform.knee_point_x = AVRational{1, 4};
    transform.knee_point_y = AVRational{3, 4};
    transform.num_bezier_curve_anchors = 2;
    transform.bezier_curve_anchors[0] = AVRational{2, 5};
    transform.bezier_curve_anchors[1] = AVRational{4, 5};
    transform.color_saturation_mapping_flag = 1;
    transform.color_saturation_weight = AVRational{9, 8};

    const auto metadata = anvil::app::ExtractHdr10PlusMetadata(frame);
    assert(metadata);
    assert(metadata->valid);
    assert(metadata->numWindows == 1);
    assert(metadata->anchorCount == 2);
    assert(anvil::app::UseHdr10PlusMapping(metadata.get(), false));
    assert(!anvil::app::UseHdr10PlusMapping(metadata.get(), true));
    const auto verifyMap = [](const anvil::app::Hdr10PlusFrameMetadata& hdr, float target) {
        const auto map = anvil::app::BuildHdr10PlusMap(hdr, target, 1920, 1080);
        const auto& values = map.window[0];
        float last = 0;
        for (int i = 0; i < 64; ++i) {
            const float x = values[4 + i/4][i%4];
            assert(std::isfinite(x) && x >= last && x*x <= target + 0.01f);
            last = x;
        }
        assert(last * last >= std::min(target, hdr.sourcePeakNits) - 0.1f);
        return values[12][0];
    };
    assert(verifyMap(*metadata, 100.0f) < verifyMap(*metadata, 1000.0f));
    AssertNear(metadata->targetedPeakNits, 1000.0f);
    assert(std::abs(metadata->sourcePeakNits - 1000.0f) < 0.01f);
    assert(std::abs(metadata->averageMaxRgbNits - 300.0f) < 0.01f);
    AssertNear(metadata->kneePointX, 0.25f);
    AssertNear(metadata->kneePointY, 0.75f);
    AssertNear(metadata->bezierAnchors[0], 0.4f);
    AssertNear(metadata->bezierAnchors[1], 0.8f);
    AssertNear(metadata->saturationWeight, 1.125f);

    transform.tone_mapping_flag = 0;
    const auto generated = anvil::app::ExtractHdr10PlusMetadata(frame);
    assert(generated);
    assert(generated->valid);
    assert(!generated->toneMappingPresent);
    assert(generated->anchorCount == 0);
    assert(anvil::app::UseHdr10PlusMapping(generated.get(), false));
    verifyMap(*generated, 400.0f);
    source->num_windows = 2;
    source->params[1] = transform;
    source->params[1].semimajor_axis_external_ellipse = 40;
    source->params[1].semiminor_axis_external_ellipse = 20;
    source->params[1].center_of_ellipse_x = 400;
    const auto multi = anvil::app::ExtractHdr10PlusMetadata(frame);
    assert(multi->regions[0].valid);
    const auto map = anvil::app::BuildHdr10PlusMap(*multi, 400, 1920, 1080);
    assert(map.window[1][2][0] == 400.0f && map.window[2][0][0] == 0.0f);
    source->num_windows = 1;
    assert(!anvil::app::UseHdr10PlusMapping(nullptr, false));

    transform.maxscl[0] = AVRational{0, 1};
    transform.maxscl[1] = AVRational{0, 1};
    transform.maxscl[2] = AVRational{0, 1};
    transform.num_distribution_maxrgb_percentiles = 0;
    const auto unavailable = anvil::app::ExtractHdr10PlusMetadata(frame);
    assert(unavailable);
    assert(!unavailable->valid);
    assert(!anvil::app::UseHdr10PlusMapping(unavailable.get(), false));
    av_frame_free(&frame);
}

}  // namespace

int main() {
    TestAppUpdates();
    TestDisplayHdrRestoresEachOriginalAcrossVideos();
    TestDisplayHdrPartialFailureAndRestoreRetry();
    TestButtonPressRetargetsWithoutJumping();
    TestSubtitleMenuContentTiming();
    TestEmbyReportRelaySurvivesLostDeliveryUntilMatchingAck();
    TestVideoTextureSamplingRegion();
    TestSubtitleBandKeepsOutlineInsideSurface();
    TestSoftwareYuvUploadLayoutContract();
    TestSoftware420Upload();
    TestYuvChromaSiting();
    TestDoviDisplayTrimTargets();
    TestYuvShaderConversion();
    TestWasapiEndpointClockMath();
    TestNetworkRebufferPolicyHysteresis();
    TestFixed2xInterpolationRespectsRefreshCeiling();
    TestInterpolationTensorExtentUsesConfigurableResolutionCap();
    TestInterpolationEndpointsExcludePresentationOverlays();
    TestInterpolationPresentationChangesInvalidateDisplayDomainFrames();
    TestInterpolationSceneChangePolicy();
    TestCapabilityProbeDoesNotBlockRepeatedPrepare();
    TestOpenAndTransport();
    TestStartupResumePositionSurvivesPlay();
    TestSeekAndVolumeClamp();
    TestMissingFileLogsError();
    TestPrepareCommitKeepsControllerResponsive();
    TestCancelledPrepareDoesNotCommit();
    TestProbeDeadlineDoesNotBlockSnapshots();
    TestLogFilteringAndFileOutput();
    TestConcurrentLogWritesAreBufferedAndFlushed();
    TestInMemoryLogRetentionIsBounded();
    TestLogRedactsUrlCredentials();
    TestInvalidMediaFallsBackToExtensionProbe();
    TestRealAvformatProbeWhenFfmpegToolIsAvailable();
    TestCapabilityReportHasD3DShape();
    TestHdrPlaybackPlanUsesStructuredColorMetadata();
    TestDolbyVisionPlaybackPlanPrefersSystemExtensions();
    TestDisplayMetadataPassthroughDefaults();
    TestAudioPassthroughPlanningFallsBackToPcm();
    TestDolbyVisionLayerSplit();
    TestHdrSignalUnits();
    TestHdr10PlusFrameMetadataExtraction();
    std::cout << "PlaybackCore tests passed\n";
    return 0;
}
