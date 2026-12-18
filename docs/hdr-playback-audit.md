# Anvil Player 高规格片源播放评估

2026-12-18 · Windows x64 · v1.1.0 升级前评估

后续实现、回归测试和限制见[高规格片源验证记录](hdr-playback-validation.md)。下文保留升级前的测试结果。

## 结论

保留 D3D12VA 和现有渲染器。先修正色彩与输出参数，再补齐 Profile 7 单轨双层输入。最后以真实片源对照决定是否把单层杜比视界的默认路径切到 GPU。升级前应分别记录片源格式、实际执行的处理步骤、显示输出模式。三者可能不同。

本次做了源码审查、运行库能力查询和合成元数据测试。没有更换运行库、修改播放逻辑或切换显示器模式。下文没有把着色器参数测试计作实屏验收。

## 1. 当前路径及限制

| 输入 | 本项目实际路径 | 限制 |
| --- | --- | --- |
| 系统杜比视界 | 满足设置、Windows HDR、扩展和显示能力条件且关闭插帧时，先尝试 Media Foundation，失败再回退 | 启动成功无法证明电视已切换为 DV，也无法证明 FEL 参与重建 |
| 单层 P5 / P8 | FFmpeg 路径优先用 libplacebo 滤镜处理 RPU。硬解帧会下载到主存，滤镜输出 RGB 后再上传 | 现有路径用于规避之前的偏色。上次普通 HEVC 的零拷贝数据不能外推到这里 |
| P7 独立双轨 | 寻找 EL-only 轨，第二个解码器可尝试 D3D12VA，以时间戳配对后进行重建 | 目前以 8 ms 为配对上限，选择首条符合条件的 EL 轨。多节目、跳转、缺帧需要单独检查 |
| P7 单轨双层 | 探测阶段能报告 BL+EL，窗口只在找到 EL-only 描述时启用第二路解码 | 当 demux 只暴露一条视频轨，当前链路不能从中拆出并重建 FEL。取决于 RPU 和基础层可用性，可能只有 BL+RPU 或 BL |
| HDR10+ | 解析 FFmpeg 动态元数据，使用首个窗口。显式曲线由 CPU 采为 16 点后交给着色器 | 统计型元数据的回退曲线未启用。Gaming 输出分支还会关闭显式曲线。多窗口未做分区处理 |

入口见 [主窗口](../src/AnvilPlayer.App/src/main_window.cpp) 的 `MediaHasDolbyVisionEnhancementStream` 与 `requestSystemDolbyVision`、[解码器](../src/AnvilPlayer.App/src/ffmpeg_video_decoder.cpp) 的 `ShouldUsePrimaryDoviLibplacebo`、`PublishFrame`、`OpenDolbyVisionEnhancementDecoder`、`AttachDolbyVisionEnhancementFrame`。独立的 [D3D11On12 桥](../src/AnvilPlayer.App/src/libplacebo_d3d12_bridge.cpp) 由环境变量选择，和 FFmpeg 滤镜是两条路径。

## 2. 优先修复的可复现问题

离线 C++ 探针链接当前 Release 的 `color_metadata_util.obj`，从 [D3D12 渲染器](../src/AnvilPlayer.App/src/d3d12_video_renderer.cpp) 原样取出常量结构、曲线采样及填充函数、亮度换算 lambda。Gaming 用布尔值模拟调用条件，未调用显卡输出接口。

| 用例 | 观测值 | 修复及验收 |
| --- | --- | --- |
| DV 矩阵分量 −4096/8192 | `RationalToDouble` 返回 0 | 在矩阵和有符号系数路径保留 −0.5。亮度等非负字段独立校验。浮点、定点副本和 GPU 常量都要检查 |
| DXGI 母版最大 1000、最小 0.005 尼特 | 写入 10000000 与 50 | 输入应分别编码为 1000 与 50。只改 DXGI，NVAPI 已分别转换 |
| HDR10+ 版本 1，单窗口，场景峰值 4000、目标 1000 尼特，无作者曲线 | 解析有效，`hdr10PlusA[0] = 0` | 让有效的统计信息参与目标屏亮度映射，或明确回退到 HDR10。日志须与渲染分支一致 |
| 同一输入加入作者曲线，膝点为 1/8、1/2 | 常规分支开关为 1，模拟 Gaming 时为 0 | 显式选择本地映射或经过验证的动态传输通道，输出模式切换本身不能证明动态数据送达 |

[FFmpeg 的 RPU 解码器](https://github.com/FFmpeg/FFmpeg/blob/n8.1.2/libavcodec/dovi_rpudec.c#L629-L641) 将两组矩阵解析为带符号系数。当前 [转换函数](../src/AnvilPlayer.App/src/color_metadata_util.cpp) 把负分子视为非法，直接影响读取这些矩阵的自研 shader 和桥接路径。不能据此外推 FFmpeg 内置滤镜或系统解码器也有同样问题。DXGI 两个单位见 [Microsoft 字段定义](https://learn.microsoft.com/en-us/windows/win32/api/dxgi1_5/ns-dxgi1_5-dxgi_hdr_metadata_hdr10)。

HDR10+ 无显式曲线时，解析器生成了膝点，但 `FillHdr10PlusConstants` 要求 `toneMappingPresent`。同时 `FillHdrToneCurveConstants` 看到有效 HDR10+ 就跳过自定义 HDR10 曲线。建议分开表示作者曲线、统计驱动曲线、静态回退、不可用四种状态。用 [libplacebo ST 2094-40](https://libplacebo.org/options/) 对照不同目标亮度，检查峰值变化、肤色和高光连续性。

当前 `hdr10PlusPayload` 只用于判断是否有数据，`ApplyHdr10PlusGaming` 仅收到窗口和静态颜色信息。[NVIDIA 将此能力定义为源端映射](https://docs.nvidia.com/nvapi/struct___n_v___h_d_r___c_a_p_a_b_i_l_i_t_i_e_s___v3.html)。[Windows 对交换链元数据的说明](https://learn.microsoft.com/en-us/windows/win32/api/dxgi1_5/nf-dxgi1_5-idxgiswapchain4-sethdrmetadata) 也未保证显示设备收到它。切勿仅据 EDID、输出模式或 API 成功返回显示“动态直通”。对于 DV 与 HDR10+ 同时存在的帧，原生 YUV shader 能依次调用两者。应为每帧选择一个主要动态映射策略，DV 失效时仅在基础层兼容的前提下回退 HDR10+。

## 3. 双层杜比视界的升级路线

本地 `avcodec-62.dll` 报告 62.28.102。`av_bsf_get_by_name` 能找到 `dovi_rpu` 和 `hevc_mp4toannexb`，找不到 `dovi_split`。本地独立 libplacebo DLL 报告 v7.371.0，头文件已有 `nlq_active`、`enhancement_layer`。不要把此 DLL 版本当作 FFmpeg 构建时链接的滤镜版本。

1. **分离探测与显示文案。** 在媒体模型中保存 profile、兼容 ID、BL/EL/RPU 标志、轨道关系、封装方式与置信度。区分单层、双轨、单轨交织、未确认。保留已有双轨路径，避免对同一轨重复拆层。
2. **引入 FFmpeg 9.1 进行并行验证。** [9.0 更新记录](https://github.com/FFmpeg/FFmpeg/blob/n9.1/Changelog) 已列出分层支持。[9.1 的库版本](https://www.ffmpeg.org/download.html) 跨 ABI，需一起重编头文件、导入库、DLL、应用及测试，检查安装包，不能直接改 DLL 文件名。若暂留 8.1，可评估 8.1.4 维护版，单独验证是否具备所需过滤器。
3. **单轨输入从压缩包拆分。** 对确认的 P7 为同一包建立两个独立引用，使用 [dovi_split](https://ffmpeg.org/ffmpeg-bitstream-filters.html#dovi_005fsplit) 的 `bl_rpu` 和 `el` 两个实例。默认 `bl` 会丢掉 RPU。解码器用各自的输出参数和时基，验证 [hvcE / EL 配置](https://github.com/FFmpeg/FFmpeg/blob/n9.1/libavcodec/bsf/dovi_split.c) 及 Annex B、长度前缀输入。若原始 RPU 在另一轨，按实际来源选取，避免重复套用。
4. **以同一时间线的显示时间配对。** 保留原始时间基，按 PTS 配合解码重排，跳转时刷新两套过滤器、解码器、待配对队列及历史 RPU，片尾把两路都排空。限制等待时间和显存占用，缺层时优先连续输出可用基础画面并记录原因。
5. **明确 MEL 与 FEL。** 依据残差开关、NLQ 参数和实际配对结果决定是否合成。非平凡残差且 shader 确实执行合成才计入 FEL 成功。确认没有有效残差的 MEL 可跳过多余的像素重建，仍需保存 RPU。
6. **用新 libplacebo 做参考。** [7.387.0](https://github.com/haasn/libplacebo/releases/tag/v7.387.0) 发布版包含 FEL 合成并调整了枢轴单位。当前 10 位桥接使用除以 1023 的值，新接口要除以 1024。对照 [官方 FFmpeg 映射](https://github.com/haasn/libplacebo/blob/v7.387.0/src/include/libplacebo/utils/libav_internal.h#L906-L948) 重做 NLQ 偏移、斜率、阈值和 `hdr_in_max`。保留自研 shader 的原有输入约定，分别验证。同步修改构建、动态加载及安装脚本中固定的 API 371。

## 4. 验收边界

- P5 和 P8 分开验证，覆盖 P8.1、P8.4 及带裁剪的 P010。用项目 [P5 基线](dv-baseline/BASELINE.md) 加真实 RPU 对比现有滤镜与 GPU 路径。记录每帧下载、上传字节和色差，等色彩对齐后再考虑默认零拷贝。
- P7 使用同一素材的单轨与双轨版本、带显著残差的 FEL 和 MEL 对照。逐帧记下有 RPU、收到 EL、成功配对、实际合成、回退各自的数量。FEL 开关对照应在预期区域产生差异，MEL 不应凭空出现残差。
- HDR10+ 覆盖作者曲线、仅统计、多窗口、双动态格式、元数据中断和恢复。分别在 SDR 与不同峰值 HDR 目标上检测是否重复映射。CM v4.0 当前只保留第一个 L8，后续保留全部目标，结合 L10 及显示能力选择并以参考输出验证。
- 对上述路径交叉测试跳转、暂停、切换屏幕和插帧。将 GPU 像素读回、播放器输出状态、接收端实测分开记录。未实测显示端时将直通状态标为未验证。
