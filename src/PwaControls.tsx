import { useEffect, useState } from 'react'

type InstallPrompt = Event & {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export function PwaControls() {
  const [install, setInstall] = useState<InstallPrompt | null>(null)
  const [offline, setOffline] = useState(!navigator.onLine)
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return
    let active = true
    void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {
      if (active) setMessage('Offline setup unavailable. Reload while online to retry.')
    })
    const prompt = (event: Event) => {
      event.preventDefault()
      setInstall(event as InstallPrompt)
    }
    const installed = () => setInstall(null)
    const connection = () => setOffline(!navigator.onLine)
    window.addEventListener('beforeinstallprompt', prompt)
    window.addEventListener('appinstalled', installed)
    window.addEventListener('online', connection)
    window.addEventListener('offline', connection)
    return () => {
      active = false
      window.removeEventListener('beforeinstallprompt', prompt)
      window.removeEventListener('appinstalled', installed)
      window.removeEventListener('online', connection)
      window.removeEventListener('offline', connection)
    }
  }, [])

  async function installApp() {
    if (!install) return
    try {
      await install.prompt()
      await install.userChoice
    } catch {
      setMessage('Use your browser menu to install the app.')
    }
    setInstall(null)
  }

  return <>
    {install && <button type="button" onClick={() => { void installApp() }}>Install app</button>}
    {offline && <span className="stats" role="status">Offline demo</span>}
    {message && <span className="stats">{message}</span>}
  </>
}
