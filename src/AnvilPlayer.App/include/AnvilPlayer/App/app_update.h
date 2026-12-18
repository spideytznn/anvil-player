#pragma once

#include <windows.h>

#include <cstdint>
#include <filesystem>
#include <memory>
#include <optional>
#include <stop_token>
#include <string>
#include <string_view>

namespace anvil::app {

// Also read by scripts/build-installer.ps1. Public releases use vMAJOR.MINOR.PATCH.
inline constexpr wchar_t kAppVersion[] = L"1.2.0";

struct UpdateAsset {
    std::wstring version;
    std::wstring sha256;
    uint64_t bytes = 0;
};

bool IsNewerStableVersion(std::wstring_view candidate, std::wstring_view current) noexcept;
std::optional<UpdateAsset> ParseUpdateRelease(std::string_view json, std::wstring_view current);
bool VerifyUpdateHandle(HANDLE file, const UpdateAsset& asset, std::stop_token stop = {});

class AppUpdater {
public:
    AppUpdater();
    ~AppUpdater();
    AppUpdater(const AppUpdater&) = delete;
    AppUpdater& operator=(const AppUpdater&) = delete;

    void Start(HWND window, bool download);
    void Cancel();
    std::wstring Snapshot() const;
    bool Launch(HWND owner, bool chinese);
    bool PollInstaller(HWND owner);

private:
    struct State;
    std::shared_ptr<State> state_;
    HANDLE installer_ = nullptr;
    HANDLE readyToClose_ = nullptr;
};

}  // namespace anvil::app
