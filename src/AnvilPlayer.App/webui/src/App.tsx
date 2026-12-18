import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent, type ReactNode, type Ref } from 'react'
import { AnimatePresence, m } from 'motion/react'
import { depart, fade, fluid, reveal } from './motion'
import { SlidingPages } from './SlidingPages'
import { EpisodePanel, PlaybackInfo, SignalDetails, usePlaybackQueue, type QueueControls } from './player/PlaybackPanels'
import {
  Captions,
  Download,
  Folder,
  FolderOpen,
  History,
  Info,
  ListVideo,
  PanelRight,
  SkipBack,
  SkipForward,
  Maximize2,
  Minimize2,
  Monitor,
  Pause,
  Play,
  AlertTriangle,
  RotateCcw,
  ScrollText,
  Search,
  Settings,
  Square,
  Volume2,
  X
} from 'lucide-react'
import { applyAppearanceSettings } from './appearance'
import back10IconUrl from '../../assets/icons/back10.png'
import forward10IconUrl from '../../assets/icons/forward10.png'
import {
  clearPendingEmbyPlaybackReport,
  EMBY_PLAYBACK_REPORT_PENDING_EVENT,
  loadPendingEmbyPlaybackReport,
  receiveEmbyPlaybackReportFromNative,
  reportEmbyPlaybackProgress,
  reportEmbyPlaybackStarted,
  reportEmbyPlaybackStopped,
  type EmbyPlaybackReportRecord
} from './manager/embyClient'
import { applyDocumentLanguage, getInitialLanguage, saveUiLanguage, type UiLanguage } from './uiSettings'
import {
  postNativeCommand,
  subscribeNativeMessages,
  createPlayerStore,
  type AssrtSubtitleCandidate,
  type HdrToneCurvePoint,
  type MediaListItem,
  type NativeCommand,
  type PlayerState,
  type TrackOption
} from './nativeBridge'
import {
  clamp,
  compactPath,
  formatDelay,
  formatPercent,
  formatScale,
  formatSignedPixels,
  formatTime,
  HDR_CURVE_FOCUS_NITS,
  HDR_CURVE_FOCUS_UNIT,
  HDR_CURVE_MAX_NITS,
  rangeStyle,
  toneCurveNitsToUnit,
  toneCurveUnitToNits
} from './player/format'

const en = {
  appTitle: 'Anvil Player',
  none: 'None',
  noMediaLoaded: 'No media loaded',
  ready: 'Ready',
  openMedia: 'Open Media',
  showInspector: 'Show inspector',
  hideInspector: 'Hide inspector',
  openMediaLabel: 'Open media',
  settings: 'Settings',
  inspector: 'Inspector',
  recent: 'Recent',
  folder: 'Folder',
  media: 'Media',
  system: 'System',
  log: 'Log',
  currentFolder: 'Current Folder',
  mediaInfo: 'Media Info',
  recentPlayback: 'Recent Playback',
  noItems: 'No items',
  noLogEntries: 'No log entries',
  backend: 'Backend',
  volume: 'Volume',
  runtime: 'Runtime',
  container: 'Container',
  video: 'Video',
  audio: 'Audio',
  resolution: 'Resolution',
  frameRate: 'Frame rate',
  hardwareDecode: 'Hardware decoding',
  hardwareDecodeHint: 'Use D3D12VA when available. Turn off to force FFmpeg software decoding; changing this restarts the video session.',
  videoProcessing: 'Video processing',
  displayAndHdr: 'Display & HDR',
  playbackTiming: 'Playback timing',
  sessionInfo: 'Current session',
  frameInterpolation: 'GPU frame interpolation',
  frameInterpolationHint: 'Fixed 2x output within the display refresh-rate limit · current video',
  frameInterpolationResolution: 'Interpolation resolution',
  frameInterpolationResolutionHint: 'Maximum model resolution for larger sources. Higher values need substantially more GPU memory and compute.',
  frameInterpolationActual: 'Actual',
  frameInterpolationDynamicHdrUnavailable: 'Dynamic HDR and Dolby Vision are not supported yet.',
  refreshRateInterpolationBlocked: 'Unavailable while fixed 2x interpolation is enabled',
  refreshRateSync: 'Smart refresh-rate sync',
  refreshRateSyncHint: 'Current video only · applied in fullscreen',
  maximumRefreshMultiple: 'Maximum multiple',
  refreshRateUnavailableTitle: 'Exact refresh rate unavailable',
  refreshRateUnavailableBody: 'This display does not provide the exact refresh rate required by the current video. Desktop refresh rate will be kept for this fullscreen session.',
  confirm: 'OK',
  hdr: 'HDR',
  hdrControls: 'HDR controls',
  hdrOutput: 'HDR output',
  autoDisplayFormat: 'Automatically match display format',
  autoDisplayFormatHint: 'Match HDR to the video on all supported displays and restore each display’s original setting when playback ends.',
  hdrDisplayPeak: 'HDR display peak',
  hdrDisplayPeakHint: 'Used by every app-side HDR mapping path. Auto reads the current Windows display; unavailable data falls back to 1000 nits.',
  detectedPeak: 'Windows detected',
  displayMetadataPassthrough: 'Display metadata passthrough (Beta)',
  displayMetadataPassthroughHint: 'Pass HDR mastering display, MaxCLL, and MaxFALL metadata to the display.',
  dolbyVisionSystemPipelineExperimental: 'Dolby Vision passthrough (experimental)',
  dolbyVisionSystemPipelineExperimentalHint: 'Force Dolby Vision sources through Windows MediaEngine and Dolby Vision Extensions. Disable to use FFmpeg/libplacebo.',
  dolbyVisionSystemPipelineUnavailable: 'Windows HDR or Dolby Vision Extensions is unavailable; the FFmpeg/libplacebo path will be used.',
  dolbyVision: 'Dolby Vision',
  streams: 'Streams',
  available: 'Available',
  unavailable: 'Unavailable',
  on: 'On',
  off: 'Off',
  auto: 'Auto',
  stream: 'Stream',
  empty: 'Empty',
  stopped: 'Stopped',
  playing: 'Playing',
  paused: 'Paused',
  opening: 'Opening',
  error: 'Error',
  playbackFailed: 'Playback failed',
  playbackFailedHint: 'The player could not open this stream. The source may have rejected the request or the URL may have expired.',
  errorDetails: 'Details',
  retry: 'Retry',
  hdrCurve: 'HDR Curve',
  reset: 'Reset',
  zoom: 'Zoom',
  peak: 'Peak',
  nits: 'nits',
  language: 'Language',
  interfaceLanguage: 'Interface language',
  english: 'English',
  chinese: 'Chinese',
  back10: 'Back 10 seconds',
  pause: 'Pause',
  play: 'Play',
  forward10: 'Forward 10 seconds',
  stop: 'Stop',
  subtitles: 'Subtitles',
  subtitleTracks: 'Subtitle tracks',
  audioTracks: 'Audio tracks',
  audioPassthrough: 'Audio passthrough',
  audioPassthroughActive: 'Passthrough active',
  audioPassthroughPending: 'Will be negotiated when playback starts',
  audioPassthroughPcm: 'Fallback to PCM',
  audioPassthroughVolume: 'Volume is controlled by the TV or receiver',
  audioPassthroughUnsupportedCodec: 'The current codec cannot be passed through',
  audioPassthroughUnsupportedDevice: 'The output device does not accept this format',
  audioPassthroughExclusiveBusy: 'Exclusive audio is unavailable',
  audioPassthroughRateUnsupported: 'Passthrough requires 1.0x playback',
  audioPassthroughFailed: 'Passthrough unavailable',
  audioPassthroughRuntimeFailed: 'Passthrough output was interrupted',
  danmaku: 'Danmaku',
  addSubtitleFile: 'Add subtitle file...',
  onlineSubtitles: 'Online',
  assrtToken: 'ASSRT Token',
  assrtTokenHint: 'Get your personal token from the ASSRT account panel. It is encrypted for your Windows account.',
  saveToken: 'Save token',
  changeToken: 'Change token',
  clearToken: 'Clear token',
  subtitleSearchQuery: 'Movie title or release file name',
  searchSubtitles: 'Search subtitles',
  searchingSubtitles: 'Searching ASSRT...',
  subtitleNoResults: 'No matching subtitles found',
  subtitleSearchHint: 'Search by the full release file name for the best match.',
  subtitleDownload: 'Download and use',
  subtitleDownloading: 'Downloading subtitle...',
  subtitleLoaded: 'Subtitle loaded',
  assrtTokenSaved: 'ASSRT Token saved',
  addDanmakuFile: 'Add danmaku file...',
  delay: 'Delay',
  subtitleSize: 'Subtitle size',
  horizontalOffset: 'Horizontal offset',
  verticalOffset: 'Vertical offset',
  enableDanmaku: 'Enable danmaku',
  displayMode: 'Display mode',
  opacity: 'Opacity',
  speed: 'Speed',
  danmakuModeScroll: 'Scroll',
  danmakuModeTop: 'Top',
  danmakuModeBottom: 'Bottom',
  fileTypes: 'XML / JSON / ASS',
  enhanced: 'Enhanced',
  exitFullscreen: 'Exit fullscreen',
  fullscreen: 'Fullscreen',
  chineseSimplified: 'Chinese Simplified',
  chineseTraditional: 'Chinese Traditional',
  chineseTrack: 'Chinese',
  englishTrack: 'English',
  japaneseTrack: 'Japanese',
  koreanTrack: 'Korean',
  buffering: 'Buffering',
  waitingForNetwork: 'Waiting for network'
} as const

const zh: Record<keyof typeof en, string> = {
  hardwareDecode: '硬件解码',
  hardwareDecodeHint: '开启时优先使用 D3D12VA；关闭时强制使用 FFmpeg 软件解码。切换会重启当前视频会话。',
  appTitle: 'Anvil Player',
  none: '无',
  noMediaLoaded: '未加载媒体',
  ready: '就绪',
  openMedia: '打开媒体',
  showInspector: '显示检查器',
  hideInspector: '隐藏检查器',
  openMediaLabel: '打开媒体',
  settings: '设置',
  inspector: '检查器',
  recent: '最近',
  folder: '文件夹',
  media: '媒体',
  system: '系统',
  log: '日志',
  currentFolder: '当前文件夹',
  mediaInfo: '媒体信息',
  recentPlayback: '最近播放',
  noItems: '没有项目',
  noLogEntries: '没有日志',
  backend: '后端',
  volume: '音量',
  runtime: '运行时',
  container: '封装',
  video: '视频',
  audio: '音频',
  resolution: '分辨率',
  frameRate: '帧率',
  videoProcessing: '视频处理',
  displayAndHdr: '显示与 HDR',
  playbackTiming: '播放时序',
  sessionInfo: '当前会话',
  frameInterpolation: 'GPU 补帧',
  frameInterpolationHint: '刷新率上限内固定 2x 输出 · 仅当前视频',
  frameInterpolationResolution: '补帧推理分辨率',
  frameInterpolationResolutionHint: '仅限制更高分辨率片源的模型尺寸；档位越高，显存与算力开销越大。',
  frameInterpolationActual: '实际',
  frameInterpolationDynamicHdrUnavailable: '暂不支持动态 HDR 和杜比视界片源。',
  refreshRateInterpolationBlocked: 'GPU 补帧开启时不可用',
  refreshRateSync: '智能刷新率同步',
  refreshRateSyncHint: '仅当前视频 · 进入全屏时生效',
  maximumRefreshMultiple: '最大倍率刷新率',
  refreshRateUnavailableTitle: '缺少所需刷新率',
  refreshRateUnavailableBody: '当前显示器没有提供此视频所需的精确刷新率，本次全屏将保持桌面刷新率。',
  confirm: '确定',
  hdr: 'HDR',
  hdrControls: 'HDR 控制',
  hdrOutput: 'HDR 输出',
  autoDisplayFormat: '自动匹配显示格式',
  autoDisplayFormatHint: '根据片源切换播放器和所有支持 HDR 的屏幕，播放结束或关闭此功能时分别恢复各屏幕原有设置。',
  hdrDisplayPeak: 'HDR 显示峰值',
  hdrDisplayPeakHint: '用于所有由播放器处理的 HDR 映射。自动读取当前 Windows 显示器，读取不到时回退到 1000 尼特。',
  detectedPeak: 'Windows 检测值',
  displayMetadataPassthrough: '显示元数据直通（Beta）',
  displayMetadataPassthroughHint: '向显示设备传递 HDR 母版色域、MaxCLL 与 MaxFALL 元数据。',
  dolbyVisionSystemPipelineExperimental: '杜比视界直通（实验性）',
  dolbyVisionSystemPipelineExperimentalHint: '强制杜比视界片源使用 Windows MediaEngine 与 Dolby Vision Extensions；关闭时使用 FFmpeg/libplacebo。',
  dolbyVisionSystemPipelineUnavailable: 'Windows HDR 或 Dolby Vision Extensions 不可用，将使用 FFmpeg/libplacebo。',
  dolbyVision: '杜比视界',
  streams: '流',
  available: '可用',
  unavailable: '不可用',
  on: '开',
  off: '关',
  auto: '自动',
  stream: '流',
  empty: '空',
  stopped: '已停止',
  playing: '播放中',
  paused: '已暂停',
  opening: '打开中',
  error: '错误',
  playbackFailed: '播放失败',
  playbackFailedHint: '播放器无法打开这个视频流，可能是片源拒绝访问或播放地址已经失效。',
  errorDetails: '详情',
  retry: '重试',
  hdrCurve: 'HDR 曲线',
  reset: '重置',
  zoom: '放大',
  peak: '峰值',
  nits: '尼特',
  language: '语言',
  interfaceLanguage: '界面语言',
  english: 'English',
  chinese: '中文',
  back10: '后退 10 秒',
  pause: '暂停',
  play: '播放',
  forward10: '前进 10 秒',
  stop: '停止',
  subtitles: '字幕',
  subtitleTracks: '字幕轨',
  audioTracks: '音轨',
  audioPassthrough: '音频直通',
  audioPassthroughActive: '正在直通',
  audioPassthroughPending: '播放时将自动协商',
  audioPassthroughPcm: '已回退 PCM',
  audioPassthroughVolume: '音量由电视或功放控制',
  audioPassthroughUnsupportedCodec: '当前音频格式不支持直通',
  audioPassthroughUnsupportedDevice: '输出设备不接受此音频格式',
  audioPassthroughExclusiveBusy: '无法使用独占音频',
  audioPassthroughRateUnsupported: '直通仅支持 1.0 倍速',
  audioPassthroughFailed: '直通不可用',
  audioPassthroughRuntimeFailed: '直通输出已中断',
  danmaku: '弹幕',
  addSubtitleFile: '添加字幕文件...',
  onlineSubtitles: '在线字幕',
  assrtToken: 'ASSRT Token',
  assrtTokenHint: '请在 ASSRT 用户面板获取个人 Token。保存时会使用当前 Windows 账户加密。',
  saveToken: '保存 Token',
  changeToken: '更换 Token',
  clearToken: '清除 Token',
  subtitleSearchQuery: '片名或完整片源文件名',
  searchSubtitles: '搜索字幕',
  searchingSubtitles: '正在搜索 ASSRT…',
  subtitleNoResults: '没有找到匹配的字幕',
  subtitleSearchHint: '使用完整片源文件名搜索可以获得更准确的匹配。',
  subtitleDownload: '下载并使用',
  subtitleDownloading: '正在下载字幕…',
  subtitleLoaded: '字幕已加载',
  assrtTokenSaved: 'ASSRT Token 已保存',
  addDanmakuFile: '添加弹幕文件...',
  delay: '延迟',
  subtitleSize: '字幕大小',
  horizontalOffset: '水平偏移',
  verticalOffset: '垂直偏移',
  enableDanmaku: '启用弹幕',
  displayMode: '显示模式',
  opacity: '透明度',
  speed: '速度',
  danmakuModeScroll: '滚动',
  danmakuModeTop: '顶部',
  danmakuModeBottom: '底部',
  fileTypes: 'XML / JSON / ASS',
  enhanced: '增强',
  exitFullscreen: '退出全屏',
  fullscreen: '全屏',
  chineseSimplified: '简体中文',
  chineseTraditional: '繁体中文',
  chineseTrack: '中文',
  englishTrack: '英语',
  japaneseTrack: '日语',
  koreanTrack: '韩语',
  buffering: '缓冲中',
  waitingForNetwork: '等待网络'
}

const copy = { en, zh }

type Copy = Record<keyof typeof en, string>
type SubtitlePanel = 'subtitles' | 'online' | 'audio' | 'danmaku'

const EMBY_PROGRESS_REPORT_INTERVAL_MS = 10_000

interface ActiveEmbyPlaybackReport {
  report: EmbyPlaybackReportRecord
  matched: boolean
  started: boolean
  stopped: boolean
  lastProgressAt: number
  lastPositionMs: number
  lastPlaybackState: string
}

interface PlaybackUrlIdentity {
  normalized: string
  itemId: string
  mediaSourceId: string
}

function normalizePlaybackUrl(value: string): string {
  try {
    const url = new URL(value)
    for (const key of [...url.searchParams.keys()]) {
      if (/^(api_key|x-emby-token)$/i.test(key)) url.searchParams.delete(key)
    }
    return `${url.origin}${url.pathname}?${[...url.searchParams.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entryValue]) => `${key}=${entryValue}`)
      .join('&')}`.replace(/\?$/, '').toLowerCase()
  } catch {
    return value.trim().replace(/\\/g, '/').toLowerCase()
  }
}

function urlSearchParam(url: URL, name: string): string {
  const lowerName = name.toLowerCase()
  for (const [key, value] of url.searchParams.entries()) {
    if (key.toLowerCase() === lowerName) return value.trim().toLowerCase()
  }
  return ''
}

function decodeUrlPart(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function playbackUrlIdentity(value: string): PlaybackUrlIdentity {
  const normalized = normalizePlaybackUrl(value)
  try {
    const url = new URL(value)
    const pathMatch = /\/(?:videos|items)\/([^/?#]+)|\/users\/[^/?#]+\/items\/([^/?#]+)/i.exec(url.pathname)
    const itemId = decodeUrlPart(pathMatch?.[1] ?? pathMatch?.[2] ?? '').trim().toLowerCase()
    return {
      normalized,
      itemId: itemId || urlSearchParam(url, 'ItemId'),
      mediaSourceId: urlSearchParam(url, 'MediaSourceId')
    }
  } catch {
    return {
      normalized,
      itemId: '',
      mediaSourceId: ''
    }
  }
}

function sameToken(left?: string, right?: string): boolean {
  const a = left?.trim().toLowerCase() ?? ''
  const b = right?.trim().toLowerCase() ?? ''
  return Boolean(a && b && a === b)
}

function playbackPathMatchesEmbyReport(mediaPath: string, report: EmbyPlaybackReportRecord): boolean {
  const media = playbackUrlIdentity(mediaPath)
  const target = playbackUrlIdentity(report.target.url)
  if (!media.normalized || !target.normalized) return false
  if (media.normalized === target.normalized) return true

  const itemId = report.target.itemId.toLowerCase()
  if (sameToken(itemId, media.itemId) || sameToken(itemId, target.itemId)) return true
  if (sameToken(media.itemId, target.itemId)) {
    const mediaSourceId = report.target.mediaSourceId?.toLowerCase() ?? ''
    return !mediaSourceId || !media.mediaSourceId || sameToken(mediaSourceId, media.mediaSourceId)
  }
  return Boolean(itemId && media.normalized.includes(itemId) && target.normalized.includes(itemId))
}

function embyReportEventName(previousState: string, nextState: string): string {
  if (previousState === 'Playing' && nextState === 'Paused') return 'Pause'
  if (previousState === 'Paused' && nextState === 'Playing') return 'Unpause'
  return 'TimeUpdate'
}

function debugEmbyPlaybackReport(message: string): void {
  postNativeCommand({
    type: 'command',
    command: 'debugLog',
    message: `emby playback report ${message}`
  })
}

function stopActiveEmbyPlaybackReport(
  active: ActiveEmbyPlaybackReport | null,
  positionMs: number,
  failed: boolean,
  keepalive = false
): void {
  if (!active || active.stopped) return
  active.stopped = true
  const stoppedAt = Math.max(positionMs, active.lastPositionMs)
  active.lastPositionMs = stoppedAt
  clearPendingEmbyPlaybackReport(active.report.id)
  if (!active.started) return
  const finalProgress = stoppedAt > 0 && !keepalive
    ? reportEmbyPlaybackProgress(active.report, stoppedAt, false, failed ? 'PlaybackError' : 'TimeUpdate')
      .catch((error) => debugEmbyPlaybackReport(`final progress failed itemId=${active.report.target.itemId} error=${error instanceof Error ? error.message : String(error)}`))
    : Promise.resolve()
  void finalProgress
    .then(() => reportEmbyPlaybackStopped(active.report, stoppedAt, failed, keepalive))
    .then(() => debugEmbyPlaybackReport(`stopped itemId=${active.report.target.itemId} positionMs=${Math.round(stoppedAt)}`))
    .catch((error) => debugEmbyPlaybackReport(`stop failed itemId=${active.report.target.itemId} error=${error instanceof Error ? error.message : String(error)}`))
}

function createActiveEmbyPlaybackReport(report: EmbyPlaybackReportRecord): ActiveEmbyPlaybackReport {
  return {
    report,
    matched: false,
    started: false,
    stopped: false,
    lastProgressAt: 0,
    lastPositionMs: 0,
    lastPlaybackState: ''
  }
}

function useEmbyPlaybackReporting(state: PlayerState): void {
  const activeRef = useRef<ActiveEmbyPlaybackReport | null>(null)
  const pendingMatchRef = useRef<{ reportId: string; matched: boolean } | null>(null)
  const [pendingPulse, setPendingPulse] = useState(0)

  useEffect(() => {
    activeRef.current = null
    return () => {
      const active = activeRef.current
      if (!active?.started || active.stopped) return

      // The player WebView can be recreated while native playback keeps
      // running (for example after changing the certificate policy). Treating
      // a React/WebView teardown as the end of playback clears the persisted
      // report and leaves the continuing native session without heartbeats.
      // Keep the report pending so the replacement WebView can resume it, and
      // only flush the latest known position here. Real playback termination
      // is handled by the Stopped/Empty/Error state path below.
      void reportEmbyPlaybackProgress(
        active.report,
        active.lastPositionMs,
        active.lastPlaybackState === 'Paused',
        'TimeUpdate',
        true
      ).catch(() => {
        // Best effort during WebView teardown.
      })
    }
  }, [])

  useEffect(() => {
    const refreshPending = (): void => setPendingPulse((value) => value + 1)
    window.addEventListener(EMBY_PLAYBACK_REPORT_PENDING_EVENT, refreshPending)
    const retryTimer = window.setInterval(refreshPending, 1000)
    refreshPending()
    return () => {
      window.removeEventListener(EMBY_PLAYBACK_REPORT_PENDING_EVENT, refreshPending)
      window.clearInterval(retryTimer)
    }
  }, [])

  useEffect(() => {
    return subscribeNativeMessages((message) => {
      if (message.type !== 'playerClosing') return
      const active = activeRef.current
      if (!active?.started || active.stopped) return
      stopActiveEmbyPlaybackReport(active, active.lastPositionMs, false, true)
    })
  }, [])

  useEffect(() => {
    let active = activeRef.current
    if (active?.stopped) {
      activeRef.current = null
      active = null
    }
    const pending = loadPendingEmbyPlaybackReport()
    const pendingPathMatches = Boolean(pending && state.hasMedia && playbackPathMatchesEmbyReport(state.mediaPath, pending))
    const activePathMatches = Boolean(active && state.hasMedia && playbackPathMatchesEmbyReport(state.mediaPath, active.report))
    if (!pending || !state.hasMedia) {
      pendingMatchRef.current = null
    } else if (
      pendingMatchRef.current?.reportId !== pending.id ||
      pendingMatchRef.current.matched !== pendingPathMatches
    ) {
      pendingMatchRef.current = { reportId: pending.id, matched: pendingPathMatches }
      debugEmbyPlaybackReport(
        `${pendingPathMatches ? 'match' : 'no match'} itemId=${pending.target.itemId} mediaPath=${state.mediaPath.slice(0, 120)} reportUrl=${pending.target.url.slice(0, 120)}`
      )
    }

    if (active && pending && pending.id !== active.report.id && (!active.started || !active.matched || pendingPathMatches || (active.matched && state.hasMedia && !activePathMatches))) {
      if (active.started) {
        stopActiveEmbyPlaybackReport(active, active.lastPositionMs, false)
      }
      active = createActiveEmbyPlaybackReport(pending)
      activeRef.current = active
      debugEmbyPlaybackReport(`pending itemId=${pending.target.itemId}`)
    }

    if (!active) {
      if (!pending) return
      active = createActiveEmbyPlaybackReport(pending)
      activeRef.current = active
    }

    if (active.stopped) {
      activeRef.current = null
      return
    }

    if (active.matched && state.hasMedia && !activePathMatches) {
      const replacement = pending && pending.id !== active.report.id && pendingPathMatches ? pending : undefined
      stopActiveEmbyPlaybackReport(active, active.lastPositionMs, false)
      if (!replacement) {
        activeRef.current = null
        return
      }
      active = createActiveEmbyPlaybackReport(replacement)
      activeRef.current = active
      debugEmbyPlaybackReport(`switched itemId=${replacement.target.itemId}`)
    }

    const nextActivePathMatches = state.hasMedia && playbackPathMatchesEmbyReport(state.mediaPath, active.report)
    const matched = active.matched || nextActivePathMatches
    if (!matched) return
    active.matched = true

    const positionMs = Math.max(0, state.positionMs)
    if (state.playbackState !== 'Stopped' && state.playbackState !== 'Empty') {
      active.lastPositionMs = positionMs
    }

    if (!state.hasMedia || state.playbackState === 'Stopped' || state.playbackState === 'Empty' || state.playbackState === 'Error') {
      stopActiveEmbyPlaybackReport(active, positionMs, state.playbackState === 'Error')
      return
    }

    const now = Date.now()
    const paused = state.playbackState === 'Paused'
    const eventName = embyReportEventName(active.lastPlaybackState, state.playbackState)

    if (!active.started && (state.playbackState === 'Playing' || state.playbackState === 'Paused' || state.playbackState === 'Ready')) {
      active.started = true
      active.lastProgressAt = now
      active.lastPlaybackState = state.playbackState
      void reportEmbyPlaybackStarted(active.report, positionMs)
        .then(() => reportEmbyPlaybackProgress(active.report, positionMs, paused, 'TimeUpdate'))
        .then(() => debugEmbyPlaybackReport(`started itemId=${active.report.target.itemId}`))
        .catch((error) => debugEmbyPlaybackReport(`start failed itemId=${active.report.target.itemId} error=${error instanceof Error ? error.message : String(error)}`))
      return
    }

    if (!active.started) return

    const stateChanged = eventName !== 'TimeUpdate'
    const due = now - active.lastProgressAt >= EMBY_PROGRESS_REPORT_INTERVAL_MS
    if (stateChanged || due) {
      active.lastProgressAt = now
      void reportEmbyPlaybackProgress(active.report, positionMs, paused, eventName)
        .catch((error) => debugEmbyPlaybackReport(`progress failed itemId=${active.report.target.itemId} error=${error instanceof Error ? error.message : String(error)}`))
    }

    active.lastPlaybackState = state.playbackState
  }, [pendingPulse, state])
}

function displayTrackLabel(label: string, t: Copy): string {
  switch (label) {
    case 'Off': return t.off
    case 'Auto': return t.auto
    case 'Chinese Simplified': return t.chineseSimplified
    case 'Chinese Traditional': return t.chineseTraditional
    case 'Chinese': return t.chineseTrack
    case 'English': return t.englishTrack
    case 'Japanese': return t.japaneseTrack
    case 'Korean': return t.koreanTrack
    default: {
      const streamMatch = /^Stream\s+(.+)$/.exec(label)
      return streamMatch ? `${t.stream} ${streamMatch[1]}` : label
    }
  }
}

interface RectSnapshot {
  left: number
  top: number
  width: number
  height: number
}

const DEFAULT_SUBTITLE_ANCHOR: RectSnapshot = {
  left: 0,
  top: 0,
  width: 30,
  height: 30
}

function rectSnapshotFromElement(element: HTMLElement | null): RectSnapshot {
  if (!element) return DEFAULT_SUBTITLE_ANCHOR
  const rect = element.getBoundingClientRect()
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height
  }
}

function audioPassthroughStatus(state: PlayerState, t: Copy): string {
  if (!state.audioPassthroughRequested) return t.off
  if (state.audioPassthroughActive) {
    return state.audioPassthroughCodec
      ? `${t.audioPassthroughActive} · ${state.audioPassthroughCodec}`
      : t.audioPassthroughActive
  }
  if (state.audioPassthroughReason === 'pending' || state.audioPassthroughReason === 'negotiating') {
    return t.audioPassthroughPending
  }
  let reason = t.audioPassthroughFailed
  if (state.audioPassthroughReason === 'unsupported_codec') reason = t.audioPassthroughUnsupportedCodec
  else if (state.audioPassthroughReason === 'endpoint_format_unsupported') reason = t.audioPassthroughUnsupportedDevice
  else if (state.audioPassthroughReason === 'exclusive_mode_unavailable') reason = t.audioPassthroughExclusiveBusy
  else if (state.audioPassthroughReason === 'playback_rate_unsupported') reason = t.audioPassthroughRateUnsupported
  else if (state.audioPassthroughReason === 'runtime_write_failed' || state.audioPassthroughReason === 'runtime_failed') reason = t.audioPassthroughRuntimeFailed
  return `${t.audioPassthroughPcm} · ${reason}`
}

function useLocalPlaybackReporting(state: PlayerState): void {
  const lastPostedRef = useRef({ path: '', at: 0, positionMs: -1, playbackState: '' })
  const embyItemRef = useRef({ path: '', itemId: '' })
  useEffect(() => {
    if (!state.hasMedia || !state.mediaPath || state.durationMs <= 0) return
    const now = Date.now()
    const last = lastPostedRef.current
    const stateChanged = last.path !== state.mediaPath || last.playbackState !== state.playbackState
    const distance = Math.abs(state.positionMs - last.positionMs)
    if (!stateChanged && (distance === 0 || (distance < 5000 && now - last.at < 5000))) return
    const pendingEmbyReport = loadPendingEmbyPlaybackReport()
    if (pendingEmbyReport && playbackPathMatchesEmbyReport(state.mediaPath, pendingEmbyReport)) {
      embyItemRef.current = {
        path: state.mediaPath,
        itemId: pendingEmbyReport.target.itemId
      }
    } else if (embyItemRef.current.path !== state.mediaPath) {
      embyItemRef.current = { path: state.mediaPath, itemId: '' }
    }
    lastPostedRef.current = { path: state.mediaPath, at: now, positionMs: state.positionMs, playbackState: state.playbackState }
    postNativeCommand({
      type: 'command',
      command: 'localPlaybackProgress',
      path: state.mediaPath,
      providerItemId: embyItemRef.current.itemId || undefined,
      positionMs: state.positionMs,
      durationMs: state.durationMs,
      playbackState: state.playbackState
    })
  }, [state.durationMs, state.hasMedia, state.mediaPath, state.playbackState, state.positionMs])
}

function layoutSnapshotFromElement(element: HTMLElement | null): RectSnapshot {
  if (!element) return DEFAULT_SUBTITLE_ANCHOR
  if (element.offsetWidth > 0 && element.offsetHeight > 0) {
    return {
      left: element.offsetLeft,
      top: element.offsetTop,
      width: element.offsetWidth,
      height: element.offsetHeight
    }
  }
  return rectSnapshotFromElement(element)
}

function clampPanelPosition(value: number, size: number, viewportSize: number, margin: number): number {
  const max = Math.max(margin, viewportSize - size - margin)
  return clamp(value, margin, max)
}

function subtitlePopoverLayout(anchor: RectSnapshot): { left: number; top: number; width: number; height: number } {
  const viewportWidth = window.innerWidth || 1280
  const viewportHeight = window.innerHeight || 720
  const compact = viewportWidth <= 900 || viewportHeight <= 560
  const margin = compact ? 10 : 16
  const width = Math.min(compact ? 380 : 420, Math.max(280, viewportWidth - margin * 2))
  const height = Math.min(compact ? 480 : 430, Math.max(260, viewportHeight - (compact ? 126 : 152)))
  return {
    left: clampPanelPosition(anchor.left + anchor.width - width, width, viewportWidth, margin),
    top: clampPanelPosition(anchor.top + anchor.height - height, height, viewportHeight, margin),
    width,
    height
  }
}

function postSubtitleGeometry(anchor: RectSnapshot): void {
  const popover = subtitlePopoverLayout(anchor)
  postNativeCommand({
    type: 'command',
    command: 'subtitleGeometry',
    scale: window.devicePixelRatio || 1,
    anchorLeft: anchor.left,
    anchorTop: anchor.top,
    anchorWidth: anchor.width,
    anchorHeight: anchor.height,
    popoverLeft: popover.left,
    popoverTop: popover.top,
    popoverWidth: popover.width,
    popoverHeight: popover.height
  })
}

function postTransportGeometry(bounds: RectSnapshot): void {
  postNativeCommand({
    type: 'command',
    command: 'transportGeometry',
    scale: window.devicePixelRatio || 1,
    left: bounds.left,
    top: bounds.top,
    width: bounds.width,
    height: bounds.height
  })
}

function postVideoGeometry(bounds: RectSnapshot): void {
  postNativeCommand({
    type: 'command',
    command: 'videoGeometry',
    scale: window.devicePixelRatio || 1,
    left: bounds.left,
    top: bounds.top,
    width: bounds.width,
    height: bounds.height
  })
}

function danmakuModeLabel(mode: number, t: Copy): string {
  switch (mode) {
    case 1: return t.danmakuModeTop
    case 2: return t.danmakuModeBottom
    default: return t.danmakuModeScroll
  }
}

function formatNits(nits: number, t: Copy): string {
  return `${Math.round(nits)} ${t.nits}`
}

function formatInterpolationMultiplier(value: number): string {
  const rounded = Math.round(Math.max(1, Math.min(5, value || 1)) * 10) / 10
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}x`
}

function OptionalControl({ visible, children }: { visible: boolean; children: ReactNode }): JSX.Element {
  return (
    <AnimatePresence initial={false}>
      {visible && (
        <m.span className="optional-control"
          initial={{ width: 0, opacity: 0, scale: 0.75 }}
          animate={{ width: 'auto', opacity: 1, scale: 1 }}
          exit={{ width: 0, opacity: 0, scale: 0.75, pointerEvents: 'none', transition: { duration: 0.16, ease: depart } }}
          transition={{ duration: 0.32, ease: fluid }}>
          {children}
        </m.span>
      )}
    </AnimatePresence>
  )
}

function IconButton({
  label,
  children,
  active = false,
  primary = false,
  disabled = false,
  subtitleToggle = false,
  buttonRef,
  onClick
}: {
  label: string
  children: ReactNode
  active?: boolean
  primary?: boolean
  disabled?: boolean
  subtitleToggle?: boolean
  buttonRef?: Ref<HTMLButtonElement>
  onClick: () => void
}): JSX.Element {
  return (
    <button
      ref={buttonRef}
      type="button"
      className={`line-button icon-button ${primary ? 'is-primary' : ''} ${active ? 'is-active' : ''}`}
      aria-label={label}
      title={label}
      data-subtitle-toggle={subtitleToggle ? 'true' : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

function InfoRow({ label, value, emptyLabel }: { label: string; value: ReactNode; emptyLabel: string }): JSX.Element {
  const displayValue = value === null || value === undefined || value === '' ? emptyLabel : value
  return (
    <div className="info-row">
      <span>{label}</span>
      <strong>{displayValue}</strong>
    </div>
  )
}

type HdrCurveBatchCommand = Extract<NativeCommand, { command: 'setHdrToneCurvePoints' }>

interface HdrCurveDrag {
  pointIndex: number
  group: boolean
  selectedIndexes: number[]
  startPointerNits: number
  startOutputs: Map<number, number>
}

interface HdrCurveRangeSelection {
  startX: number
  currentX: number
}

function HdrCurveEditor({ state, t }: { state: PlayerState; t: Copy }): JSX.Element | null {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const [dragging, setDragging] = useState<HdrCurveDrag | null>(null)
  const [selectedPointIndexes, setSelectedPointIndexes] = useState<number[]>([])
  const [rangeSelection, setRangeSelection] = useState<HdrCurveRangeSelection | null>(null)
  const points = [...state.hdrToneCurve].sort((a, b) => a.index - b.index)

  useEffect(() => {
    setSelectedPointIndexes((current) => {
      const next = current.filter((index) => index > 0 && points.some((point) => point.index === index))
      return next.length === current.length ? current : next
    })
  }, [points])

  if (!state.hdrToneCurveAvailable || points.length === 0) {
    return null
  }

  const viewWidth = 320
  const viewHeight = 178
  const plot = { left: 42, top: 14, width: 252, height: 118 }
  const gridTicks = [0, 250, 500, 750, 1000, 2000, 4000]
  const defaultCurve = [
    { inputNits: 0, outputNits: 0 },
    { inputNits: 50, outputNits: 50 },
    { inputNits: 100, outputNits: 100 },
    { inputNits: 250, outputNits: 235 },
    { inputNits: 400, outputNits: 360 },
    { inputNits: 700, outputNits: 540 },
    { inputNits: 1000, outputNits: 700 },
    { inputNits: 2000, outputNits: 880 },
    { inputNits: 4000, outputNits: 1000 }
  ]

  const pointLimits = (pointIndex: number): { min: number; max: number } => {
    const point = points.find((candidate) => candidate.index === pointIndex)
    if (!point) return { min: 0, max: HDR_CURVE_MAX_NITS }
    const previous = points.find((candidate) => candidate.index === point.index - 1)
    const next = points.find((candidate) => candidate.index === point.index + 1)
    return {
      min: previous ? previous.outputNits : 0,
      max: next ? next.outputNits : HDR_CURVE_MAX_NITS
    }
  }

  const xForNits = (nits: number): number => plot.left + toneCurveNitsToUnit(nits) * plot.width
  const yForNits = (nits: number): number => plot.top + (1 - toneCurveNitsToUnit(nits)) * plot.height
  const pointByIndex = (pointIndex: number): HdrToneCurvePoint | undefined => points.find((point) => point.index === pointIndex)
  const svgPoint = (event: PointerEvent<Element>): { x: number; y: number } => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return { x: plot.left, y: plot.top + plot.height }
    }
    return {
      x: ((event.clientX - rect.left) / rect.width) * viewWidth,
      y: ((event.clientY - rect.top) / rect.height) * viewHeight
    }
  }
  const pointerOutputNits = (event: PointerEvent<Element>): number => {
    const local = svgPoint(event)
    const unitY = 1 - clamp((local.y - plot.top) / plot.height, 0, 1)
    return toneCurveUnitToNits(unitY)
  }
  const sendPointFromPointer = (pointIndex: number, event: PointerEvent<Element>): void => {
    const limits = pointLimits(pointIndex)
    const outputNits = clamp(Math.round(pointerOutputNits(event)), limits.min, Math.max(limits.min, limits.max))
    postNativeCommand({ type: 'command', command: 'setHdrToneCurvePoint', index: pointIndex, outputNits })
  }
  const postPointOutputs = (outputs: Map<number, number>): void => {
    if (outputs.size === 0) return
    const command: HdrCurveBatchCommand = { type: 'command', command: 'setHdrToneCurvePoints' }
    outputs.forEach((outputNits, pointIndex) => {
      switch (pointIndex) {
      case 1:
        command.output1 = outputNits
        break
      case 2:
        command.output2 = outputNits
        break
      case 3:
        command.output3 = outputNits
        break
      case 4:
        command.output4 = outputNits
        break
      case 5:
        command.output5 = outputNits
        break
      case 6:
        command.output6 = outputNits
        break
      case 7:
        command.output7 = outputNits
        break
      case 8:
        command.output8 = outputNits
        break
      default:
        break
      }
    })
    postNativeCommand(command)
  }
  const clampSelectionDelta = (selectedIndexes: number[], startOutputs: Map<number, number>, desiredDelta: number): number => {
    const selectedSet = new Set(selectedIndexes)
    let minDelta = -HDR_CURVE_MAX_NITS
    let maxDelta = HDR_CURVE_MAX_NITS

    selectedIndexes.forEach((pointIndex) => {
      const startOutput = startOutputs.get(pointIndex) ?? pointByIndex(pointIndex)?.outputNits ?? 0
      const previous = pointByIndex(pointIndex - 1)
      const next = pointByIndex(pointIndex + 1)
      const lower = previous && !selectedSet.has(previous.index) ? previous.outputNits : 0
      const upper = next && !selectedSet.has(next.index) ? next.outputNits : HDR_CURVE_MAX_NITS
      minDelta = Math.max(minDelta, lower - startOutput)
      maxDelta = Math.min(maxDelta, upper - startOutput)
    })

    return clamp(desiredDelta, minDelta, Math.max(minDelta, maxDelta))
  }
  const sendDragFromPointer = (drag: HdrCurveDrag, event: PointerEvent<Element>): void => {
    if (!drag.group) {
      sendPointFromPointer(drag.pointIndex, event)
      return
    }

    const desiredDelta = Math.round(pointerOutputNits(event) - drag.startPointerNits)
    const delta = clampSelectionDelta(drag.selectedIndexes, drag.startOutputs, desiredDelta)
    const outputs = new Map<number, number>()
    drag.selectedIndexes.forEach((pointIndex) => {
      const startOutput = drag.startOutputs.get(pointIndex)
      if (startOutput !== undefined) {
        outputs.set(pointIndex, Math.round(clamp(startOutput + delta, 0, HDR_CURVE_MAX_NITS)))
      }
    })
    postPointOutputs(outputs)
  }
  const pointIndexesInRange = (leftX: number, rightX: number): number[] => {
    const rangeLeft = Math.min(leftX, rightX) - 4
    const rangeRight = Math.max(leftX, rightX) + 4
    return points
      .filter((point) => point.index > 0)
      .filter((point) => {
        const x = xForNits(point.inputNits)
        return x >= rangeLeft && x <= rangeRight
      })
      .map((point) => point.index)
  }
  const rangeXFromPointer = (event: PointerEvent<Element>): number => {
    const local = svgPoint(event)
    return clamp(local.x, plot.left, plot.left + plot.width)
  }
  const beginRangeSelection = (event: PointerEvent<Element>): boolean => {
    if (event.button !== 0 || !event.shiftKey) return false
    const local = svgPoint(event)
    if (
      local.x < plot.left ||
      local.x > plot.left + plot.width ||
      local.y < plot.top ||
      local.y > plot.top + plot.height
    ) {
      return false
    }

    event.preventDefault()
    event.stopPropagation()
    svgRef.current?.setPointerCapture(event.pointerId)
    const x = rangeXFromPointer(event)
    setDragging(null)
    setRangeSelection({ startX: x, currentX: x })
    setSelectedPointIndexes(pointIndexesInRange(x, x))
    return true
  }
  const updateRangeSelection = (event: PointerEvent<Element>): void => {
    if (!rangeSelection) return
    const x = rangeXFromPointer(event)
    setRangeSelection({ ...rangeSelection, currentX: x })
    setSelectedPointIndexes(pointIndexesInRange(rangeSelection.startX, x))
  }
  const beginPointDrag = (point: HdrToneCurvePoint, event: PointerEvent<Element>): void => {
    if (point.index === 0 || event.button !== 0 || event.shiftKey) return
    event.preventDefault()
    event.stopPropagation()

    const clickedSelected = selectedPointIndexes.includes(point.index)
    const group = clickedSelected && selectedPointIndexes.length > 1
    const selectedIndexes = group ? selectedPointIndexes : [point.index]
    const startOutputs = new Map(
      selectedIndexes.map((pointIndex) => [pointIndex, pointByIndex(pointIndex)?.outputNits ?? 0] as const)
    )

    svgRef.current?.setPointerCapture(event.pointerId)
    if (!group) {
      setSelectedPointIndexes([point.index])
    }
    const nextDrag = {
      pointIndex: point.index,
      group,
      selectedIndexes,
      startPointerNits: pointerOutputNits(event),
      startOutputs
    }
    setDragging(nextDrag)
    if (!group) {
      sendPointFromPointer(point.index, event)
    }
  }
  const curvePath = points.map((point) => `${xForNits(point.inputNits)},${yForNits(point.outputNits)}`).join(' ')
  const referencePath = defaultCurve.map((point) => `${xForNits(point.inputNits)},${yForNits(point.outputNits)}`).join(' ')
  const selectedSet = new Set(selectedPointIndexes)
  const selectionBand = rangeSelection
    ? {
        x: Math.min(rangeSelection.startX, rangeSelection.currentX),
        width: Math.abs(rangeSelection.currentX - rangeSelection.startX)
      }
    : null

  return (
    <div className="control-group hdr-curve">
      <div className="control-title with-action">
        <span>{t.hdrCurve}</span>
        <div className="curve-actions">
          <button className="line-button mini-text-button" type="button" onClick={() => postNativeCommand({ type: 'command', command: 'resetHdrToneCurve' })}>
            <RotateCcw size={13} />
            <span>{t.reset}</span>
          </button>
          <button className="line-button mini-text-button" type="button" onClick={() => postNativeCommand({ type: 'command', command: 'toggleHdrToneCurveExpanded' })}>
            <Maximize2 size={13} />
            <span>{t.zoom}</span>
          </button>
        </div>
      </div>
      <div className="curve-summary">
        <span>{t.peak}</span>
        <strong>{formatNits(state.hdrToneCurvePeakNits, t)}</strong>
      </div>
      <svg
        ref={svgRef}
        className="hdr-chart"
        viewBox={`0 0 ${viewWidth} ${viewHeight}`}
        role="img"
        aria-label={t.hdrCurve}
        onPointerDownCapture={(event) => {
          beginRangeSelection(event)
        }}
        onPointerDown={(event) => {
          if (event.button !== 0 || event.shiftKey || selectedPointIndexes.length === 0) return
          const target = event.target
          if (target instanceof Element && target.closest('[data-hdr-point="true"]')) return
          setSelectedPointIndexes([])
        }}
        onPointerMove={(event) => {
          if (rangeSelection) {
            updateRangeSelection(event)
            return
          }
          if (dragging) {
            sendDragFromPointer(dragging, event)
          }
        }}
        onPointerUp={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId)
          }
          if (rangeSelection) {
            updateRangeSelection(event)
            setRangeSelection(null)
            return
          }
          if (dragging) {
            sendDragFromPointer(dragging, event)
            setDragging(null)
          }
        }}
        onPointerCancel={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId)
          }
          setRangeSelection(null)
          setDragging(null)
        }}
      >
        <rect x={plot.left} y={plot.top} width={plot.width} height={plot.height} rx="6" />
        {gridTicks.map((tick) => {
          const x = xForNits(tick)
          const y = yForNits(tick)
          return (
            <g key={tick} className={tick === 0 || tick === 1000 ? 'major' : undefined}>
              <line x1={x} y1={plot.top} x2={x} y2={plot.top + plot.height} />
              <line x1={plot.left} y1={y} x2={plot.left + plot.width} y2={y} />
              <text x={x} y={plot.top + plot.height + 17} textAnchor="middle">{tick >= 1000 ? `${tick / 1000}k` : tick}</text>
              <text x={plot.left - 8} y={y + 4} textAnchor="end">{tick >= 1000 ? `${tick / 1000}k` : tick}</text>
            </g>
          )
        })}
        {selectionBand && selectionBand.width > 0 && <rect className="selection-band" x={selectionBand.x} y={plot.top} width={selectionBand.width} height={plot.height} rx="4" />}
        <polyline className="reference" points={referencePath} />
        <polyline className="curve" points={curvePath} />
        {points.map((point) => {
          const active = dragging?.pointIndex === point.index
          const selected = selectedSet.has(point.index)
          return (
            <g key={point.index}>
              <circle
                className="hit-target"
                data-hdr-point="true"
                cx={xForNits(point.inputNits)}
                cy={yForNits(point.outputNits)}
                r={12}
                onPointerDown={(event) => beginPointDrag(point, event)}
              />
              <circle
                className={`${point.index === 0 ? 'is-anchor' : ''} ${selected ? 'is-selected' : ''} ${active ? 'is-active' : ''}`}
                data-hdr-point="true"
                cx={xForNits(point.inputNits)}
                cy={yForNits(point.outputNits)}
                r={active ? 5.5 : (selected ? 5 : 4.25)}
                onPointerDown={(event) => beginPointDrag(point, event)}
              >
                <title>{`${Math.round(point.inputNits)} -> ${Math.round(point.outputNits)} ${t.nits}`}</title>
              </circle>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

function PassthroughSetting({
  label,
  hint,
  enabled,
  available = true,
  unavailableHint,
  onChange,
  t
}: {
  label: string
  hint: string
  enabled: boolean
  available?: boolean
  unavailableHint?: string
  onChange: (enabled: boolean) => void
  t: Copy
}): JSX.Element {
  return (
    <div className={`refresh-rate-setting ${available ? '' : 'is-unavailable'}`}>
      <div>
        <strong>{label}</strong>
        <small>{available ? hint : (unavailableHint || hint)}</small>
      </div>
      <button
        className={`refresh-rate-toggle ${enabled ? 'is-active' : ''}`}
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={label}
        disabled={!available}
        aria-disabled={!available}
        onClick={() => onChange(!enabled)}
      >
        <span className="refresh-rate-toggle-track" aria-hidden="true">
          <span className="refresh-rate-toggle-thumb" />
        </span>
        <span className="refresh-rate-toggle-label">{enabled ? t.on : t.off}</span>
      </button>
    </div>
  )
}

function InterpolationResolutionSetting({
  maximumHeight,
  t
}: {
  maximumHeight: number
  t: Copy
}): JSX.Element {
  return (
    <div className="interpolation-resolution-setting">
      <div>
        <strong>{t.frameInterpolationResolution}</strong>
        <small>{t.frameInterpolationResolutionHint}</small>
      </div>
      <div className="interpolation-resolution-options" role="group" aria-label={t.frameInterpolationResolution}>
        {[1080, 1440, 2160].map((height) => (
          <button
            key={height}
            className={maximumHeight === height ? 'is-active' : ''}
            type="button"
            aria-pressed={maximumHeight === height}
            onClick={() => postNativeCommand({
              type: 'command',
              command: 'setFrameInterpolationMaximumHeight',
              maximumHeight: height
            })}
          >
            {height}p
          </button>
        ))}
      </div>
    </div>
  )
}

function HdrDisplayPeakSetting({ state, t }: { state: PlayerState; t: Copy }): JSX.Element {
  const passthroughActive = state.displayMetadataPassthrough ||
    (state.dolbyVisionMedia && state.dolbyVisionSystemPipelineExperimental)
  const manualValue = Math.max(100, Math.min(10000,
    state.hdrDisplayPeakAutomatic ? state.hdrDisplayPeakEffectiveNits : state.hdrDisplayPeakConfiguredNits))
  const detectedLabel = state.hdrDisplayPeakDetectedNits > 0
    ? `${t.detectedPeak}: ${formatNits(state.hdrDisplayPeakDetectedNits, t)}`
    : `${t.detectedPeak}: ${t.unavailable} · ${formatNits(1000, t)}`

  const setPeak = (peakNits: number) => {
    postNativeCommand({
      type: 'command',
      command: 'setDisplayPeakBrightness',
      peakNits: Math.max(100, Math.min(10000, Math.round(peakNits)))
    })
  }

  return (
    <div className={`hdr-display-peak-setting ${passthroughActive ? 'is-disabled' : ''}`}>
      <div className="hdr-display-peak-header">
        <div>
          <strong>{t.hdrDisplayPeak}</strong>
          <small>{t.hdrDisplayPeakHint}</small>
          <small>{detectedLabel}</small>
        </div>
        <button
          className={`peak-auto-button ${state.hdrDisplayPeakAutomatic ? 'is-active' : ''}`}
          type="button"
          disabled={passthroughActive}
          aria-pressed={state.hdrDisplayPeakAutomatic}
          onClick={() => postNativeCommand({
            type: 'command',
            command: 'setDisplayPeakBrightness',
            peakNits: state.hdrDisplayPeakAutomatic ? manualValue : 0
          })}
        >
          {t.auto}
        </button>
      </div>
      <div className={`hdr-display-peak-controls ${state.hdrDisplayPeakAutomatic || passthroughActive ? 'is-disabled' : ''}`}>
        <input
          type="range"
          min="100"
          max="4000"
          step="50"
          value={Math.min(4000, manualValue)}
          disabled={state.hdrDisplayPeakAutomatic || passthroughActive}
          aria-label={t.hdrDisplayPeak}
          onChange={(event) => setPeak(Number(event.currentTarget.value))}
        />
        <input
          className="hdr-display-peak-number"
          type="number"
          min="100"
          max="10000"
          step="50"
          value={manualValue}
          disabled={state.hdrDisplayPeakAutomatic || passthroughActive}
          onChange={(event) => setPeak(Number(event.currentTarget.value))}
        />
        <span>{t.nits}</span>
      </div>
      <div className="hdr-display-peak-effective">
        <span>{state.hdrDisplayPeakAutomatic ? t.auto : t.peak}</span>
        <strong>{formatNits(state.hdrDisplayPeakEffectiveNits, t)}</strong>
      </div>
    </div>
  )
}

function TopBar({ state, t, controls, showQueue, toggleQueue, showInfo, toggleInfo }: {
  state: PlayerState
  t: Copy
  controls: QueueControls
  showQueue: boolean
  toggleQueue: () => void
  showInfo: boolean
  toggleInfo: () => void
}): JSX.Element {
  const { queue } = controls
  const episode = queue?.episodes[queue.current]
  const zh = state.uiLanguage === 'zh'
  const title = queue?.title || (state.hasMedia ? state.mediaName : '')
  const drag = (target: EventTarget) => state.customTitleBar && target instanceof Element && !target.closest('button')
  return (
    <header className="topbar"
      onPointerDown={(event) => {
        if (event.button === 0 && drag(event.target)) postNativeCommand({ type: 'command', command: 'beginWindowDrag' })
      }}
      onDoubleClick={(event) => {
        if (drag(event.target)) postNativeCommand({ type: 'command', command: 'toggleMaximizeWindow' })
      }}>
      <div className="brand-area">
        <img className="brand-mark" src="./app-icon.png" alt="" draggable={false} />
        <div className="brand-name">Anvil Player</div>
      </div>
      <div className="top-media">
        <AnimatePresence mode="wait" initial={false}>
          <m.div {...reveal} key={title + episode?.index} className="media-name" title={title}>
            {title}
            {episode && <span>{episode.index} · {episode.title}</span>}
          </m.div>
        </AnimatePresence>
      </div>
      <IconButton label={t.openMediaLabel} onClick={() => postNativeCommand({ type: 'command', command: 'open' })}>
        <FolderOpen size={18} />
      </IconButton>
      <OptionalControl visible={Boolean(episode)}>
        <IconButton label={zh ? '选集' : 'Episodes'} active={showQueue} onClick={toggleQueue}>
          <ListVideo size={20} />
        </IconButton>
      </OptionalControl>
      <IconButton label={t.mediaInfo} active={showInfo} onClick={toggleInfo}><Info size={18} /></IconButton>
      <IconButton label={state.sidebarCollapsed ? t.showInspector : t.hideInspector}
        active={!state.sidebarCollapsed && state.inspectorTab !== 'settings'}
        onClick={() => {
          if (state.inspectorTab === 'settings') postNativeCommand({ type: 'command', command: 'inspectorRecent' })
          if (state.sidebarCollapsed || state.inspectorTab !== 'settings') postNativeCommand({ type: 'command', command: 'toggleSidebar' })
        }}>
        <PanelRight size={17} />
      </IconButton>
      <IconButton label={t.settings} active={!state.sidebarCollapsed && state.inspectorTab === 'settings'}
        onClick={() => postNativeCommand({ type: 'command', command: !state.sidebarCollapsed && state.inspectorTab === 'settings' ? 'toggleSidebar' : 'settings' })}>
        <Settings size={18} />
      </IconButton>
      {state.customTitleBar && (
        <div className="player-window-controls">
          <button type="button" aria-label={zh ? '最小化' : 'Minimize'} onClick={() => postNativeCommand({ type: 'command', command: 'minimizeWindow' })}><i className="is-minimize" /></button>
          <button type="button" aria-label={zh ? '最大化或还原' : 'Maximize or restore'} onClick={() => postNativeCommand({ type: 'command', command: 'toggleMaximizeWindow' })}><i className="is-maximize" /></button>
          <button className="is-close" type="button" aria-label={zh ? '关闭' : 'Close'} onClick={() => postNativeCommand({ type: 'command', command: 'closeWindow' })}><X size={15} /></button>
        </div>
      )}
    </header>
  )
}

function VideoStage({ state, t }: { state: PlayerState; t: Copy }): JSX.Element {
  const stageRef = useRef<HTMLDivElement>(null)
  const playbackFailed = state.hasMedia && state.playbackState === 'Error'
  const failureMessage = state.lastError || t.playbackFailedHint
  const nativeRuntime = state.backendLabel.toLowerCase().includes('native') || state.runtimeLabel.toLowerCase().includes('native')

  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage || state.fullscreen) return

    const syncGeometry = (): void => {
      postVideoGeometry(rectSnapshotFromElement(stage))
    }
    syncGeometry()
    const observer = new ResizeObserver(syncGeometry)
    observer.observe(stage)
    window.addEventListener('resize', syncGeometry)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', syncGeometry)
    }
  }, [state.fullscreen])

  return (
    <main className="video-shell">
      <div className="video-stage" ref={stageRef}>
        <AnimatePresence>
        {playbackFailed && (
          <m.div {...fade} key="error" className="playback-error-overlay" aria-live="assertive">
            <m.div {...reveal} className="playback-error-panel">
              <div className="playback-error-icon" aria-hidden="true">
                <AlertTriangle size={30} />
              </div>
              <div className="playback-error-copy">
                <strong>{t.playbackFailed}</strong>
                <p>{t.playbackFailedHint}</p>
                <small><span>{t.errorDetails}</span>{failureMessage}</small>
              </div>
              <div className="playback-error-actions">
                <button className="line-button text-button" type="button" onClick={() => postNativeCommand({ type: 'command', command: 'playPause' })}>
                  <RotateCcw size={15} />
                  <span>{t.retry}</span>
                </button>
              </div>
            </m.div>
          </m.div>
        )}
        {state.hasMedia && state.buffering && !playbackFailed && !nativeRuntime && (
          <m.div {...fade} key="buffering" className="buffering-overlay" aria-live="polite">
            <span className="buffering-spinner" aria-hidden="true" />
            <span className="buffering-copy">
              <strong>{t.buffering}</strong>
              <small>{state.networkKbps > 0 ? `${state.networkKbps} KB/s` : t.waitingForNetwork}</small>
            </span>
          </m.div>
        )}
        {!state.hasMedia && (
          <m.div {...reveal} key="empty" className="empty-stage">
            <img className="empty-logo" src="./app-icon.png" alt="" />
            <div className="empty-title">Anvil Player</div>
            <div className="empty-subtitle">{state.uiLanguage === 'zh' ? '将视频拖到这里，或从本地打开' : 'Drop a video here or open a file'}</div>
            <button className="line-button text-button" type="button" onClick={() => postNativeCommand({ type: 'command', command: 'open' })}>
              <FolderOpen size={16} />
              <span>{t.openMedia}</span>
            </button>
          </m.div>
        )}
        </AnimatePresence>
      </div>
    </main>
  )
}

function inspectorTabs(t: Copy) {
  return [
    { key: 'recent', label: t.recent, icon: History, command: 'inspectorRecent' },
    { key: 'folder', label: t.folder, icon: Folder, command: 'inspectorFolder' },
    { key: 'media', label: t.media, icon: Info, command: 'inspectorMedia' },
    { key: 'system', label: t.system, icon: Monitor, command: 'inspectorSystem' },
    { key: 'log', label: t.log, icon: ScrollText, command: 'inspectorLog' }
  ] as const
}

function MediaList({ items, t }: { items: MediaListItem[]; t: Copy }): JSX.Element {
  if (items.length === 0) {
    return <div className="empty-list">{t.noItems}</div>
  }

  return (
    <div className="media-list">
      {items.map((item) => (
        <button
          key={item.path}
          className="media-list-item"
          type="button"
          title={item.path}
          onClick={() => postNativeCommand({ type: 'command', command: 'openPath', path: item.path })}
        >
          <span>{item.name}</span>
          <small>{compactPath(item.path, t.none)}</small>
        </button>
      ))}
    </div>
  )
}

function InspectorContent({
  state,
  t
}: {
  state: PlayerState
  t: Copy
}): JSX.Element {
  if (state.inspectorTab === 'settings') {
    const refreshRateSyncEffective = state.refreshRateSyncEnabled && !state.frameInterpolationEnabled
    return (
      <div className="inspector-content">
        <section className="settings-group">
          <div className="settings-group-title">{t.videoProcessing}</div>
          <PassthroughSetting
            label={t.hardwareDecode}
            hint={t.hardwareDecodeHint}
            enabled={state.hardwareDecodeEnabled}
            available
            onChange={(enabled) => postNativeCommand({ type: 'command', command: 'setHardwareDecode', enabled })}
            t={t}
          />
          <PassthroughSetting
            label={t.frameInterpolation}
            hint={state.frameInterpolationEnabled
              ? `${t.frameInterpolationHint} · ${t.frameInterpolationActual} ${formatInterpolationMultiplier(state.frameInterpolationMultiplier)}${state.frameInterpolationActive ? ` · ${state.frameInterpolationBackend}` : ''}`
              : t.frameInterpolationHint}
            enabled={state.frameInterpolationEnabled}
            available
            unavailableHint={t.frameInterpolationDynamicHdrUnavailable}
            onChange={(enabled) => postNativeCommand({ type: 'command', command: 'setFrameInterpolation', enabled })}
            t={t}
          />
          <InterpolationResolutionSetting
            maximumHeight={state.frameInterpolationMaximumHeight}
            t={t}
          />
        </section>

        <section className="settings-group">
          <div className="settings-group-title">{t.displayAndHdr}</div>
          <PassthroughSetting
            label={t.autoDisplayFormat}
            hint={t.autoDisplayFormatHint}
            enabled={state.autoDisplayFormat}
            available
            onChange={(enabled) => postNativeCommand({ type: 'command', command: 'setAutoDisplayFormat', enabled })}
            t={t}
          />
          <HdrDisplayPeakSetting state={state} t={t} />
          <HdrCurveEditor state={state} t={t} />
          {!state.dolbyVisionMedia && (
            <PassthroughSetting
              label={t.displayMetadataPassthrough}
              hint={t.displayMetadataPassthroughHint}
              enabled={state.displayMetadataPassthrough}
              available={state.windowsHdrEnabled && !state.autoDisplayFormat}
              onChange={(enabled) => postNativeCommand({ type: 'command', command: 'setDisplayMetadataPassthrough', enabled })}
              t={t}
            />
          )}
          {state.dolbyVisionMedia && (
            <PassthroughSetting
              label={t.dolbyVisionSystemPipelineExperimental}
              hint={t.dolbyVisionSystemPipelineExperimentalHint}
              enabled={state.dolbyVisionSystemPipelineExperimental}
              available={state.dolbyVisionSystemPipelineAvailable && !state.autoDisplayFormat}
              unavailableHint={t.dolbyVisionSystemPipelineUnavailable}
              onChange={(enabled) => postNativeCommand({ type: 'command', command: 'setDolbyVisionSystemPipelineExperimental', enabled })}
              t={t}
            />
          )}
        </section>

        <section className="settings-group">
          <div className="settings-group-title">{t.playbackTiming}</div>
          <div className="refresh-rate-setting">
            <div>
              <strong>{t.refreshRateSync}</strong>
              <small>{state.refreshRateSyncActive && state.refreshRateSyncHz > 0
                ? `${state.refreshRateSyncHz.toFixed(3).replace(/\.0+$/, '')} Hz`
                : state.frameInterpolationEnabled
                  ? t.refreshRateInterpolationBlocked
                  : t.refreshRateSyncHint}</small>
            </div>
            <label className={`refresh-rate-maximum ${refreshRateSyncEffective ? '' : 'is-disabled'}`}>
              <input
                type="checkbox"
                checked={state.refreshRateMaximumMultiple}
                disabled={!refreshRateSyncEffective}
                onChange={(event) => postNativeCommand({ type: 'command', command: 'setRefreshRateMaximumMultiple', enabled: event.currentTarget.checked })}
              />
              <span>{t.maximumRefreshMultiple}</span>
            </label>
            <button
              className={`refresh-rate-toggle ${refreshRateSyncEffective ? 'is-active' : ''}`}
              type="button"
              role="switch"
              aria-checked={refreshRateSyncEffective}
              aria-label={t.refreshRateSync}
              disabled={state.frameInterpolationEnabled}
              onClick={() => postNativeCommand({ type: 'command', command: 'setRefreshRateSync', enabled: !state.refreshRateSyncEnabled })}
            >
              <span className="refresh-rate-toggle-track" aria-hidden="true">
                <span className="refresh-rate-toggle-thumb" />
              </span>
              <span className="refresh-rate-toggle-label">{refreshRateSyncEffective ? t.on : t.off}</span>
            </button>
          </div>
        </section>

        <section className="settings-group settings-group-compact">
          <div className="settings-group-title">{t.sessionInfo}</div>
          <InfoRow label={t.backend} value={state.backendLabel} emptyLabel={t.none} />
          <InfoRow label={t.volume} value={`${Math.round(state.volume * 100)}%`} emptyLabel={t.none} />
        </section>
      </div>
    )
  }

  if (state.inspectorTab === 'folder') {
    return (
      <div className="inspector-content">
        <div className="section-title">
          <Folder size={15} />
          <span>{t.currentFolder}</span>
        </div>
        <MediaList items={state.folderMedia} t={t} />
      </div>
    )
  }

  if (state.inspectorTab === 'media') {
    return (
      <div className="inspector-content">
        <div className="section-title">
          <Info size={15} />
          <span>{t.mediaInfo}</span>
        </div>
        <InfoRow label={t.container} value={state.container} emptyLabel={t.none} />
        <InfoRow label={t.video} value={state.hasVideo ? state.videoCodec : t.off} emptyLabel={t.none} />
        <InfoRow label={t.audio} value={state.hasAudio ? state.audioCodec : t.off} emptyLabel={t.none} />
        <InfoRow label={t.resolution} value={state.resolution} emptyLabel={t.none} />
        <InfoRow label={t.frameRate} value={state.frameRate} emptyLabel={t.none} />
        <InfoRow label={t.hdr} value={state.hdrFormat} emptyLabel={t.none} />
        <InfoRow label={t.streams} value={state.streamCount || 0} emptyLabel={t.none} />
        <SignalDetails state={state} />
      </div>
    )
  }

  if (state.inspectorTab === 'system') {
    return (
      <div className="inspector-content">
        <div className="section-title">
          <Monitor size={15} />
          <span>{t.system}</span>
        </div>
        <InfoRow label={t.runtime} value={state.runtimeLabel} emptyLabel={t.none} />
        <InfoRow label={t.backend} value={state.backendLabel} emptyLabel={t.none} />
        <InfoRow label={t.hdrControls} value={state.hdrAvailable ? t.available : t.unavailable} emptyLabel={t.none} />
        <InfoRow label={t.hdrOutput} value={state.hdrOutput ? t.on : t.off} emptyLabel={t.none} />
        <InfoRow label={t.dolbyVision} value={state.dolbyVisionMedia ? t.available : t.unavailable} emptyLabel={t.none} />
      </div>
    )
  }

  if (state.inspectorTab === 'log') {
    return (
      <div className="inspector-content">
        <div className="section-title">
          <ScrollText size={15} />
          <span>{t.log}</span>
        </div>
        <div className="log-list">
          {state.logLines.length === 0 ? <div className="empty-list">{t.noLogEntries}</div> : state.logLines.map((line, index) => <div key={`${index}-${line}`}>{line}</div>)}
        </div>
      </div>
    )
  }

  return (
    <div className="inspector-content">
      <div className="section-title">
        <History size={15} />
        <span>{t.recentPlayback}</span>
      </div>
      <MediaList items={state.recentMedia} t={t} />
    </div>
  )
}

function Inspector({
  state,
  t
}: {
  state: PlayerState
  t: Copy
}): JSX.Element {
  const tabs = inspectorTabs(t)

  return (
    <aside className={`inspector line-panel ${state.sidebarCollapsed ? 'is-collapsed' : ''}`} aria-hidden={state.sidebarCollapsed}>
      <div className="inspector-head">
        <div>
          <AnimatePresence mode="wait" initial={false}>
            <m.div {...fade} key={state.inspectorTab === 'settings' ? 'settings' : 'inspector'} className="panel-title">
              {state.inspectorTab === 'settings' ? t.settings : t.inspector}
            </m.div>
          </AnimatePresence>
          <div className="panel-subtitle">{state.hasMedia ? state.mediaName : t.noMediaLoaded}</div>
        </div>
        <IconButton label={t.hideInspector} onClick={() => postNativeCommand({ type: 'command', command: 'toggleSidebar' })}><X size={17} /></IconButton>
      </div>

      <AnimatePresence initial={false}>
      {state.inspectorTab !== 'settings' && (
        <m.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0, pointerEvents: 'none', transition: { duration: 0.18, ease: depart } }}
          style={{ overflow: 'hidden' }}>
        <div className="inspector-tabs">
          {tabs.map((tab) => {
            const Icon = tab.icon
            const selected = state.inspectorTab === tab.key
            return (
              <button
                key={tab.key}
                className={`tab-button ${selected ? 'is-selected' : ''}`}
                type="button"
                title={tab.label}
                onClick={() => postNativeCommand({ type: 'command', command: tab.command })}
              >
                <Icon size={14} />
                <span>{tab.label}</span>
              </button>
            )
          })}
        </div>
        </m.div>
      )}
      </AnimatePresence>

      <SlidingPages index={state.inspectorTab === 'settings' ? tabs.length : tabs.findIndex((tab) => tab.key === state.inspectorTab)}>
        <InspectorContent state={state} t={t} />
      </SlidingPages>
    </aside>
  )
}

function TrackList({
  tracks,
  selectedTrack,
  t,
  onSelect
}: {
  tracks: TrackOption[]
  selectedTrack: number
  t: Copy
  onSelect: (index: number) => void
}): JSX.Element {
  if (tracks.length === 0) {
    return <div className="empty-list">{t.noItems}</div>
  }

  return (
    <div className="track-list">
      {tracks.map((track) => (
        <button
          key={track.index}
          className={`track-option ${track.index === selectedTrack ? 'is-selected' : ''}`}
          type="button"
          onClick={() => onSelect(track.index)}
        >
          <span>{displayTrackLabel(track.label, t)}</span>
          {track.detail && <small>{track.detail}</small>}
        </button>
      ))}
    </div>
  )
}

function RangeControl({
  label,
  valueLabel,
  children
}: {
  label: string
  valueLabel: string
  children: ReactNode
}): JSX.Element {
  return (
    <label className="control-slider">
      <div className="control-slider-head">
        <span>{label}</span>
        <strong>{valueLabel}</strong>
      </div>
      {children}
    </label>
  )
}

function assrtRequestId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function assrtCandidateDetail(item: AssrtSubtitleCandidate): string {
  return [
    item.language,
    item.format,
    item.releaseSite,
    item.score > 0 ? `★ ${item.score}` : ''
  ].filter(Boolean).join(' · ')
}

function SubtitlePopover({
  state,
  t,
  open,
  anchor
}: {
  state: PlayerState
  t: Copy
  open: boolean
  anchor: RectSnapshot
}): JSX.Element {
  const [activePanel, setActivePanel] = useState<SubtitlePanel>('subtitles')
  const [assrtQuery, setAssrtQuery] = useState(state.mediaName)
  const [assrtItems, setAssrtItems] = useState<AssrtSubtitleCandidate[]>([])
  const [assrtSearching, setAssrtSearching] = useState(false)
  const [assrtDownloadingId, setAssrtDownloadingId] = useState<number>()
  const [assrtTokenDraft, setAssrtTokenDraft] = useState('')
  const [assrtEditingToken, setAssrtEditingToken] = useState(false)
  const [assrtError, setAssrtError] = useState('')
  const [assrtLoadedFile, setAssrtLoadedFile] = useState('')
  const [assrtTokenSaved, setAssrtTokenSaved] = useState(false)
  const assrtSearchRequestRef = useRef('')
  const assrtDownloadRequestRef = useRef('')
  const selectedSubtitle = state.subtitleTracks.find((track) => track.index === state.subtitleSelectedTrack)
  const selectedSubtitleLabel = selectedSubtitle ? displayTrackLabel(selectedSubtitle.label, t) : t.off
  const selectedAudio = state.audioTracks.find((track) => track.index === state.audioSelectedTrack)
  const selectedAudioLabel = selectedAudio ? displayTrackLabel(selectedAudio.label, t) : t.auto
  const danmakuLabel = state.danmakuEnabled ? t.on : t.off
  const layout = subtitlePopoverLayout(anchor)
  const style = {
    '--subtitle-anchor-left': `${anchor.left}px`,
    '--subtitle-anchor-top': `${anchor.top}px`,
    '--subtitle-anchor-width': `${anchor.width}px`,
    '--subtitle-anchor-height': `${anchor.height}px`,
    '--subtitle-open-left': `${layout.left}px`,
    '--subtitle-open-top': `${layout.top}px`,
    '--subtitle-popover-width': `${layout.width}px`,
    '--subtitle-popover-height': `${layout.height}px`
  } as CSSProperties
  const tabs = [
    { key: 'subtitles' as SubtitlePanel, label: t.subtitles, value: selectedSubtitleLabel, icon: Captions },
    { key: 'online' as SubtitlePanel, label: t.onlineSubtitles, value: 'ASSRT', icon: Search },
    { key: 'audio' as SubtitlePanel, label: t.audio, value: selectedAudioLabel, icon: Volume2 },
    { key: 'danmaku' as SubtitlePanel, label: t.danmaku, value: danmakuLabel, icon: ScrollText }
  ]

  useEffect(() => {
    setAssrtQuery(state.mediaName)
    setAssrtItems([])
    setAssrtError('')
    setAssrtLoadedFile('')
    setAssrtTokenSaved(false)
  }, [state.mediaPath, state.mediaName])

  useEffect(() => {
    if (state.assrtConfigured) setAssrtEditingToken(false)
  }, [state.assrtConfigured])

  useEffect(() => subscribeNativeMessages((message) => {
    if (message.type === 'assrtSubtitleSearchCompleted' && message.requestId === assrtSearchRequestRef.current) {
      setAssrtSearching(false)
      setAssrtItems(message.items)
      setAssrtError('')
    } else if (message.type === 'assrtSubtitleSearchFailed' && message.requestId === assrtSearchRequestRef.current) {
      setAssrtSearching(false)
      setAssrtItems([])
      setAssrtError(message.message)
    } else if (message.type === 'assrtSubtitleDownloadCompleted' && message.requestId === assrtDownloadRequestRef.current) {
      setAssrtDownloadingId(undefined)
      setAssrtLoadedFile(message.fileName)
      setAssrtTokenSaved(false)
      setAssrtError('')
    } else if (message.type === 'assrtSubtitleDownloadFailed' && message.requestId === assrtDownloadRequestRef.current) {
      setAssrtDownloadingId(undefined)
      setAssrtError(message.message)
    } else if (message.type === 'assrtTokenSaveFailed') {
      setAssrtEditingToken(true)
      setAssrtTokenSaved(false)
      setAssrtError(message.message)
    }
  }), [])

  const searchAssrt = (): void => {
    const query = assrtQuery.trim()
    if (!state.assrtConfigured || query.length < 3 || assrtSearching) return
    const requestId = assrtRequestId('assrt-search')
    assrtSearchRequestRef.current = requestId
    setAssrtSearching(true)
    setAssrtItems([])
    setAssrtError('')
    setAssrtLoadedFile('')
    setAssrtTokenSaved(false)
    postNativeCommand({ type: 'command', command: 'searchAssrtSubtitles', requestId, query })
  }

  const downloadAssrt = (item: AssrtSubtitleCandidate): void => {
    if (assrtDownloadingId !== undefined) return
    const requestId = assrtRequestId('assrt-download')
    assrtDownloadRequestRef.current = requestId
    setAssrtDownloadingId(item.id)
    setAssrtError('')
    setAssrtLoadedFile('')
    setAssrtTokenSaved(false)
    postNativeCommand({ type: 'command', command: 'downloadAssrtSubtitle', requestId, subtitleId: item.id })
  }

  const saveAssrtToken = (): void => {
    const token = assrtTokenDraft.trim()
    if (!token) return
    postNativeCommand({ type: 'command', command: 'setAssrtToken', token })
    setAssrtTokenDraft('')
    setAssrtEditingToken(false)
    setAssrtError('')
    setAssrtLoadedFile('')
    setAssrtTokenSaved(true)
  }

  const clearAssrtToken = (): void => {
    postNativeCommand({ type: 'command', command: 'setAssrtToken', token: '' })
    setAssrtTokenDraft('')
    setAssrtEditingToken(true)
    setAssrtItems([])
    setAssrtLoadedFile('')
    setAssrtTokenSaved(false)
  }

  return (
    <div
      className={`subtitle-popover line-panel ${open ? 'is-open' : 'is-closing'}`}
      style={style}
      data-subtitle-popover="true"
      role="dialog"
      aria-label={t.subtitles}
    >
      <div className="subtitle-popover-content">
        <div className="subtitle-tabs" role="tablist" aria-label={t.subtitles}>
          {tabs.map((tab) => {
            const Icon = tab.icon
            const selected = activePanel === tab.key
            return (
              <button
                key={tab.key}
                className={`subtitle-tab ${selected ? 'is-selected' : ''}`}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActivePanel(tab.key)}
              >
                <Icon size={14} />
                <span>{tab.label}</span>
                <small>{tab.value}</small>
              </button>
            )
          })}
        </div>

        <SlidingPages index={tabs.findIndex((tab) => tab.key === activePanel)}>
          <div className="subtitle-page-scroll">
            {activePanel === 'subtitles' && (
              <div className="subtitle-page">
                <section className="subtitle-section">
                  <div className="control-title">{t.subtitleTracks}</div>
                  <TrackList
                    tracks={state.subtitleTracks}
                    selectedTrack={state.subtitleSelectedTrack}
                    t={t}
                    onSelect={(index) => postNativeCommand({ type: 'command', command: 'setSubtitleTrack', index })}
                  />
                </section>

                <button className="line-button text-button full-width-button" type="button" onClick={() => postNativeCommand({ type: 'command', command: 'openSubtitleFile' })}>
                  <FolderOpen size={15} />
                  <span>{t.addSubtitleFile}</span>
                </button>

                <section className="subtitle-section">
                  <RangeControl label={t.delay} valueLabel={formatDelay(state.subtitleDelayMs)}>
                    <input
                      className="simple-range"
                      style={rangeStyle(clamp(state.subtitleDelayMs, -5000, 5000), -5000, 5000)}
                      type="range"
                      min={-5000}
                      max={5000}
                      step={100}
                      value={clamp(state.subtitleDelayMs, -5000, 5000)}
                      onChange={(event) => postNativeCommand({ type: 'command', command: 'setSubtitleDelay', delayMs: Number(event.currentTarget.value) })}
                    />
                  </RangeControl>
                  <RangeControl label={t.subtitleSize} valueLabel={formatScale(state.subtitleFontScale)}>
                    <input
                      className="simple-range"
                      style={rangeStyle(clamp(state.subtitleFontScale, 0.5, 2), 0.5, 2)}
                      type="range"
                      min={0.5}
                      max={2}
                      step={0.05}
                      value={clamp(state.subtitleFontScale, 0.5, 2)}
                      onChange={(event) => postNativeCommand({ type: 'command', command: 'setSubtitleFontScale', scale: Number(event.currentTarget.value) })}
                    />
                  </RangeControl>
                  <RangeControl label={t.horizontalOffset} valueLabel={formatSignedPixels(state.subtitleOffsetX)}>
                    <input
                      className="simple-range"
                      style={rangeStyle(clamp(state.subtitleOffsetX, -200, 200), -200, 200)}
                      type="range"
                      min={-200}
                      max={200}
                      step={5}
                      value={clamp(state.subtitleOffsetX, -200, 200)}
                      onChange={(event) => postNativeCommand({ type: 'command', command: 'setSubtitleOffset', x: Number(event.currentTarget.value), y: state.subtitleOffsetY })}
                    />
                  </RangeControl>
                  <RangeControl label={t.verticalOffset} valueLabel={formatSignedPixels(state.subtitleOffsetY)}>
                    <input
                      className="simple-range"
                      style={rangeStyle(clamp(state.subtitleOffsetY, -200, 200), -200, 200)}
                      type="range"
                      min={-200}
                      max={200}
                      step={5}
                      value={clamp(state.subtitleOffsetY, -200, 200)}
                      onChange={(event) => postNativeCommand({ type: 'command', command: 'setSubtitleOffset', x: state.subtitleOffsetX, y: Number(event.currentTarget.value) })}
                    />
                  </RangeControl>
                </section>
              </div>
            )}

            {activePanel === 'online' && (
              <div className="subtitle-page assrt-page">
                {!state.assrtConfigured || assrtEditingToken ? (
                  <section className="subtitle-section assrt-token-section">
                    <div className="control-title">{t.assrtToken}</div>
                    <p>{t.assrtTokenHint}</p>
                    <input
                      className="assrt-text-input"
                      type="password"
                      value={assrtTokenDraft}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={t.assrtToken}
                      onChange={(event) => setAssrtTokenDraft(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') saveAssrtToken()
                      }}
                    />
                    <div className="assrt-inline-actions">
                      <button className="line-button text-button is-active" type="button" disabled={!assrtTokenDraft.trim()} onClick={saveAssrtToken}>
                        {t.saveToken}
                      </button>
                      {state.assrtConfigured && (
                        <button className="line-button text-button" type="button" onClick={() => setAssrtEditingToken(false)}>
                          {t.confirm}
                        </button>
                      )}
                    </div>
                  </section>
                ) : (
                  <section className="subtitle-section">
                    <div className="assrt-configured-row">
                      <span>ASSRT</span>
                      <div>
                        <button type="button" onClick={() => setAssrtEditingToken(true)}>{t.changeToken}</button>
                        <button type="button" onClick={clearAssrtToken}>{t.clearToken}</button>
                      </div>
                    </div>
                    <form className="assrt-search-form" onSubmit={(event) => { event.preventDefault(); searchAssrt() }}>
                      <input
                        className="assrt-text-input"
                        type="search"
                        value={assrtQuery}
                        spellCheck={false}
                        placeholder={t.subtitleSearchQuery}
                        onChange={(event) => setAssrtQuery(event.currentTarget.value)}
                      />
                      <button className="line-button text-button is-active" type="submit" disabled={!state.hasMedia || assrtQuery.trim().length < 3 || assrtSearching}>
                        <Search size={14} />
                        <span>{assrtSearching ? t.searchingSubtitles : t.searchSubtitles}</span>
                      </button>
                    </form>
                    <small className="assrt-hint">{t.subtitleSearchHint}</small>
                  </section>
                )}

                {assrtError && <div className="assrt-notice is-error" role="alert">{assrtError}</div>}
                {(assrtTokenSaved || assrtLoadedFile) && <div className="assrt-notice is-success">{assrtTokenSaved ? t.assrtTokenSaved : `${t.subtitleLoaded}: ${assrtLoadedFile}`}</div>}
                {state.assrtConfigured && !assrtEditingToken && !assrtSearching && assrtSearchRequestRef.current && !assrtItems.length && !assrtError && (
                  <div className="assrt-empty">{t.subtitleNoResults}</div>
                )}
                {assrtSearching && <div className="assrt-empty">{t.searchingSubtitles}</div>}
                {assrtItems.length > 0 && (
                  <section className="assrt-results" aria-label={t.onlineSubtitles}>
                    {assrtItems.map((item) => (
                      <button
                        className="assrt-result"
                        type="button"
                        key={item.id}
                        disabled={assrtDownloadingId !== undefined}
                        title={t.subtitleDownload}
                        onClick={() => downloadAssrt(item)}
                      >
                        <span>{item.name}</span>
                        {item.videoName && <small>{item.videoName}</small>}
                        <em>{assrtCandidateDetail(item)}</em>
                        <strong><Download size={13} />{assrtDownloadingId === item.id ? t.subtitleDownloading : t.subtitleDownload}</strong>
                      </button>
                    ))}
                  </section>
                )}
              </div>
            )}

            {activePanel === 'audio' && (
              <div className="subtitle-page">
                <section className="subtitle-section">
                  <button
                    className={`menu-action-row audio-passthrough-toggle ${state.audioPassthroughRequested ? 'is-selected' : ''}`}
                    type="button"
                    disabled={!state.hasAudio}
                    onClick={() => postNativeCommand({
                      type: 'command',
                      command: 'setCurrentAudioPassthrough',
                      enabled: !state.audioPassthroughRequested
                    })}
                  >
                    <span>{t.audioPassthrough}</span>
                    <strong>{state.audioPassthroughRequested ? t.on : t.off}</strong>
                  </button>
                  <AnimatePresence initial={false}>
                    {state.audioPassthroughRequested && (
                      <m.small {...reveal} className={`audio-passthrough-status ${state.audioPassthroughActive ? 'is-active' : ''}`}>
                        {audioPassthroughStatus(state, t)}
                      </m.small>
                    )}
                  </AnimatePresence>
                </section>

                <section className="subtitle-section">
                  <div className="control-title">{t.audioTracks}</div>
                  <TrackList
                    tracks={state.audioTracks}
                    selectedTrack={state.audioSelectedTrack}
                    t={t}
                    onSelect={(index) => postNativeCommand({ type: 'command', command: 'setAudioTrack', index })}
                  />
                </section>

                <section className="subtitle-section">
                  <RangeControl label={t.volume} valueLabel={formatPercent(state.volume * 100)}>
                    <input
                      className="simple-range"
                      style={rangeStyle(clamp(state.volume * 100, 0, 100), 0, 100)}
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={clamp(Math.round(state.volume * 100), 0, 100)}
                      disabled={state.audioPassthroughActive}
                      onChange={(event) => postNativeCommand({ type: 'command', command: 'setVolume', volume: Number(event.currentTarget.value) / 100 })}
                    />
                  </RangeControl>
                  {state.audioPassthroughActive && (
                    <small className="audio-passthrough-status is-active">{t.audioPassthroughVolume}</small>
                  )}
                </section>
              </div>
            )}

            {activePanel === 'danmaku' && (
              <div className="subtitle-page">
                <section className="subtitle-section">
                  <button
                    className={`menu-action-row ${state.danmakuEnabled ? 'is-selected' : ''}`}
                    type="button"
                    onClick={() => postNativeCommand({ type: 'command', command: 'toggleDanmakuEnabled' })}
                  >
                    <span>{t.enableDanmaku}</span>
                    <strong>{state.danmakuEnabled ? t.on : t.off}</strong>
                  </button>
                  <button className="menu-action-row" type="button" onClick={() => postNativeCommand({ type: 'command', command: 'cycleDanmakuMode' })}>
                    <span>{t.displayMode}</span>
                    <strong>{danmakuModeLabel(state.danmakuMode, t)}</strong>
                  </button>
                </section>

                <section className="subtitle-section">
                  <RangeControl label={t.opacity} valueLabel={formatPercent(state.danmakuOpacityPercent)}>
                    <input
                      className="simple-range"
                      style={rangeStyle(clamp(state.danmakuOpacityPercent, 20, 100), 20, 100)}
                      type="range"
                      min={20}
                      max={100}
                      step={5}
                      value={clamp(state.danmakuOpacityPercent, 20, 100)}
                      onChange={(event) => postNativeCommand({ type: 'command', command: 'setDanmakuOpacity', opacityPercent: Number(event.currentTarget.value) })}
                    />
                  </RangeControl>
                  <RangeControl label={t.speed} valueLabel={formatPercent(state.danmakuSpeedPercent)}>
                    <input
                      className="simple-range"
                      style={rangeStyle(clamp(state.danmakuSpeedPercent, 50, 200), 50, 200)}
                      type="range"
                      min={50}
                      max={200}
                      step={10}
                      value={clamp(state.danmakuSpeedPercent, 50, 200)}
                      onChange={(event) => postNativeCommand({ type: 'command', command: 'setDanmakuSpeed', speedPercent: Number(event.currentTarget.value) })}
                    />
                  </RangeControl>
                </section>

                <button className="line-button text-button full-width-button subtitle-file-button" type="button" onClick={() => postNativeCommand({ type: 'command', command: 'openDanmakuFile' })}>
                  <FolderOpen size={15} />
                  <span>{t.addDanmakuFile}</span>
                  <small>{state.danmakuPath ? compactPath(state.danmakuPath, t.none) : t.fileTypes}</small>
                </button>
              </div>
            )}
          </div>
        </SlidingPages>
        <div className="subtitle-footer" aria-hidden="true" />
      </div>
    </div>
  )
}

type PlayerStore = ReturnType<typeof createPlayerStore>

function PlaybackReporting({ store }: { store: PlayerStore }) {
  const state = useSyncExternalStore(store.subscribe, store.current)
  useEmbyPlaybackReporting(state)
  useLocalPlaybackReporting(state)
  return null
}

function Transport({
  store,
  t,
  controls,
  transportRef,
  subtitleButtonRef,
  onSubtitleMenu
}: {
  store: PlayerStore
  t: Copy
  transportRef: Ref<HTMLElement>
  controls: QueueControls
  subtitleButtonRef: Ref<HTMLButtonElement>
  onSubtitleMenu: () => void
}): JSX.Element {
  const state = useSyncExternalStore(store.subscribe, store.current)
  const [volumeHover, setVolumeHover] = useState(false)
  const [volumeDragging, setVolumeDragging] = useState(false)
  const [progressDragging, setProgressDragging] = useState(false)
  const [progressDraft, setProgressDraft] = useState<number | null>(null)
  const progressDraggingRef = useRef(false)
  const progress = useMemo(() => {
    if (state.durationMs <= 0) return 0
    return Math.max(0, Math.min(1000, Math.round((state.positionMs / state.durationMs) * 1000)))
  }, [state.durationMs, state.positionMs])
  const bufferedProgress = useMemo(() => {
    if (state.durationMs <= 0) return progress
    const buffered = Math.round((Math.max(state.bufferedEndMs, state.positionMs) / state.durationMs) * 1000)
    return Math.max(progress, Math.min(1000, buffered))
  }, [progress, state.bufferedEndMs, state.durationMs, state.positionMs])
  const displayProgress = progressDragging && progressDraft !== null ? progressDraft : progress
  const displayPositionMs = progressDragging && state.durationMs > 0
    ? Math.round((state.durationMs * displayProgress) / 1000)
    : state.positionMs
  const playing = state.playbackState === 'Playing'
  const { queue, busy, select } = controls
  const canSkip = Boolean(queue && queue.current >= 0 && !state.fullscreen)
  const hdrButtonLabel = state.dolbyVisionMedia ? t.dolbyVision : t.hdr
  const volumePercent = Math.round(state.volume * 100)
  const showVolumePercent = volumeHover || volumeDragging
  const progressStyle = {
    '--progress': `${displayProgress / 10}%`,
    '--buffered': `${Math.max(displayProgress, bufferedProgress) / 10}%`
  } as CSSProperties
  const volumeStyle = {
    '--volume-x': `${volumePercent}%`
  } as CSSProperties
  const clampProgress = (value: number): number => Math.max(0, Math.min(1000, Math.round(value)))
  const commitProgress = (value: number): void => {
    const next = clampProgress(value)
    progressDraggingRef.current = false
    setProgressDragging(false)
    setProgressDraft(null)
    postNativeCommand({
      type: 'command',
      command: 'seekToRatio',
      ratio: next / 1000
    })
  }

  return (
    <footer ref={transportRef} className="transport line-panel">
      <div className={`progress-control ${progressDragging ? 'is-dragging' : ''}`} style={progressStyle}>
        <div className="progress-track" aria-hidden="true">
          <span className="progress-buffered" />
          <span className="progress-played" />
        </div>
        <input
          className="progress-slider"
          aria-label={state.uiLanguage === 'zh' ? '播放进度' : 'Seek'}
          type="range"
          min={0}
          max={1000}
          value={displayProgress}
          disabled={!state.hasMedia || state.durationMs <= 0}
          onPointerDown={(event) => {
            const next = clampProgress(Number(event.currentTarget.value))
            progressDraggingRef.current = true
            setProgressDragging(true)
            setProgressDraft(next)
            event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerUp={(event) => {
            if (!progressDraggingRef.current) return
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId)
            }
            commitProgress(Number(event.currentTarget.value))
          }}
          onPointerCancel={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId)
            }
            progressDraggingRef.current = false
            setProgressDragging(false)
            setProgressDraft(null)
          }}
          onBlur={(event) => {
            if (progressDraggingRef.current) {
              commitProgress(Number(event.currentTarget.value))
            }
          }}
          onChange={(event) => {
            const next = clampProgress(Number(event.currentTarget.value))
            if (progressDraggingRef.current) {
              setProgressDraft(next)
            } else {
              postNativeCommand({
                type: 'command',
                command: 'seekToRatio',
                ratio: next / 1000
              })
            }
          }}
        />
      </div>
      <div className="transport-row">
        <div className="transport-center">
          <OptionalControl visible={canSkip}>
            <IconButton label={state.uiLanguage === 'zh' ? '上一集' : 'Previous episode'} disabled={busy || !queue || queue.current <= 0} onClick={() => queue && select(queue.current - 1)}>
              <SkipBack size={18} fill="currentColor" />
            </IconButton>
          </OptionalControl>
          <IconButton label={t.back10} disabled={!state.hasMedia} onClick={() => postNativeCommand({ type: 'command', command: 'back' })}>
            <img className="seek-ten-icon" src={back10IconUrl} alt="" draggable={false} />
          </IconButton>
          <IconButton label={playing ? t.pause : t.play} primary disabled={!state.hasMedia} onClick={() => postNativeCommand({ type: 'command', command: 'playPause' })}>
            <span className={`play-symbol ${playing ? 'is-playing' : ''}`}>
              <Play size={22} fill="currentColor" /><Pause size={21} fill="currentColor" />
            </span>
          </IconButton>
          <IconButton label={t.forward10} disabled={!state.hasMedia} onClick={() => postNativeCommand({ type: 'command', command: 'forward' })}>
            <img className="seek-ten-icon" src={forward10IconUrl} alt="" draggable={false} />
          </IconButton>
          <OptionalControl visible={canSkip}>
            <IconButton label={state.uiLanguage === 'zh' ? '下一集' : 'Next episode'} disabled={busy || !queue || queue.current >= queue.episodes.length - 1} onClick={() => queue && select(queue.current + 1)}>
              <SkipForward size={18} fill="currentColor" />
            </IconButton>
          </OptionalControl>
        </div>
        <div className="transport-left">
          <div
            className={`volume-control ${showVolumePercent ? 'is-active' : ''}`}
            onPointerEnter={() => setVolumeHover(true)}
            onPointerLeave={() => setVolumeHover(false)}
          >
            <Volume2 size={17} />
            <div className="volume-slider-wrap" data-volume={`${volumePercent}%`} style={volumeStyle}>
              <input
                aria-label={t.volume}
                type="range"
                min={0}
                max={100}
                value={volumePercent}
                disabled={state.audioPassthroughActive}
                onPointerDown={() => setVolumeDragging(true)}
                onPointerUp={() => setVolumeDragging(false)}
                onPointerCancel={() => setVolumeDragging(false)}
                onBlur={() => setVolumeDragging(false)}
                onChange={(event) => {
                  postNativeCommand({
                    type: 'command',
                    command: 'setVolume',
                    volume: Number(event.currentTarget.value) / 100
                  })
                }}
              />
            </div>
          </div>
          <div className="time-row">
            <span>{formatTime(displayPositionMs)}</span>
            <span>{formatTime(state.durationMs)}</span>
          </div>
        </div>

        <div className="transport-right">
          <IconButton label={t.stop} disabled={!state.hasMedia} onClick={() => postNativeCommand({ type: 'command', command: 'stop' })}>
            <Square size={14} fill="currentColor" />
          </IconButton>
          <OptionalControl visible={state.hdrAvailable}>
            <button
              className={`line-button label-button ${state.hdrOutput ? 'is-active' : ''}`}
              type="button"
              disabled={state.hdrOutputLocked}
              aria-disabled={state.hdrOutputLocked}
              onClick={() => postNativeCommand({ type: 'command', command: 'toggleHdr' })}
            >
              {hdrButtonLabel}
            </button>
          </OptionalControl>
          <IconButton label={t.subtitles} subtitleToggle buttonRef={subtitleButtonRef} onClick={onSubtitleMenu}>
            <span className="subtitle-button-icon-space" aria-hidden="true" />
          </IconButton>
          <IconButton label={state.fullscreen ? t.exitFullscreen : t.fullscreen} onClick={() => postNativeCommand({ type: 'command', command: 'toggleFullscreen' })}>
            <span className={`play-symbol ${state.fullscreen ? 'is-playing' : ''}`}>
              <Maximize2 size={18} /><Minimize2 size={18} />
            </span>
          </IconButton>
        </div>
      </div>
    </footer>
  )
}

export default function App(): JSX.Element {
  const [store] = useState(createPlayerStore)
  const state = useSyncExternalStore(store.subscribe, store.panels)
  const controls = usePlaybackQueue(state.mediaPath)
  const [queueOpen, setQueueOpen] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false)
  const showQueue = queueOpen && state.sidebarCollapsed && Boolean(controls.queue?.episodes.length)
  const collapsed = state.sidebarCollapsed && !showQueue
  useEffect(() => {
    if (!state.sidebarCollapsed) setQueueOpen(false)
  }, [state.sidebarCollapsed])
  const [language, setLanguage] = useState<UiLanguage>(() => getInitialLanguage())
  const [subtitlePopoverMounted, setSubtitlePopoverMounted] = useState(false)
  const [subtitlePopoverOpen, setSubtitlePopoverOpen] = useState(false)
  const [subtitleAnchor, setSubtitleAnchor] = useState<RectSnapshot>(DEFAULT_SUBTITLE_ANCHOR)
  const [subtitleAnchorReady, setSubtitleAnchorReady] = useState(false)
  const transportRef = useRef<HTMLElement | null>(null)
  const subtitleButtonRef = useRef<HTMLButtonElement | null>(null)
  const lastSubtitleGeometry = useRef('')
  const lastFullscreenTransportRevealAt = useRef(0)
  const t = copy[language]
  const subtitleVisualActive = subtitlePopoverMounted || subtitlePopoverOpen || state.subtitleMenuOpen
  const captureSubtitleAnchor = useCallback((): RectSnapshot => {
    const element = subtitleButtonRef.current
    const anchor = rectSnapshotFromElement(element)
    const transport = transportRef.current
    if (state.fullscreen && element && transport) {
      // The floating icon already follows the transport's slide transition in CSS.
      anchor.top += transport.offsetTop - transport.getBoundingClientRect().top
    }
    setSubtitleAnchor((prev) => prev.left === anchor.left && prev.top === anchor.top &&
      prev.width === anchor.width && prev.height === anchor.height ? prev : anchor)
    setSubtitleAnchorReady(Boolean(element))
    return anchor
  }, [state.fullscreen])

  const syncSubtitleAnchor = useCallback((): void => {
    const anchor = captureSubtitleAnchor()
    const key = [anchor.left, anchor.top, anchor.width, anchor.height, window.innerWidth, window.innerHeight,
      window.devicePixelRatio, state.fullscreen].join(',')
    if (subtitleButtonRef.current && key !== lastSubtitleGeometry.current) {
      lastSubtitleGeometry.current = key
      postSubtitleGeometry(anchor)
    }
  }, [captureSubtitleAnchor, state.fullscreen])

  useEffect(() => {
    applyAppearanceSettings()
    return store.connect()
  }, [store])

  useEffect(() => {
    // The library window relays pending Emby playback reports through native
    // because the player window has its own WebView2 storage. Inject the
    // received report here so useEmbyPlaybackReporting picks it up. Subscribe
    // before announcing readiness, then acknowledge only after localStorage
    // has accepted the report.
    const unsubscribe = subscribeNativeMessages((message) => {
      if (message && message.type === 'deliverEmbyPlaybackReport') {
        const reportId = receiveEmbyPlaybackReportFromNative(message.report)
        if (reportId) {
          postNativeCommand({
            type: 'command',
            command: 'acknowledgeEmbyPlaybackReport',
            reportId
          })
          debugEmbyPlaybackReport(`relay stored reportId=${reportId}`)
        }
      }
    })
    postNativeCommand({ type: 'command', command: 'requestEmbyPlaybackReport' })
    return unsubscribe
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (state.fullscreen && event.key === 'Escape') {
        event.preventDefault()
        postNativeCommand({ type: 'command', command: 'toggleFullscreen' })
        return
      }
      if (event.code !== 'Space' || event.repeat) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('input, select, textarea, [contenteditable="true"]')) return
      event.preventDefault()
      postNativeCommand({ type: 'command', command: 'playPause' })
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [state.fullscreen])

  useEffect(() => {
    const updateAnchor = (): void => {
      syncSubtitleAnchor()
    }
    updateAnchor()
    window.addEventListener('resize', updateAnchor)
    return () => window.removeEventListener('resize', updateAnchor)
  }, [state.fullscreen, syncSubtitleAnchor])

  useLayoutEffect(() => {
    syncSubtitleAnchor()
    const stage = document.querySelector('.video-stage')
    if (!stage) return
    // The info dock changes the transport's position, not its size.
    const observer = new ResizeObserver(syncSubtitleAnchor)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [state.fullscreen, state.fullscreenTransportVisible, state.hdrAvailable, subtitleVisualActive, syncSubtitleAnchor])

  useEffect(() => {
    const updateTransportGeometry = (): void => {
      if (!transportRef.current) return
      postTransportGeometry(layoutSnapshotFromElement(transportRef.current))
    }
    const frame = window.requestAnimationFrame(updateTransportGeometry)
    window.addEventListener('resize', updateTransportGeometry)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', updateTransportGeometry)
    }
  }, [state.fullscreen, state.fullscreenTransportVisible])

  useEffect(() => {
    applyDocumentLanguage(language)
    saveUiLanguage(language)
  }, [language])

  useEffect(() => {
    if (state.uiLanguage !== language) setLanguage(state.uiLanguage)
  }, [state.uiLanguage, language])

  useEffect(() => {
    if (state.subtitleMenuOpen) {
      syncSubtitleAnchor()
      setSubtitlePopoverOpen(true)
    } else {
      setSubtitlePopoverOpen(false)
    }
  }, [state.subtitleMenuOpen, syncSubtitleAnchor])

  useEffect(() => {
    if (subtitlePopoverOpen) {
      setSubtitlePopoverMounted(true)
      return undefined
    }

    const timeout = window.setTimeout(() => setSubtitlePopoverMounted(false), 260)
    return () => window.clearTimeout(timeout)
  }, [subtitlePopoverOpen])

  const toggleSubtitleMenu = (): void => {
    syncSubtitleAnchor()
    setSubtitlePopoverOpen((open) => !open)
    postNativeCommand({ type: 'command', command: 'subtitleMenu' })
  }

  const hideSubtitleMenu = (): void => {
    syncSubtitleAnchor()
    setSubtitlePopoverOpen(false)
    postNativeCommand({ type: 'command', command: 'hideSubtitleMenu' })
  }

  const revealFullscreenTransport = (event: PointerEvent<HTMLDivElement>): void => {
    if (!state.fullscreen) return

    const activationHeight = Math.max(96, Math.min(140, window.innerHeight * 0.14))
    if (event.clientY < window.innerHeight - activationHeight) return

    const now = window.performance.now()
    if (now - lastFullscreenTransportRevealAt.current < 220) return

    lastFullscreenTransportRevealAt.current = now
    postNativeCommand({ type: 'command', command: 'showFullscreenTransport' })
  }

  return (
    <div className={`player-window${state.switchingFullscreen ? ' switching-fullscreen' : ''}`}>
      <div
        className={`app-shell ${collapsed ? 'inspector-collapsed' : ''} ${state.fullscreen ? 'is-fullscreen' : ''} ${state.fullscreenTransportVisible ? 'fullscreen-transport-visible' : ''} ${infoOpen ? 'info-open' : ''}`}
      onPointerMoveCapture={revealFullscreenTransport}
      onPointerDownCapture={(event) => {
        if (!state.subtitleMenuOpen && !subtitlePopoverOpen) return
        const target = event.target
        if (target instanceof Element && target.closest('[data-subtitle-toggle="true"]')) return
        if (target instanceof Element && target.closest('[data-subtitle-popover="true"]')) return
        hideSubtitleMenu()
      }}
    >
      <TopBar state={state} t={t} controls={controls} showQueue={showQueue} showInfo={infoOpen}
        toggleInfo={() => setInfoOpen((open) => !open)}
        toggleQueue={() => {
          if (!state.sidebarCollapsed) postNativeCommand({ type: 'command', command: 'toggleSidebar' })
          setQueueOpen(!showQueue)
        }} />
      <section className="content-grid">
        <VideoStage state={state} t={t} />
        <div className="side-rail" ref={(node) => { if (node) node.inert = collapsed }} aria-hidden={collapsed}>
          <AnimatePresence mode="wait" initial={false}>
            {showQueue ? (
              <m.div className="side-page" key="episodes" {...fade}>
                <EpisodePanel controls={controls} zh={language === 'zh'} close={() => setQueueOpen(false)} />
              </m.div>
            ) : !state.sidebarCollapsed ? (
              <m.div className="side-page" key="inspector" {...fade}><Inspector state={state} t={t} /></m.div>
            ) : null}
          </AnimatePresence>
        </div>
      </section>
      {subtitlePopoverMounted && <SubtitlePopover state={state} t={t} open={subtitlePopoverOpen} anchor={subtitleAnchor} />}
      <AnimatePresence>
      {state.fullscreen && state.refreshRateSyncUnavailable && (
        <m.div {...fade} className="refresh-rate-dialog-backdrop" role="presentation">
          <m.section {...reveal} className="refresh-rate-dialog line-panel" role="alertdialog" aria-modal="true" aria-labelledby="refresh-rate-dialog-title" aria-describedby="refresh-rate-dialog-body">
            <AlertTriangle size={24} aria-hidden="true" />
            <div>
              <h2 id="refresh-rate-dialog-title">{t.refreshRateUnavailableTitle}</h2>
              <p id="refresh-rate-dialog-body">{t.refreshRateUnavailableBody}</p>
            </div>
            <div className="refresh-rate-dialog-actions">
              <button className="line-button text-button is-active" type="button" onClick={() => postNativeCommand({ type: 'command', command: 'dismissRefreshRateSyncUnavailable' })}>
                {t.confirm}
              </button>
            </div>
          </m.section>
        </m.div>
      )}
      </AnimatePresence>
      {subtitleAnchorReady && (
        <button
          className="subtitle-top-icon"
          type="button"
          aria-label={t.subtitles}
          title={t.subtitles}
          data-subtitle-toggle="true"
          style={{
            '--subtitle-anchor-left': `${subtitleAnchor.left}px`,
            '--subtitle-anchor-top': `${subtitleAnchor.top}px`,
            '--subtitle-anchor-width': `${subtitleAnchor.width}px`,
            '--subtitle-anchor-height': `${subtitleAnchor.height}px`
          } as CSSProperties}
          onClick={toggleSubtitleMenu}
        >
          <Captions size={18} />
        </button>
      )}
      <Transport
        store={store}
        t={t}
        controls={controls}
        transportRef={transportRef}
        subtitleButtonRef={subtitleButtonRef}
        onSubtitleMenu={toggleSubtitleMenu}
      />
      <PlaybackReporting store={store} />
      <div className="info-dock" aria-hidden={!infoOpen}><PlaybackInfo state={state} /></div>
      </div>
    </div>
  )
}
