#include "AnvilPlayer/App/app_update.h"

#include "AnvilPlayer/App/app_messages.h"

#include <bcrypt.h>
#include <shellapi.h>
#include <shlobj.h>
#include <winhttp.h>
#undef GetObject
#include <winrt/Windows.Data.Json.h>
#include <winrt/Windows.Foundation.Collections.h>

#include <array>
#include <cmath>
#include <mutex>
#include <stdexcept>
#include <thread>
#include <vector>

#pragma comment(lib, "bcrypt.lib")
#pragma comment(lib, "windowsapp.lib")
#pragma comment(lib, "winhttp.lib")
#pragma comment(lib, "shell32.lib")

namespace anvil::app {
namespace {

using Version = std::array<unsigned, 3>;
using File = std::unique_ptr<void, decltype(&CloseHandle)>;
using Internet = std::unique_ptr<void, decltype(&WinHttpCloseHandle)>;
constexpr uint64_t kMaxInstallerBytes = 1536ull * 1024 * 1024;

std::optional<Version> ParseVersion(std::wstring_view text) noexcept {
    Version result{};
    for (auto& part : result) {
        const auto end = text.find(L'.');
        const auto digits = text.substr(0, end);
        if (digits.empty() || digits.size() > 5 || (digits.size() > 1 && digits[0] == L'0')) return {};
        for (wchar_t ch : digits) {
            if (ch < L'0' || ch > L'9') return {};
            part = part * 10 + (ch - L'0');
        }
        if (part > 65535) return {};
        if (&part == &result.back()) return end == text.npos ? std::optional{result} : std::nullopt;
        if (end == text.npos) return {};
        text.remove_prefix(end + 1);
    }
    return {};
}

std::wstring Filename(const std::wstring& version) {
    return L"AnvilPlayer-" + version + L"-x64-Setup.exe";
}

std::wstring DownloadPath(const std::wstring& version) {
    return L"/spideytznn/anvil-player/releases/download/v" + version + L"/" + Filename(version);
}

std::filesystem::path UpdateFolder() {
    PWSTR local = nullptr;
    if (FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &local))) {
        throw std::runtime_error("LocalAppData");
    }
    std::unique_ptr<wchar_t, decltype(&CoTaskMemFree)> holder(local, CoTaskMemFree);
    return std::filesystem::path(local) / L"AnvilPlayer" / L"Updates";
}

// The WebView supplies neither the URL nor WinHTTP options. Keep certificate
// validation independent from the library's self-hosted media server policy.
template<class Sink>
void Get(const wchar_t* host, const std::wstring& path, uint64_t limit,
         std::stop_token stop, Sink sink) {
    Internet session(WinHttpOpen(L"AnvilPlayer-Updater", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
        WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0), WinHttpCloseHandle);
    if (!session || !WinHttpSetTimeouts(session.get(), 8000, 10000, 15000, 30000))
        throw std::runtime_error("session");
    Internet server(WinHttpConnect(session.get(), host, INTERNET_DEFAULT_HTTPS_PORT, 0), WinHttpCloseHandle);
    if (!server) throw std::runtime_error("connect");
    Internet request(WinHttpOpenRequest(server.get(), L"GET", path.c_str(), nullptr,
        WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE | WINHTTP_FLAG_REFRESH),
        WinHttpCloseHandle);
    DWORD policy = WINHTTP_OPTION_REDIRECT_POLICY_DISALLOW_HTTPS_TO_HTTP;
    if (!request || !WinHttpSetOption(request.get(), WINHTTP_OPTION_REDIRECT_POLICY, &policy, sizeof(policy)) ||
        !WinHttpSendRequest(request.get(), WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) ||
        !WinHttpReceiveResponse(request.get(), nullptr)) throw std::runtime_error("request");
    DWORD status = 0;
    DWORD length = sizeof(status);
    if (!WinHttpQueryHeaders(request.get(), WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
        nullptr, &status, &length, nullptr) || status != 200) throw std::runtime_error("http status");

    std::vector<char> buffer(128 * 1024);
    uint64_t total = 0;
    while (!stop.stop_requested()) {
        DWORD count = 0;
        if (!WinHttpReadData(request.get(), buffer.data(), static_cast<DWORD>(buffer.size()), &count))
            throw std::runtime_error("read");
        if (!count) return;
        total += count;
        if (total > limit) throw std::runtime_error("size");
        sink(buffer.data(), count, total);
    }
    throw std::runtime_error("cancelled");
}

UpdateAsset Latest(std::stop_token stop) {
    std::string json;
    Get(L"api.github.com", L"/repos/spideytznn/anvil-player/releases/latest", 2 * 1024 * 1024,
        stop, [&](const char* data, DWORD size, uint64_t) { json.append(data, size); });
    winrt::init_apartment();
    struct Apartment { ~Apartment() { winrt::uninit_apartment(); } } apartment;
    return ParseUpdateRelease(json, kAppVersion).value_or(UpdateAsset{});
}

struct Package {
    std::filesystem::path path;
    File lock{nullptr, CloseHandle};
};

std::shared_ptr<Package> Download(const UpdateAsset& asset, std::stop_token stop,
                                  const auto& progress) {
    const auto folder = UpdateFolder();
    std::filesystem::create_directories(folder);
    auto package = std::make_shared<Package>();
    package->path = folder / Filename(asset.version);
    auto verified = [&]() {
        HANDLE raw = CreateFileW(package->path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr,
            OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_SEQUENTIAL_SCAN, nullptr);
        if (raw == INVALID_HANDLE_VALUE) return false;
        File file(raw, CloseHandle);
        if (!VerifyUpdateHandle(file.get(), asset, stop)) return false;
        package->lock = std::move(file);
        return true;
    };
    if (verified()) return package;
    if (stop.stop_requested()) return {};
    const auto partial = package->path.wstring() + L".part";
    DeleteFileW(partial.c_str());
    HANDLE raw = CreateFileW(partial.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
                             FILE_ATTRIBUTE_NORMAL, nullptr);
    if (raw == INVALID_HANDLE_VALUE) throw std::runtime_error("create");
    struct Cleanup {
        const std::wstring& path;
        ~Cleanup() { DeleteFileW(path.c_str()); }
    } cleanup{partial};
    File output(raw, CloseHandle);
    uint64_t received = 0;
    Get(L"github.com", DownloadPath(asset.version), asset.bytes, stop,
        [&](const char* data, DWORD count, uint64_t total) {
            DWORD written = 0;
            if (!WriteFile(output.get(), data, count, &written, nullptr) || written != count)
                throw std::runtime_error("write");
            received = total;
            progress(total);
        });
    output.reset();
    if (received != asset.bytes || stop.stop_requested()) return {};
    if (!MoveFileExW(partial.c_str(), package->path.c_str(), MOVEFILE_REPLACE_EXISTING))
        throw std::runtime_error("move");
    // Verify the actual file and retain a no-write/no-delete handle through launch.
    if (!verified()) {
        DeleteFileW(package->path.c_str());
        return {};
    }
    return package;
}

}  // namespace

bool IsNewerStableVersion(std::wstring_view candidate, std::wstring_view current) noexcept {
    const auto next = ParseVersion(candidate);
    const auto installed = ParseVersion(current);
    return next && installed && *next > *installed;
}

std::optional<UpdateAsset> ParseUpdateRelease(std::string_view json, std::wstring_view current) {
    using winrt::Windows::Data::Json::JsonObject;
    const auto release = JsonObject::Parse(winrt::to_hstring(json));
    if (release.GetNamedBoolean(L"draft") || release.GetNamedBoolean(L"prerelease")) return {};
    const std::wstring tag{release.GetNamedString(L"tag_name")};
    if (!tag.starts_with(L"v") || !ParseVersion(tag.substr(1))) throw std::runtime_error("tag");
    const std::wstring version = tag.substr(1);
    if (!IsNewerStableVersion(version, current)) return {};
    for (const auto& value : release.GetNamedArray(L"assets")) {
        const auto file = value.GetObject();
        if (file.GetNamedString(L"name") != Filename(version) ||
            file.GetNamedString(L"state") != L"uploaded" ||
            file.GetNamedString(L"browser_download_url") != L"https://github.com" + DownloadPath(version)) continue;
        const double bytes = file.GetNamedNumber(L"size");
        const std::wstring digest{file.GetNamedString(L"digest")};
        if (!std::isfinite(bytes) || bytes < 1 || bytes > kMaxInstallerBytes || std::floor(bytes) != bytes ||
            !digest.starts_with(L"sha256:") || digest.size() != 71 ||
            digest.find_first_not_of(L"0123456789abcdef", 7) != digest.npos) continue;
        return UpdateAsset{version, digest.substr(7), static_cast<uint64_t>(bytes)};
    }
    throw std::runtime_error("asset");
}

bool VerifyUpdateHandle(HANDLE file, const UpdateAsset& asset, std::stop_token stop) {
    LARGE_INTEGER size{};
    if (!GetFileSizeEx(file, &size) || size.QuadPart <= 0 ||
        static_cast<uint64_t>(size.QuadPart) != asset.bytes ||
        !SetFilePointerEx(file, {}, nullptr, FILE_BEGIN)) return false;
    struct Hash {
        BCRYPT_ALG_HANDLE algorithm = nullptr;
        BCRYPT_HASH_HANDLE value = nullptr;
        ~Hash() {
            if (value) BCryptDestroyHash(value);
            if (algorithm) BCryptCloseAlgorithmProvider(algorithm, 0);
        }
    } hash;
    if (BCryptOpenAlgorithmProvider(&hash.algorithm, BCRYPT_SHA256_ALGORITHM, nullptr, 0) < 0 ||
        BCryptCreateHash(hash.algorithm, &hash.value, nullptr, 0, nullptr, 0, 0) < 0) return false;
    std::vector<BYTE> buffer(256 * 1024);
    for (;;) {
        DWORD count = 0;
        if (stop.stop_requested() ||
            !ReadFile(file, buffer.data(), static_cast<DWORD>(buffer.size()), &count, nullptr)) return false;
        if (!count) break;
        if (BCryptHashData(hash.value, buffer.data(), count, 0) < 0) return false;
    }
    BYTE bytes[32]{};
    if (BCryptFinishHash(hash.value, bytes, sizeof(bytes), 0) < 0) return false;
    constexpr wchar_t hex[] = L"0123456789abcdef";
    std::wstring result;
    for (BYTE b : bytes) {
        result += hex[b >> 4];
        result += hex[b & 15];
    }
    return result == asset.sha256;
}

struct AppUpdater::State {
    std::mutex mutex;
    std::stop_source cancel;
    std::wstring phase = L"idle";
    UpdateAsset asset;
    uint64_t received = 0;
    std::shared_ptr<Package> package;
};

AppUpdater::AppUpdater() : state_(std::make_shared<State>()) {}

AppUpdater::~AppUpdater() {
    Cancel();
    if (installer_) CloseHandle(installer_);
    if (readyToClose_) CloseHandle(readyToClose_);
}

std::wstring AppUpdater::Snapshot() const {
    std::scoped_lock lock(state_->mutex);
    const auto& s = *state_;
    // Only fixed state identifiers and validated version numbers reach JS.
    return std::wstring(LR"({"type":"appUpdate","current":")") + kAppVersion +
        LR"(","phase":")" + s.phase + LR"(","latest":")" + s.asset.version +
        LR"(","received":)" + std::to_wstring(s.received) +
        LR"(,"total":)" + std::to_wstring(s.asset.bytes) + L"}";
}

void AppUpdater::Start(HWND window, bool download) {
    std::scoped_lock lock(state_->mutex);
    auto& s = *state_;
    if (s.phase == L"checking" || s.phase == L"downloading" || s.phase == L"verifying" ||
        s.phase == L"cancelling" || s.phase == L"installing" || s.package) return;
    if (download && s.asset.version.empty()) return;
    if (!download) s.asset = {};
    s.cancel = std::stop_source{};
    s.phase = download ? L"downloading" : L"checking";
    s.received = 0;
    try {
        // No window or WebView ownership crosses the thread boundary. A stale
        // notification can only request a snapshot of the receiving window.
        std::thread([state = state_, window, download, asset = s.asset, stop = s.cancel.get_token()] {
            std::shared_ptr<Package> package;
            UpdateAsset latest;
            bool failed = false;
            try {
                if (download) {
                    uint64_t last = 0;
                    package = Download(asset, stop, [&](uint64_t total) {
                        if (total - last < 1024 * 1024 && total != asset.bytes) return;
                        last = total;
                        std::scoped_lock progressLock(state->mutex);
                        if (stop.stop_requested()) return;
                        state->received = total;
                        if (total == asset.bytes) state->phase = L"verifying";
                        PostMessageW(window, kAppUpdateMessage, 0, 0);
                    });
                    failed = !package;
                } else {
                    DeleteFileW((UpdateFolder() / Filename(kAppVersion)).c_str());
                    latest = Latest(stop);
                }
            } catch (...) {
                failed = true;
            }
            std::scoped_lock finishLock(state->mutex);
            if (stop.stop_requested()) {
                state->phase = download ? L"available" : L"idle";
                state->received = 0;
            } else if (failed) {
                state->phase = download ? L"downloadFailed" : L"checkFailed";
            } else if (download) {
                state->package = std::move(package);
                state->received = asset.bytes;
                state->phase = L"ready";
            } else {
                state->asset = std::move(latest);
                state->phase = state->asset.version.empty() ? L"current" : L"available";
            }
            PostMessageW(window, kAppUpdateMessage, 0, 0);
        }).detach();
    } catch (...) {
        s.phase = download ? L"downloadFailed" : L"checkFailed";
    }
}

void AppUpdater::Cancel() {
    std::scoped_lock lock(state_->mutex);
    if (state_->phase == L"downloading" || state_->phase == L"checking" || state_->phase == L"verifying") {
        state_->cancel.request_stop();
        state_->phase = L"cancelling";
    }
}

bool AppUpdater::Launch(HWND owner, bool chinese) {
    std::shared_ptr<Package> package;
    {
        std::scoped_lock lock(state_->mutex);
        if (!state_->package || state_->phase == L"installing") return false;
        package = state_->package;
        state_->phase = L"installing";
    }
    const auto restore = [&](bool error) {
        std::scoped_lock lock(state_->mutex);
        state_->phase = error ? L"installFailed" : L"ready";
        return false;
    };
    const auto text = chinese
        ? L"安装更新会结束当前播放并重启 Anvil Player。现在继续吗？"
        : L"Installing the update will stop playback and restart Anvil Player. Continue?";
    if (MessageBoxW(owner, text, L"Anvil Player", MB_YESNO | MB_DEFBUTTON2 | MB_ICONQUESTION) != IDYES)
        return restore(false);

    // Setup signals this event only after elevation. Cancelling UAC or a
    // failed launch must leave the current player running.
    const auto pid = std::to_wstring(GetCurrentProcessId());
    const auto eventName = L"Local\\AnvilPlayer-Update-" + pid;
    File event(CreateEventW(nullptr, TRUE, FALSE, eventName.c_str()), CloseHandle);
    if (!event || GetLastError() == ERROR_ALREADY_EXISTS) return restore(true);
    const auto args = L"/SP- /SILENT /NORESTART /NOCLOSEAPPLICATIONS /ANVILUPDATE=" + pid;
    SHELLEXECUTEINFOW info{};
    info.cbSize = sizeof(info);
    info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
    info.hwnd = owner;
    info.lpVerb = L"open";
    info.lpFile = package->path.c_str();
    info.lpParameters = args.c_str();
    info.nShow = SW_SHOWNORMAL;
    if (!ShellExecuteExW(&info) || !info.hProcess) return restore(true);
    installer_ = info.hProcess;
    readyToClose_ = event.release();
    return true;
}

bool AppUpdater::PollInstaller(HWND owner) {
    if (!installer_) return false;
    if (WaitForSingleObject(readyToClose_, 0) == WAIT_OBJECT_0) {
        PostMessageW(owner, WM_CLOSE, 0, 0);
        return false;
    }
    if (WaitForSingleObject(installer_, 0) == WAIT_TIMEOUT) return true;
    CloseHandle(installer_);
    CloseHandle(readyToClose_);
    installer_ = readyToClose_ = nullptr;
    std::scoped_lock lock(state_->mutex);
    state_->phase = L"installFailed";
    return false;
}

}  // namespace anvil::app
