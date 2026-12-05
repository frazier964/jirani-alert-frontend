import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, WifiOff } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { flushQueuedProfileUpdates } from '../lib/auth'

const LAST_TASK_STORAGE_KEY = 'jiranialert_last_task_path'

// Auth/public pages are not tasks the user needs to be returned to.
const AUTH_ROUTES = new Set(['/login', '/signup', '/register', '/verify-email'])

export default function ConnectionStatus() {
  const location = useLocation()
  const navigate = useNavigate()
  const [status, setStatus] = useState(navigator.onLine ? 'online' : 'offline')
  const [showBackOnline, setShowBackOnline] = useState(false)
  const timerRef = useRef(null)
  const noticeTimerRef = useRef(null)
  const offlineRef = useRef(!navigator.onLine)

  // Remember the last task (page) the user was on so we can return them
  // to it automatically when their internet connection comes back.
  useEffect(() => {
    const pathname = window.location.pathname
    if (!AUTH_ROUTES.has(pathname.toLowerCase())) {
      try {
        sessionStorage.setItem(
          LAST_TASK_STORAGE_KEY,
          pathname + window.location.search + window.location.hash,
        )
      } catch {
        // sessionStorage unavailable; returning to the last task won't be available.
      }
    }
  }, [location])

  useEffect(() => {
    async function handleOnline() {
      if (!navigator.onLine) return
      const wasOffline = offlineRef.current
      offlineRef.current = false
      setStatus('online')
      if (!wasOffline) return

      setShowBackOnline(true)
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current)
      noticeTimerRef.current = window.setTimeout(() => setShowBackOnline(false), 5000)
      window.dispatchEvent(new CustomEvent('jiranialert_connection_restored'))
      restoreLastTask()
      try {
        await flushQueuedProfileUpdates()
      } catch (error) {
        console.error('Unable to sync queued profile updates after reconnecting:', error)
      }
    }

    function restoreLastTask() {
      try {
        const saved = sessionStorage.getItem(LAST_TASK_STORAGE_KEY)
        const current =
          window.location.pathname + window.location.search + window.location.hash
        if (saved && saved.startsWith('/') && !saved.startsWith('//') && saved !== current) {
          navigate(saved, { replace: true })
          sessionStorage.removeItem(LAST_TASK_STORAGE_KEY)
        }
      } catch {
        // Storage unavailable; nothing to restore.
      }
    }

    function handleOffline() {
      offlineRef.current = true
      setStatus('offline')
      setShowBackOnline(false)
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    timerRef.current = window.setInterval(() => {
      if (navigator.onLine && offlineRef.current) void handleOnline()
      else if (!navigator.onLine && !offlineRef.current) handleOffline()
    }, 10000)

    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      if (timerRef.current) window.clearInterval(timerRef.current)
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current)
    }
  }, [navigate])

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
        {status === 'offline' ? <WifiOff className="h-5 w-5 shrink-0" /> : <CheckCircle2 className="h-5 w-5 shrink-0" />}
        <div className="min-w-0">
          {status === 'offline'
            ? <p className="text-sm font-black">You’re offline. Check your connection and try again.</p>
            : <p className="text-sm font-black">You’re back online</p>}
        </div>
      </div>
    </div>
  )
}
