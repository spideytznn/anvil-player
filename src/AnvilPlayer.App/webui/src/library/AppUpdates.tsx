import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUpCircle, CheckCircle2, ChevronRight, X } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { fluid, reveal } from '../motion'
import { postNativeCommand, subscribeNativeMessages, type AppUpdateState, type NativeCommand } from '../nativeBridge'
import './appUpdates.css'

type Preferences = { check: boolean; download: boolean }
type Action = Extract<NativeCommand, { command: 'appUpdate' }>['action']
const storageKey = 'anvil-player.updates.v1'

function preferences(): Preferences {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
    return { check: stored.check !== false, download: stored.download === true }
  } catch {
    return { check: true, download: false }
  }
}

function send(action: Action): void {
  postNativeCommand({ type: 'command', command: 'appUpdate', action })
}

const Updates = createContext<{
  state: AppUpdateState
  prefs: Preferences
  save: (prefs: Preferences) => void
} | null>(null)

export function UpdateProvider({ children }: { children: ReactNode }): JSX.Element {
  const [prefs, setPrefs] = useState(preferences)
  const [state, setState] = useState<AppUpdateState>({
    type: 'appUpdate', phase: 'idle', current: '', latest: '', total: 0, received: 0
  })
  const attempted = useRef('')
  const phase = useRef(state.phase)
  useEffect(() => {
    const unsubscribe = subscribeNativeMessages(message => {
      if (message.type !== 'appUpdate') return
      phase.current = message.phase
      if (message.phase === 'downloading' || message.phase === 'cancelling') attempted.current = message.latest
      setState(message)
    })
    send('status')
    return unsubscribe
  }, [])

  useEffect(() => {
    if (!prefs.check) return
    const startup = window.setTimeout(() => {
      if (phase.current === 'idle') send('check')
    }, 4000)
    const daily = window.setInterval(() => send('check'), 24 * 3600 * 1000)
    return () => {
      window.clearTimeout(startup)
      window.clearInterval(daily)
    }
  }, [prefs.check])

  useEffect(() => {
    if (prefs.check && prefs.download && state.phase === 'available' && attempted.current !== state.latest) {
      attempted.current = state.latest
      send('download')
    }
  }, [prefs, state.phase, state.latest])

  function save(next: Preferences): void {
    setPrefs(next)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
    } catch {
      // Keep the session preference if WebView storage is unavailable.
    }
  }

  return <Updates.Provider value={{ state, prefs, save }}>{children}</Updates.Provider>
}

export function UpdatePanel({ language }: { language: string }): JSX.Element | null {
  const updates = useContext(Updates)
  if (!updates) return null
  const { state: { current, latest, phase, received, total }, prefs, save } = updates
  const zh = language === 'zh'
  const ratio = total > 0 ? Math.min(1, received / total) : 0
  const size = (total / 1048576).toFixed(1) + ' MiB'
  const progress = Math.floor(ratio * 100) + '%'
  const status = {
    idle: zh ? '从 GitHub 获取最新正式版' : 'Get stable releases from GitHub',
    checking: zh ? '正在检查更新…' : 'Checking for updates…',
    current: zh ? '已是最新正式版' : 'You’re up to date',
    available: zh ? `发现新版本 ${latest} · ${size}` : `Version ${latest} available · ${size}`,
    downloading: zh ? `正在下载 ${latest} · ${progress} / ${size}` : `Downloading ${latest} · ${progress} of ${size}`,
    verifying: zh ? '正在校验安装包…' : 'Verifying installer…',
    cancelling: zh ? '正在取消…' : 'Cancelling…',
    checkFailed: zh ? '无法获取正式版信息，请稍后重试' : 'Couldn’t check for updates. Try again later.',
    downloadFailed: zh ? '下载或校验失败，请检查网络和可用空间后重试' : 'Download or verification failed. Check your connection and disk space.',
    ready: zh ? `${latest} 已通过校验，安装将停止当前播放` : `${latest} verified. Installing will stop playback.`,
    installing: zh ? '正在启动安装程序…' : 'Starting installer…',
    installFailed: zh ? '安装未启动，可重新尝试' : 'Installer didn’t start. Please retry.'
  }[phase]
  const action = ({
    idle: 'check', current: 'check', checkFailed: 'check', checking: 'cancel', available: 'download',
    downloading: 'cancel', verifying: 'cancel', cancelling: undefined, downloadFailed: 'download',
    ready: 'install', installing: undefined, installFailed: 'install'
  } as const)[phase]
  const button = {
    check: zh ? '检查更新' : 'Check for updates',
    download: zh ? '下载更新' : 'Download update',
    install: zh ? '安装并重启' : 'Install and restart',
    cancel: zh ? '取消' : 'Cancel'
  }
  return (
    <section className="library-settings-panel app-updates">
      <div className="app-update-row">
        <div>
          <div className="library-settings-panel-title">
            {phase === 'ready' || phase === 'current' ? <CheckCircle2 size={17} /> : <ArrowUpCircle size={17} />}
            Anvil Player {current}
          </div>
          <div className="app-update-status" role="status">
            <AnimatePresence initial={false} mode="wait">
              <m.p key={phase} {...reveal}>{status}</m.p>
            </AnimatePresence>
            {latest && <button type="button" onClick={() => postNativeCommand({
              type: 'command', command: 'openExternalUrl',
              url: 'https://github.com/spideytznn/anvil-player/releases/tag/v' + latest
            })}>{zh ? '更新日志' : 'Release notes'}</button>}
          </div>
        </div>
        <AnimatePresence initial={false} mode="wait">
          {action && <m.button key={action} {...reveal} type="button"
            className={action === 'cancel' ? 'library-secondary-action' : 'library-primary-action'}
            onClick={() => send(action)}>{button[action]}</m.button>}
        </AnimatePresence>
      </div>
      <AnimatePresence>
        {(phase === 'downloading' || phase === 'verifying') &&
          <m.div className="app-update-meter" {...reveal}>
            <m.div initial={{ scaleX: 0 }} animate={{ scaleX: ratio }} transition={{ duration: 0.32, ease: fluid }} />
          </m.div>}
      </AnimatePresence>
      <div className="app-update-options">
        <label className="library-checkbox-option">
          <input type="checkbox" checked={prefs.check} onChange={e => save({ ...prefs, check: e.target.checked })} />
          <span>{zh ? '自动检查更新' : 'Automatically check for updates'}</span>
        </label>
        <label className={`library-checkbox-option ${prefs.check ? '' : 'is-disabled'}`}>
          <input type="checkbox" disabled={!prefs.check} checked={prefs.check && prefs.download}
            onChange={e => save({ ...prefs, download: e.target.checked })} />
          <span>{zh ? '自动在后台下载，安装前询问' : 'Download in the background and ask before installing'}</span>
        </label>
      </div>
    </section>
  )
}

export function UpdateNotice({ language, onOpen, hidden }: {
  language: string; onOpen: () => void; hidden: boolean
}): JSX.Element {
  const [dismissed, dismiss] = useState('')
  const updates = useContext(Updates)
  const { phase, latest } = updates?.state ?? {}
  const key = `${phase}-${latest}`
  const ready = phase === 'ready'
  const zh = language === 'zh'
  return (
    <AnimatePresence>
      {!hidden && dismissed !== key && (ready || phase === 'available') &&
        <m.aside key={key} {...reveal} className="app-update-notice">
          <button type="button" onClick={() => { dismiss(key); onOpen() }}>
            <ArrowUpCircle size={18} />
            {ready ? (zh ? `${latest} 已就绪` : `${latest} ready to install`)
              : (zh ? `发现新版本 ${latest}` : `Update available · ${latest}`)}
            <ChevronRight size={15} />
          </button>
          <button type="button" aria-label={zh ? '关闭提醒' : 'Dismiss'} onClick={() => dismiss(key)}><X size={15} /></button>
        </m.aside>}
    </AnimatePresence>
  )
}
