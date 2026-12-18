import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, m } from 'motion/react'
import { AudioLines, Cpu, Film, Monitor, X } from 'lucide-react'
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

export function PlaybackInfo({ state }: { state: PlayerState }) {
  const zh = state.uiLanguage === 'zh'
  const rows = [
    { icon: Film, label: zh ? '视频' : 'Video', value: state.resolution, detail: [state.videoCodec, state.frameRate].filter(Boolean).join(' · ') },
    { icon: Monitor, label: zh ? '显示输出' : 'Display', value: state.hdrOutput && state.windowsHdrEnabled && state.hdrAvailable ? state.hdrFormat || 'HDR' : 'SDR',
      detail: state.refreshRateSyncActive ? `${state.refreshRateSyncHz} Hz` : `Windows HDR · ${state.windowsHdrEnabled ? zh ? '开' : 'On' : zh ? '关' : 'Off'}` },
    { icon: AudioLines, label: zh ? '音频' : 'Audio', value: state.audioCodec, detail: state.audioPassthroughActive ? (zh ? '音频直通' : 'Passthrough') : state.audioTracks.find((track) => track.index === state.audioSelectedTrack)?.label },
    { icon: Cpu, label: zh ? '播放引擎' : 'Engine', value: state.runtimeLabel, detail: state.backendLabel }
  ]
  return (
    <div className="playback-specs">
      {rows.map(({ icon: Icon, label, value, detail }) => (
        <div key={label}>
          <span><Icon size={14} />{label}</span>
          <strong title={value}>{value || '—'}</strong>
          <small title={detail}>{detail || '—'}</small>
        </div>
      ))}
    </div>
  )
}
