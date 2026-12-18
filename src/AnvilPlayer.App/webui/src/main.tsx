import React from 'react'
import ReactDOM from 'react-dom/client'
import { LazyMotion, MotionConfig, domMax } from 'motion/react'
import { fluid } from './motion'
import App from './App'
import LibraryApp from './LibraryApp'
import { UpdateProvider } from './library/AppUpdates'
import { postNativeCommand } from './nativeBridge'
import { installAutoHidingScrollbars } from './scrollbars'
import './styles.css'
import './cinema.css'

function Root(): JSX.Element {
  const [hash, setHash] = React.useState(() => window.location.hash)

  React.useEffect(() => {
    const onHashChange = (): void => setHash(window.location.hash)
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  React.useEffect(() => installAutoHidingScrollbars(), [])

  React.useEffect(() => {
    postNativeCommand({
      type: 'command',
      command: 'setWebUiRoute',
      route: hash.startsWith('#/player') ? 'player' : 'library'
    })
  }, [hash])

  if (hash.startsWith('#/player')) {
    return <App />
  }

  return <UpdateProvider><LibraryApp /></UpdateProvider>
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <LazyMotion features={domMax}>
      <MotionConfig reducedMotion="user" transition={{ duration: 0.34, ease: fluid }}>
        <Root />
      </MotionConfig>
    </LazyMotion>
  </React.StrictMode>
)
