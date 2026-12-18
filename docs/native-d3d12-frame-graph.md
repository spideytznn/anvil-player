# Native D3D12 Frame Graph

This document is the authoritative description of the native video path. The
older D3D11 handoff and phase-one documents are historical records only.

## Runtime invariants

- The application creates one `ID3D12Device` and gives it to FFmpeg's D3D12VA
  hardware context.
- Decode, preprocess compute, ML compute, graphics, and copy work use queues
  from that device. Preprocess and ML have separate compute queues so a long
  inference cannot delay an original decoded frame that is ready to present.
- Ordinary D3D12VA playback never creates a shared NT handle, cross-API fence, staging
  video texture, CPU pixel buffer, or dynamic video upload. The packaged
  libplacebo DV bridge is the sole D3D11On12 exception and
  still shares the original D3D12 device, queue, resources, and fences.
- Hardware frame copies share a decoded-surface lease. The render thread
  stores the last graphics and preprocess fence points on that lease. They
  retire with the AVFrame, including when the scheduler skips a frame.
  Unfinished cross-queue work uses GPU waits. Same-queue predecessors and
  completed producers need no additional wait packet.
- Color settings enter the render thread through the command mailbox. A
  frame uses a consistent snapshot for output selection and shader constants.
- The scheduler publishes an immutable frame before notifying the window.
  Acknowledging the message and acquiring that snapshot never requires the
  decode queue lock. Subtitle changes replace the snapshot and readers
  reject frames from a previous timeline.
- The scheduler waits for the next presentation deadline using a local
  high-resolution timer when available. Playback controls and arrivals to an
  empty queue wake it immediately. Audio-driven waits are capped at 10 ms.
- Seek increments the frame-graph epoch. Old work completes naturally and is
  recycled after its fence, but cannot be presented.

## Decode-to-present path

With interpolation off, the graphics shader samples D3D12VA surfaces directly.
The path through the compute queues below is for interpolation.

```text
FFmpeg demux -> D3D12VA NV12/P010 surface
             -> D3D12 compute crop/chroma/YUV/range/transfer/DV reconstruction
             -> application-owned FP16 NCHW tensor buffer
             -> Windows ML or DirectML DML1 executor
             -> application-owned FP16 RGB output buffer
             -> final D3D12 graphics composite (scale/tone map/subtitle/UI)
             -> scRGB/HDR or SDR swap chain
```

The decoder publishes a bounded look-ahead callback as soon as a decoded GPU
surface is ready. The renderer owns pair formation, preprocessing, inference,
cadence, composition, and presentation; interpolation is not a decoder
feature. The presentation queue independently schedules original frames.

Base NV12/P010 composition, subtitle/UI composition, and presentation become
ready before any interpolation model is loaded. When interpolation is enabled,
the renderer starts the lightweight tensor preprocessor and model executor on
a below-normal-priority background thread while original frames continue to
play. The executor is atomically published at a frame boundary and generated
frames join the existing cadence without restarting decode, audio, or the swap
chain. A session that leaves interpolation disabled never loads the model.

The preprocessor accepts arbitrary `t`. Display refresh and source frame rate
select a 1x-5x cadence. Deadline telemetry reduces the multiplier when the GPU
cannot finish generated frames in time and cautiously raises it after sustained
headroom. Generated frames are either shown between their two source frames or
dropped before the right endpoint; they are never presented out of order.
Admission is bounded to two outstanding model jobs. When the executor is full,
the renderer retains only the newest source endpoint and does not submit more
preprocess work, protecting the original-frame path from queue starvation.

## Software frames and sampling

For ordinary software decoding without interpolation, supported uncropped
YUV420P, YUV420P10LE, NV12 and P010LE frames keep their FFmpeg buffers until
presentation. The renderer validates the signed input strides and writes
directly to the mapped upload footprints. Planar U/V interleaving and the
10-bit shift happen during this write. A skipped frame costs no conversion.
The back-buffer fence protects reuse. A weak reference identifies redraws
of the same frame without keeping a decoder buffer alive.

Queue accounting includes FFmpeg padding. A single oversized 8K handoff can
borrow the unused enhancement allocation when EL decoding is disabled.
Unsupported layouts and software interpolation retain the RGB compatibility
path. Single-layer DV can use the decoder's libplacebo reference path.

Original frames and interpolation inputs share the YUV shader in
`yuv_sampling.h`. It decodes P010 as 10-bit codes in the upper bits of a
16-bit UNORM resource, honors signaled 4:2:0 siting and clamps filtering to
the visible crop. Reductions above 2:1 use four bilinear luma samples. The
Dolby Vision RPU reconstruction code keeps its separate sampling rules.

## Model executors

Both executors bind application-owned D3D12 buffers directly:

- `onnx_runtime_directml_dml1_d3d12` is the deterministic low-latency
  baseline. ONNX Runtime parses/optimizes the ONNX graph, while its DML1 API
  executes on the application's `IDMLDevice` and compute queue.
- `windows_ml_native_d3d12` uses `ILearningModelDeviceFactoryNative` and
  `ITensorStaticsNative` to create a Windows ML session and FP16 tensors from
  the same queue/resources. It is the fallback when DML1 graph deployment is
  unavailable.

Completion errors are recorded per fence value. A failed job cannot poison a
later successful frame, and failed jobs still signal completion so resource
recycling cannot deadlock.

## Dolby Vision and HDR

The internal interpolation domain is canonical BT.2020 PQ FP16. The shared
D3D12 reconstruction shader performs RPU polynomial/MMR reshaping, Profile 7
BL+EL residual composition, LINEAR_DZ NLQ reconstruction, FEL resampling, and
display-trim selection before interpolation. The final composite applies the
selected HDR/scRGB/SDR mapping; generated frames do not fabricate RPU data.

The large DV graphics and tensor-reconstruction shaders are demand-loaded only
after a frame carrying valid RPU/EL metadata arrives. Until the graphics PSO is
published, the base layer remains visible; until the DV tensor PSO is
published, only generated DV frames are bypassed. SDR and HDR10 playback never
pay the DV shader compilation cost.

Profile 7 EL/FEL composition is active when FFmpeg exposes the enhancement
layer as a decodable video stream. Containers that keep BL and EL multiplexed
inside one HEVC elementary stream still depend on FFmpeg exposing a separate
enhancement surface; the compositor cannot reconstruct pixels it was never
given. This input limitation is reported as `no_el_only_stream`, while the BL
RPU path remains active.

### libplacebo D3D12 interop

The packaged libplacebo API 387 renderer is selected by default. Set
`ANVIL_DOVI_LIBPLACEBO_D3D12=0` to disable it for driver diagnostics.
libplacebo has no native D3D12 backend, so the adapter creates a
D3D11On12 device on the application's existing D3D12 graphics queue. It wraps
the D3D12VA NV12/P010 base layer, an optional Profile 7 enhancement layer, and
the `R16G16B16A16_FLOAT` swap-chain buffer without copying pixels or creating
shared handles. The resource state contract is `COMMON -> COMMON` for decode
surfaces and `PRESENT -> PRESENT` for the back buffer.

Profiles 5 and 8 use libplacebo's BL+RPU reshape. Profile 7 uses BL+EL/FEL+NLQ
when FFmpeg provides a separate enhancement surface and the RPU contains a
non-trivial LINEAR_DZ mapping; otherwise it safely falls back to BL+RPU. The
target remains scRGB, so the existing D3D12 subtitle/UI overlay and swap-chain
presentation stages are unchanged.

Frame interpolation keeps using the native D3D12 reconstruction path so source
and generated frames stay in the same canonical BT.2020 PQ domain. Any bridge
load or per-frame rendering failure falls back to the native D3D12 DV shader.
Use `ANVIL_LIBPLACEBO_DLL` to test another API-compatible DLL explicitly.

## Overlay lifetime

Subtitle and UI bitmaps are CPU-authored in the native path.
Each swap-chain buffer owns persistent overlay textures and persistently mapped
upload buffers. Pixels are uploaded only when the bitmap serial/identity or
dimensions change; unchanged subtitles and UI are sampled without resource
creation or re-upload. They are drawn in the same graphics command list as the
final video composition.
