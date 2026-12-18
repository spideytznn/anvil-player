# FFmpeg shared SDK for Windows x64

Anvil Player builds with the 9.1 LGPL shared SDK and uses D3D12VA, libavfilter
and the dovi_split HEVC bitstream filter. Keep the same ABI for headers, .lib
files and runtime DLLs. The SDK is excluded from git.

The tested SDK is [n9.1-55-g7b14643730](https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-18-12-47/ffmpeg-n9.1-55-g7b14643730-win64-lgpl-shared-9.1.zip).
Its archive SHA-256 is df8dc661e5fcfe83ded255c2bd48114db3491e12c10553f54761ea18eebcbc6f.

For a fresh checkout, follow the Restore FFmpeg shared SDK step in
[CI](../../.github/workflows/ci.yml), using a local temporary folder for
RUNNER_TEMP. It verifies the latest 9.1 release archive against GitHub's digest.
For installer builds, also copy LICENSE.txt from the same archive. Preserve
this README when updating the SDK. Move old SDK folders out before updating.

- bin/ contains avcodec-63, avformat-63, avutil-61, avfilter-12, swscale-10,
  swresample-7, avdevice-63 and the ffmpeg, ffprobe and ffplay executables.
- include/ and lib/ supply the matching headers and import libraries.

Check availability with the bundled ffmpeg.exe -hide_banner -h bsf=dovi_split.
Rebuild both configurations after changing major versions.
