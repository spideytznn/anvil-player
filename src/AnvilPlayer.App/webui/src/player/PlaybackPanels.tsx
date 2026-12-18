import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, m } from 'motion/react'
import { Activity, AudioLines, Cpu, Film, Layers, Monitor, X } from 'lucide-react'
import { postNativeCommand, subscribeNativeMessages, type PlaybackQueue, type PlayerState } from '../nativeBridge'
import { reveal } from '../motion'

export function usePlaybackQueue(path: string) {
  const [response, setResponse] = useState<{ path: string; queue: PlaybackQueue }>()
  const [pending, setPending] = useState<number>()
  const [failed, setFailed] = useState(false)
  const request = useRef('')
  const queue = response?.queue
  const changing = response !== undefined && response.path !== path

  useEffect(() => {
    setPending(undefined)
    setFailed(false)
    // Keep the rail in place while the library resolves the next episode.
    // Directly opened files have no library reply, so expire the old rail.
    const expire = window.setTimeout(() => setResponse(undefined), 350)
    if (!path) return () => window.clearTimeout(expire)
    request.current = window.crypto.randomUUID?.() ?? `request-${performance.now()}`
    const unsubscribe = subscribeNativeMessages((message) => {
      if (message.type !== 'command' || message.command !== 'playbackQueue' || message.requestId !== request.current) return
      window.clearTimeout(expire)
      setResponse({ path, queue: message.queue })
      setPending(undefined)
      setFailed(Boolean(message.failed))
    })
    postNativeCommand({ type: 'command', command: 'requestPlaybackQueue', requestId: request.current, path })
    return () => {
      window.clearTimeout(expire)
      unsubscribe()
    }
  }, [path])

  useEffect(() => {
    if (pending === undefined) return
    const timer = window.setTimeout(() => {
      setPending(undefined)
      setFailed(true)
    }, 20000)
    return () => window.clearTimeout(timer)
  }, [pending])

  function select(index: number): void {
    if (changing || !queue?.episodes[index] || pending !== undefined || index === queue.current) return
    setPending(index)
    setFailed(false)
    postNativeCommand({ type: 'command', command: 'playQueueItem', queueId: queue.id, index, requestId: request.current })
  }

  return { queue, select, pending, failed, busy: changing || pending !== undefined }
}

export type QueueControls = ReturnType<typeof usePlaybackQueue>

export function EpisodePanel({ controls, zh, close }: { controls: QueueControls; zh: boolean; close: () => void }) {
  const { queue, select, failed, pending } = controls
  const current = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [queue])
  if (!queue) return null
  return (
    <div className="episode-panel">
      <div className="inspector-head">
        <div>
          <div className="panel-title">{queue.title}</div>
          <div className="panel-subtitle">{zh ? `选集 · 共 ${queue.episodes.length} 集` : `${queue.episodes.length} episodes`}</div>
        </div>
        <button type="button" className="icon-button line-button" onClick={close} aria-label={zh ? '收起选集' : 'Close episodes'}><X size={17} /></button>
      </div>
      <div className="episode-list">
        {queue.episodes.map((episode, index) => (
          <button type="button" key={index} ref={index === queue.current ? current : undefined}
            aria-current={index === queue.current} disabled={controls.busy} onClick={() => select(index)}>
            <small>{episode.index}</small>
            <span title={episode.title}>{episode.title}</span>
            <small>{pending === index ? '…' : episode.duration}</small>
          </button>
        ))}
      </div>
      <AnimatePresence>{failed && <m.p {...reveal} role="alert">{zh ? '切换失败，请重试' : 'Could not switch episodes. Try again.'}</m.p>}</AnimatePresence>
    </div>
  )
}

export function SignalDetails({ state }: { state: PlayerState }) {
  const zh = state.uiLanguage === 'zh'
  const s = state.signal
  if (!s || state.systemDvActive) return null
  const items = [
    [zh ? '原始帧' : 'Originals', s.frames],
    [zh ? '调度丢帧' : 'Dropped', s.dropped],
    [zh ? '渲染均值' : 'Render', `${(s.renderUs / 1000).toFixed(2)} ms`],
    [zh ? '时钟偏差' : 'Drift', `${s.drift} ms`],
    [zh ? '回读帧' : 'Readbacks', s.transfers]
  ]
  if (s.profile) items.push(['RPU', `${s.rpuFrames} / ${s.frames}`])
  if (s.profile === 7) {
    const rate = Math.floor(1000 * s.matched / Math.max(1, s.frames)) / 10
    items.push([zh ? '双层匹配' : 'Paired', `${rate.toFixed(1)}%`],
      ['FEL', s.residuals], [zh ? '层间偏差' : 'EL offset', s.paired ? `${s.layerDeltaUs} μs` : '—'])
  }
  if (s.dynamicHdr) items.push([zh ? '映射窗口' : 'Windows', s.windows])
  if (s.trimTarget >= 0) items.push(['CM v4.0', `L8 · #${s.trimTarget}`])
  return (
    <div className="signal-details">
      {items.map(([label, value]) => <span key={label}>{label}<b>{value}</b></span>)}
    </div>
  )
}

export function PlaybackInfo({ state }: { state: PlayerState }) {
  const zh = state.uiLanguage === 'zh'
  const s = state.signal
  const output = state.systemDvActive ? 'Media Foundation' : s?.output || '—'
  const source = s?.profile
    ? `Dolby Vision P${s.profile}${s.hybrid ? ' + HDR10+' : ''}`
    : s?.dynamicHdr ? 'HDR10+' : state.hdrFormat || 'SDR'
  const layer = s?.interleaved ? (zh ? '单轨双层' : 'Interleaved') : (zh ? '双轨' : 'Dual track')
  const mapping = s?.residual ? 'FEL · BL + EL + RPU'
    : s?.rpu ? (s.paired ? 'MEL · BL + RPU' : 'BL + RPU')
      : s?.dynamicHdr ? 'ST 2094-40' : s?.profile === 7 ? (zh ? '基础层回退' : 'Base only') : '—'
  const method = s?.zeroCopy ? (zh ? 'GPU 零拷贝' : 'Zero copy')
    : s?.transfers ? (zh ? '硬解回读' : 'Readback') : (zh ? '软件解码' : 'Software')
  const processing = state.systemDvActive ? (zh ? '接收端信号未验证' : 'Sink signal unverified')
    : s?.profile === 7 && !s.paired ? (zh ? '增强层未配对' : 'EL unavailable')
      : s?.paired ? `${layer} · EL ${s.elGpu ? 'GPU' : 'CPU'}`
        : s?.dynamicHdr ? (s.authored ? (zh ? '片源曲线' : 'Authored') : (zh ? '场景统计' : 'Scene statistics'))
          : s?.fp16 ? 'libplacebo · FP16' : state.backendLabel
  const rows = [
    { icon: Film, label: zh ? '片源' : 'Source', value: source, detail: [state.resolution, state.frameRate].filter(Boolean).join(' · ') },
    { icon: Cpu, label: zh ? '视频解码' : 'Decoder', value: s ? method : state.runtimeLabel,
      detail: [state.videoCodec, s?.zeroCopy ? 'D3D12VA' : state.backendLabel, s?.fp16 && 'FP16'].filter(Boolean).join(' · ') },
    { icon: Layers, label: zh ? '画面处理' : 'Processing', value: state.systemDvActive ? (zh ? '系统托管' : 'System') : mapping, detail: processing },
    { icon: Monitor, label: zh ? '播放器输出' : 'Player output', value: output,
      detail: s ? [s.output !== 'HLG' && `${s.peak} nits`, s.output === 'SDR' ? 'BT.709' : 'BT.2020', state.refreshRateSyncActive && `${state.refreshRateSyncHz} Hz`].filter(Boolean).join(' · ') : state.backendLabel }
  ]
  return (
    <div className="playback-report">
      <div className="playback-specs">
        {rows.map(({ icon: Icon, label, value, detail }) => (
          <div key={label}>
            <span><Icon size={14} />{label}</span>
            <strong title={value}><m.i key={value} {...reveal}>{value || '—'}</m.i></strong>
            <small title={detail}>{detail || '—'}</small>
          </div>
        ))}
      </div>
      <div className="signal-band">
        <Activity size={14} /><SignalDetails state={state} />
        <span className="signal-audio" title={state.audioTracks.find(t => t.index === state.audioSelectedTrack)?.label}>
          <AudioLines size={14} />{state.audioCodec || '—'}{state.audioPassthroughActive && (zh ? ' · 直通' : ' · Direct')}
        </span>
      </div>
    </div>
  )
}
