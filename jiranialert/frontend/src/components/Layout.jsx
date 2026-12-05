import { useEffect, useRef, useState } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { getIdTokenResult, onAuthStateChanged } from 'firebase/auth'
import TopNav from './Layout/TopNav'
import { getActiveUser, getCachedAccountPreferences, getCurrentUser, logout, resolveAccountRole, normalizeAccountRole } from '../lib/auth'
import { auth, prodAuth } from '../lib/firebase'

const TEXT_SIZE_OPTIONS = new Set(['Small', 'Medium', 'Large'])

function applyAccountPreferences(profile) {
  if (typeof document === 'undefined') return
  const cachedPreferences = getCachedAccountPreferences()
  const accountProfile = profile || cachedPreferences

  const root = document.documentElement
  const appearance = accountProfile?.settings?.appearance || {}
  const theme = (accountProfile?.theme || appearance.theme) === 'dark' ? 'dark' : 'light'
  const highContrast = accountProfile?.highContrast === true || appearance.highContrast === true
  const textSizeValue = accountProfile?.textSize || appearance.textSize
  const textSize = TEXT_SIZE_OPTIONS.has(textSizeValue) ? textSizeValue : 'Medium'

  root.dataset.accountTheme = theme
  root.dataset.accountContrast = highContrast ? 'true' : 'false'
  root.dataset.accountTextSize = textSize.toLowerCase()
  root.style.colorScheme = theme
}

export default function Layout() {
  const location = useLocation()
  const navigate = useNavigate()
  const isResident = location.pathname.startsWith('/resident')
  const isResponder = location.pathname.startsWith('/responder')
  const isAdmin = location.pathname.startsWith('/admin')
  const isSuperAdmin = location.pathname.startsWith('/superadmin')
  const isProtectedRoute = ['/resident', '/responder', '/admin', '/superadmin'].some((prefix) =>
    location.pathname.startsWith(prefix),
  )
  const [authCheckedPath, setAuthCheckedPath] = useState('')
  const authReadyRef = useRef({ auth: !auth, prod: !prodAuth })

  useEffect(() => {
    applyAccountPreferences(getCurrentUser())

    const handleProfileUpdate = (event) => {
      applyAccountPreferences(event?.detail || getCurrentUser())
    }

    window.addEventListener('jiranialert_profile_updated', handleProfileUpdate)
    return () => window.removeEventListener('jiranialert_profile_updated', handleProfileUpdate)
  }, [])

  useEffect(() => {
    if (!isProtectedRoute) {
      return undefined
    }

    if (!auth && !prodAuth) {
      navigate('/login', { replace: true })
      return undefined
    }

    const checkUser = async () => {
      if ((auth && !authReadyRef.current.auth) || (prodAuth && !authReadyRef.current.prod)) {
        return
      }

      const user = getActiveUser()
      const profile = getCurrentUser()
      const profileMatchesUser =
        user &&
        (profile?.uid === user.uid || profile?.id === user.uid) &&
        String(profile?.email || '').trim().toLowerCase() === String(user.email || '').trim().toLowerCase()
      const tokenResult = user ? await getIdTokenResult(user, true).catch(() => null) : null
      const role =
        normalizeAccountRole(tokenResult?.claims?.role) ||
        (profileMatchesUser ? resolveAccountRole(profile) : null) ||
        (profileMatchesUser ? normalizeAccountRole(profile?.accountType) : null) ||
        normalizeAccountRole(user?.role)
      if (!user) {
        navigate('/login', { replace: true })
        return
      }
      if (!user.emailVerified) {
        navigate('/login?verificationPending=true', { replace: true })
        return
      }

      if (profileMatchesUser && ['suspended', 'deactivated', 'rejected'].includes(String(profile?.accountStatus || '').toLowerCase())) {
        await logout()
        navigate('/login?accountClosed=true', { replace: true })
        return
      }

      if (!role) {
        navigate('/login', { replace: true })
        return
      }

      if (role === 'admin' && !isAdmin) {
        navigate('/admin/dashboard', { replace: true })
        return
      }

      if (role === 'superadmin' && !isSuperAdmin && !isAdmin) {
        navigate('/superadmin/dashboard', { replace: true })
        return
      }

      if (role === 'superadmin' && isAdmin && !new URLSearchParams(location.search).get('estateId')) {
        navigate('/superadmin/dashboard', { replace: true })
        return
      }

      if (isSuperAdmin && role !== 'superadmin') {
        navigate(role === 'admin' ? '/admin/dashboard' : `/${role}/dashboard`, { replace: true })
        return
      }

      if (role === 'responder' && !isResponder) {
        navigate('/responder/dashboard', { replace: true })
        return
      }

      if (role === 'resident' && !isResident) {
        navigate('/resident/dashboard', { replace: true })
        return
      }
      setAuthCheckedPath(location.pathname)
    }

    const unsubscribeAuth = auth
      ? onAuthStateChanged(auth, () => {
          authReadyRef.current.auth = true
          void checkUser()
        })
      : null
    const unsubscribeProd = prodAuth
      ? onAuthStateChanged(prodAuth, () => {
          authReadyRef.current.prod = true
          void checkUser()
        })
      : null
    const handleProfileUpdate = () => { void checkUser() }
    window.addEventListener('jiranialert_profile_updated', handleProfileUpdate)

    void checkUser()

    return () => {
      unsubscribeAuth?.()
      unsubscribeProd?.()
      window.removeEventListener('jiranialert_profile_updated', handleProfileUpdate)
    }
  }, [isProtectedRoute, isResident, isResponder, isAdmin, isSuperAdmin, location.pathname, location.search, navigate])

  const authChecked = !isProtectedRoute || authCheckedPath === location.pathname

  return (
    <>
      {isResident && <TopNav />}
      {isProtectedRoute && !authChecked ? null : <Outlet />}
    </>
  )
}
