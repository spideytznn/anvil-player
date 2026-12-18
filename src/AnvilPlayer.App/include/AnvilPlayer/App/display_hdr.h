#pragma once

#include <windows.h>

#include <algorithm>
#include <optional>
#include <vector>

namespace anvil::app {

struct DisplayHdrTarget {
    LUID adapterId{};
    UINT32 targetId = 0;
    bool useHdrApi = false;

    bool operator==(const DisplayHdrTarget& other) const {
        return adapterId.HighPart == other.adapterId.HighPart &&
               adapterId.LowPart == other.adapterId.LowPart && targetId == other.targetId;
    }
};

struct DisplayHdrState {
    DisplayHdrTarget target;
    bool enabled = false;
    bool supported = false;
    bool active = false;
};

struct DisplayHdrChange {
    DisplayHdrTarget target;
    bool enabled = false;
    bool accepted = false;
    bool confirmed = false;
};

// Keep the first snapshot across consecutive videos. The batch writer reports
// acceptance separately because a driver may finish switching after a timeout.
class DisplayHdrSession {
public:
    bool Active() const { return active_; }
    bool Tracks(const DisplayHdrTarget& target) const {
        return std::ranges::find(originals_, target, &Original::target) != originals_.end();
    }

    template<typename WriteBatch>
    void Match(const std::vector<DisplayHdrState>& displays, bool enabled, WriteBatch write) {
        active_ = true;
        std::vector<DisplayHdrChange> changes;
        for (const auto& display : displays) {
            if (!display.supported) continue;
            if (!Tracks(display.target)) {
                originals_.push_back({display.target, display.enabled});
            }
            if (display.enabled != enabled &&
                std::ranges::find(changes, display.target, &DisplayHdrChange::target) == changes.end()) {
                changes.push_back({display.target, enabled});
            }
        }
        if (changes.empty()) return;
        write(changes);
        for (const auto& change : changes) {
            if (change.accepted || change.confirmed) Find(change.target)->changed = true;
        }
    }

    template<typename WriteBatch>
    void Restore(WriteBatch write) {
        active_ = false;
        std::vector<DisplayHdrChange> changes;
        for (const auto& original : originals_) {
            if (original.changed) changes.push_back({original.target, original.enabled});
        }
        if (!changes.empty()) write(changes);
        for (const auto& change : changes) {
            if (change.confirmed) Find(change.target)->changed = false;
        }
        std::erase_if(originals_, [](const Original& entry) { return !entry.changed; });
    }

private:
    struct Original {
        DisplayHdrTarget target;
        bool enabled;
        bool changed = false;
    };
    std::vector<Original> originals_;
    bool active_ = false;

    std::vector<Original>::iterator Find(const DisplayHdrTarget& target) {
        return std::ranges::find(originals_, target, &Original::target);
    }
};

std::vector<DisplayHdrState> ActiveDisplayHdrStates();
std::optional<bool> WindowDisplayHdrActive(HWND window);
void WriteDisplayHdrChanges(std::vector<DisplayHdrChange>& changes, bool restoring);

}  // namespace anvil::app
