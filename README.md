# Anvil Player

Anvil Player is a native Windows media player prototype focused on reliable local playback, HDR-aware rendering paths, and future Dolby/DTS compatibility work.

The repository contains three projects.

- `PlaybackCore`: C++20 playback state, settings, capability report, and structured log boundaries.
- `AnvilPlayer.App`: native Windows desktop shell with a dark theme, dark-orange accents, and rounded player surfaces.
- `PlaybackCore.Tests`: lightweight tests for the core state machine.

The native player uses FFmpeg 9.1, D3D12VA and D3D12 composition with WASAPI audio. See [HDR and Dolby Vision validation](docs/hdr-playback-validation.md) for Profile 5/7/8, FEL, HDR10+ and the limits of display mapping. The legacy `ffplay` and raw-frame paths remain available for diagnostics.

## Updates

Install the [latest Windows x64 release](https://github.com/spideytznn/anvil-player/releases/latest) manually once if you have a build older than 1.2.0. The library checks GitHub for stable releases shortly after startup and daily while running. Library settings let you disable these checks, check manually, or opt in to background downloads. Installation requires confirmation and Windows elevation. It stops playback and launches the updated player.

The updater checks the repository, version, installer name, size and GitHub asset SHA-256 over HTTPS. The digest checks integrity against GitHub's metadata. The installer is currently unsigned.

To publish a stable build, set `kAppVersion` in `src/AnvilPlayer.App/include/AnvilPlayer/App/app_update.h` to `MAJOR.MINOR.PATCH`. Run `.\scripts\build-installer.ps1` with Inno Setup 6 installed. Attach the resulting `AnvilPlayer-MAJOR.MINOR.PATCH-x64-Setup.exe` to a GitHub release tagged `vMAJOR.MINOR.PATCH`. Verify its SHA-256 before marking the release latest.

## Build

Requirements:

- Visual Studio 2022 Build Tools with MSVC v143.
- Windows 10/11 SDK.
- Node.js 22 and `npm ci` in `src/AnvilPlayer.App/webui`.
- [FFmpeg shared SDK](third_party/ffmpeg/README.md) for Windows x64.
- Build the [optional libplacebo 7.387 runtime](third_party/libplacebo/README.md) before building the solution to enable GPU Dolby Vision composition through D3D11On12 and reference ST 2094-40 curves.

Build Debug x64:

```powershell
& "${env:ProgramFiles(x86)}\Microsoft Visual Studio\2022\BuildTools\MSBuild\Current\Bin\MSBuild.exe" AnvilPlayer.sln /m:1 /p:Configuration=Debug /p:Platform=x64
```

Run tests:

```powershell
.\x64\Debug\PlaybackCore.Tests.exe
```

Run the app:

```powershell
.\x64\Debug\AnvilPlayer.App.exe
```

Open a file from the command line:

```powershell
.\x64\Debug\AnvilPlayer.App.exe "D:\media\sample.mp4"
```

Open and autoplay a file:

```powershell
.\x64\Debug\AnvilPlayer.App.exe --play "D:\media\sample.mp4"
```

Override the runtime log level:

```powershell
.\x64\Debug\AnvilPlayer.App.exe --log-level debug
.\x64\Release\AnvilPlayer.App.exe --log-level info
```

Debug builds default to `debug` logging for development. Release builds default to `info` logging for normal use. Logs are written to `%TEMP%\anvil-player\anvil-player.log` and mirrored in the in-app Log inspector.
When `debug` logging is enabled, native playback also emits periodic `clock`, `video`, and `renderer` aggregates for queue depth, zero-copy counts, render/Present timing, SRV cache behavior, and subtitle overlay rebuilds.

Default playback uses the native FFmpeg/D3D12 video path.

```powershell
.\x64\Release\AnvilPlayer.App.exe --native-playback --play "D:\media\sample.mp4"
```

Use the embedded FFplay compatibility backend only as a fallback:

```powershell
.\x64\Release\AnvilPlayer.App.exe --external-playback --play "D:\media\sample.mp4"
```

Use the raw-frame development bridge only when comparing against the old in-player renderer:

```powershell
.\x64\Release\AnvilPlayer.App.exe --internal-playback --play "D:\media\sample.mp4"
```

## Current UI Direction

- Dark window and content surfaces.
- Dark-orange accent color for primary actions, progress, and emphasis.
- Rounded title bar, viewport, transport bar, buttons, panels, badges, and progress handle.
- Icon-first controls with hover tooltips.
- Inspector tabs for media, device, and playback log views.
- Default playback uses in-process FFmpeg software or D3D12VA hardware decoding.
- Embedded text/bitmap subtitles and same-folder external subtitles (`.srt`, `.ass`, `.ssa`, `.vtt`) are composited over the native D3D12 viewport.
- Subtitle selection is available from the transport subtitle menu, with `S` retained as a quick cycle shortcut.
- Audio uses in-process FFmpeg decode, `swresample`, and WASAPI shared-mode PCM output.
- The embedded `ffplay` child-window backend is retained behind `--external-playback` as a compatibility fallback.
- The development-only `--internal-playback` path uses an external `ffmpeg` raw-frame bridge; decoded frame arrival drives viewport redraws while the playback timer only updates transport state.
- The development-only raw-frame path also uses the native WASAPI audio path.
- Media information and settings panels share the same core settings model planned for later playback work.

## Next Engineering Step

Further validation of the native D3D12 path includes the following tasks.

1. Validate HDR10/HLG output and SDR tone mapping with real display samples.
2. Broaden subtitle regression coverage for bitmap formats, language switching, and ASS/SSA fallback behavior.
3. Expand WASAPI device selection, format fallback, and endpoint diagnostics.
