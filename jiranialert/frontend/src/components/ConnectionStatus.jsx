import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Wifi, WifiOff } from 'lucide-react'
import { flushQueuedProfileUpdates } from '../lib/auth'

export default function ConnectionStatus() {
  const [status, setStatus] = useState(navigator.onLine ? 'online' : 'offline')
  const [showBackOnline, setShowBackOnline] = useState(false)
  const [checking, setChecking] = useState(false)
  const timerRef = useRef(null)

  useEffect(() => {
    let disposed = false
    let wasOffline = !navigator.onLine

    async function verifyBackend() {
      if (!navigator.onLine) {
        setStatus('offline')
        return false
      }
      setChecking(true)
      try {
        const response = await fetch('/api/health', { cache: 'no-store' })
        if (!response.ok) throw new Error('Backend unavailable')
        return true
      } catch {
        return false
      } finally {
        if (!disposed) setChecking(false)
      }
    }

    async function handleOnline() {
      setStatus('checking')
      const backendOnline = await verifyBackend()
      if (disposed) return
      if (backendOnline) {
        await flushQueuedProfileUpdates()
        setStatus('online')
        wasOffline = false
        setShowBackOnline(true)
        window.setTimeout(() => setShowBackOnline(false), 5000)
        window.dispatchEvent(new CustomEvent('jiranialert_connection_restored'))
      } else {
        wasOffline = true
        setStatus('offline')
      }
    }

    function handleOffline() {
      wasOffline = true
      setStatus('offline')
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    if (!navigator.onLine) setStatus('offline')
    timerRef.current = window.setInterval(async () => {
      if (!navigator.onLine) return
      const backendOnline = await verifyBackend()
      if (!disposed && backendOnline && wasOffline) await handleOnline()
      else if (!disposed && !backendOnline) {
        wasOffline = true
        setStatus('offline')
      }
    }, 30000)

    return () => {
      disposed = true
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      if (timerRef.current) window.clearInterval(timerRef.current)
    }
  }, [])

  if (status === 'online' && !showBackOnline) return null

  return (
    <div
      className="fixed left-1/2 top-[calc(var(--announcement-bar-height)+12px)] z-[140] w-[calc(100%-2rem)] max-w-md -translate-x-1/2"
      role="status"
      aria-live="polite"
    >
      <div
        className={`flex items-center gap-3 rounded-2xl border px-4 py-3 shadow-2xl backdrop-blur-xl ${
          status === 'offline'
            ? 'border-amber-200 bg-amber-50/95 text-amber-900'
            : status === 'online'
              ? 'border-emerald-200 bg-emerald-50/95 text-emerald-900'
              : 'border-blue-200 bg-white/95 text-blue-900'
        }`}
      >
        {status === 'offline' ? <WifiOff className="h-5 w-5 shrink-0" /> : status === 'online' ? <CheckCircle2 className="h-5 w-5 shrink-0" /> : <Wifi className="h-5 w-5 shrink-0" />}
        <div className="min-w-0">
          {status === 'offline' ? <p className="text-sm font-black">You’re offline. Check your connection and try again.</p> : <>
            <p className="text-sm font-black">{status === 'online' ? 'You’re back online' : 'Checking connection'}</p>
            <p className="text-xs leading-5">{status === 'online' ? 'Jirani Alert and the backend are connected again.' : checking ? 'Waiting for Jirani Alert to reconnect.' : 'Reconnecting to Jirani Alert.'}</p>
          </>}
        </div>
      </div>
    </div>
  )
}
