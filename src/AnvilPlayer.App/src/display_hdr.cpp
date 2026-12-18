#include "AnvilPlayer/App/display_hdr.h"

namespace anvil::app {
namespace {

std::vector<DISPLAYCONFIG_PATH_INFO> ActivePaths() {
    // The desktop topology can change between sizing and reading the buffers.
    for (int attempt = 0; attempt < 3; ++attempt) {
        UINT32 pathCount = 0;
        UINT32 modeCount = 0;
        if (GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &pathCount, &modeCount) != ERROR_SUCCESS ||
            pathCount == 0) return {};
        std::vector<DISPLAYCONFIG_PATH_INFO> paths(pathCount);
        std::vector<DISPLAYCONFIG_MODE_INFO> modes(modeCount);
        const LONG result = QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &pathCount, paths.data(),
                                               &modeCount, modes.data(), nullptr);
        if (result == ERROR_INSUFFICIENT_BUFFER) continue;
        if (result != ERROR_SUCCESS) return {};
        paths.resize(pathCount);
        return paths;
    }
    return {};
}

std::optional<DisplayHdrState> ReadHdrState(DisplayHdrTarget target) {
#if defined(NTDDI_WIN11_GA) && NTDDI_VERSION >= NTDDI_WIN11_GA
    // Newer Windows distinguishes the user's HDR switch from wide color and
    // from the mode currently active on the output.
    DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO_2 info{};
    info.header = {DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO_2, sizeof(info),
                   target.adapterId, target.targetId};
    if (DisplayConfigGetDeviceInfo(&info.header) == ERROR_SUCCESS) {
        target.useHdrApi = true;
        return DisplayHdrState{target, info.highDynamicRangeUserEnabled != 0,
                               info.highDynamicRangeSupported && !info.advancedColorLimitedByPolicy,
                               info.activeColorMode == DISPLAYCONFIG_ADVANCED_COLOR_MODE_HDR};
    }
    if (target.useHdrApi) return std::nullopt;
#endif
    DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO legacy{};
    legacy.header = {DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO, sizeof(legacy),
                     target.adapterId, target.targetId};
    if (DisplayConfigGetDeviceInfo(&legacy.header) != ERROR_SUCCESS) return std::nullopt;
    return DisplayHdrState{target, legacy.advancedColorEnabled != 0,
                           legacy.advancedColorSupported && !legacy.advancedColorForceDisabled && !legacy.wideColorEnforced,
                           legacy.advancedColorEnabled && !legacy.wideColorEnforced};
}

bool SetHdrState(const DisplayHdrTarget& target, bool enabled) {
#if defined(NTDDI_WIN11_GA) && NTDDI_VERSION >= NTDDI_WIN11_GA
    if (target.useHdrApi) {
        DISPLAYCONFIG_SET_HDR_STATE state{};
        state.header = {DISPLAYCONFIG_DEVICE_INFO_SET_HDR_STATE, sizeof(state), target.adapterId, target.targetId};
        state.enableHdr = enabled ? 1u : 0u;
        return DisplayConfigSetDeviceInfo(&state.header) == ERROR_SUCCESS;
    }
#endif
    DISPLAYCONFIG_SET_ADVANCED_COLOR_STATE state{};
    state.header = {DISPLAYCONFIG_DEVICE_INFO_SET_ADVANCED_COLOR_STATE, sizeof(state), target.adapterId, target.targetId};
    state.enableAdvancedColor = enabled ? 1u : 0u;
    return DisplayConfigSetDeviceInfo(&state.header) == ERROR_SUCCESS;
}

}  // namespace

std::vector<DisplayHdrState> ActiveDisplayHdrStates() {
    std::vector<DisplayHdrState> displays;
    for (const auto& path : ActivePaths()) {
        const DisplayHdrTarget target{path.targetInfo.adapterId, path.targetInfo.id};
        if (std::ranges::find(displays, target, &DisplayHdrState::target) != displays.end()) continue;
        if (const auto state = ReadHdrState(target)) displays.push_back(*state);
    }
    return displays;
}

std::optional<bool> WindowDisplayHdrActive(HWND window) {
    MONITORINFOEXW monitor{};
    monitor.cbSize = sizeof(monitor);
    if (!window || !GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), &monitor)) {
        return std::nullopt;
    }
    for (const auto& path : ActivePaths()) {
        DISPLAYCONFIG_SOURCE_DEVICE_NAME source{};
        source.header = {DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, sizeof(source),
                         path.sourceInfo.adapterId, path.sourceInfo.id};
        if (DisplayConfigGetDeviceInfo(&source.header) != ERROR_SUCCESS ||
            _wcsicmp(source.viewGdiDeviceName, monitor.szDevice) != 0) continue;
        if (const auto state = ReadHdrState({path.targetInfo.adapterId, path.targetInfo.id})) {
            return state->active;
        }
    }
    return std::nullopt;
}

void WriteDisplayHdrChanges(std::vector<DisplayHdrChange>& changes, bool restoring) {
    // Issue all requests before waiting. A slow output shares the same bounded
    // wait with the other screens, including when restoring on player close.
    for (auto& change : changes) {
        const auto current = ReadHdrState(change.target);
        if (current && current->enabled == change.enabled) {
            change.confirmed = true;
        } else {
            change.accepted = SetHdrState(change.target, change.enabled);
        }
    }
    for (int attempt = 0; attempt <= 20; ++attempt) {
        bool pending = false;
        for (auto& change : changes) {
            if (change.confirmed) continue;
            if (!change.accepted && attempt == 1) {
                change.accepted = SetHdrState(change.target, change.enabled);
            }
            const auto state = ReadHdrState(change.target);
            change.confirmed = state && state->enabled == change.enabled &&
                               (restoring || state->active == change.enabled);
            pending |= !change.confirmed && (change.accepted || attempt == 0);
        }
        if (!pending || attempt == 20) break;
        Sleep(100);
    }
}

}  // namespace anvil::app
