import { auth, prodAuth, firestore, ensureAnonymous, waitForFirebaseReady, isEmulatorAuthActive } from './firebase'
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  fetchSignInMethodsForEmail,
  signOut as fbSignOut,
  onAuthStateChanged,
  sendEmailVerification,
} from 'firebase/auth'
import { doc, getDoc, getDocs, query, serverTimestamp, setDoc, where, collection } from 'firebase/firestore'
import { getFunctionsBaseUrl } from './backendBase'

const CURRENT_KEY = 'jiranialert_current'
const ROLE_CACHE_KEY = 'jiranialert_role_cache'
const ACCOUNT_PREFERENCES_KEY = 'jiranialert_account_preferences'
const PROFILE_UPDATE_QUEUE_KEY = 'jiranialert_profile_update_queue'
const BACKEND_URL = getFunctionsBaseUrl()
const VALID_ACCOUNT_ROLES = new Set(['resident', 'responder', 'admin'])
let backendAvailabilityPromise = null

function getEmailRoleId(email) {
  return String(email || '').trim().toLowerCase()
}

function setCurrentUserLocal(userObj) {
  if (!userObj) localStorage.removeItem(CURRENT_KEY)
  else localStorage.setItem(CURRENT_KEY, JSON.stringify(userObj))
}

function emitProfileUpdated(profile) {
  try {
    if (typeof window !== 'undefined' && window?.dispatchEvent) {
      window.dispatchEvent(new CustomEvent('jiranialert_profile_updated', { detail: profile }))
    }
  } catch (e) {
    // ignore
  }
}

export function cacheCurrentUserProfile(profile) {
  setCurrentUserLocal(profile)
  cacheAccountPreferences(profile)
  emitProfileUpdated(profile)
  return profile
}

function getAccountPreferences(profile) {
  return {
    theme: profile?.theme === 'dark' ? 'dark' : 'light',
    highContrast: profile?.highContrast === true,
    textSize: ['Small', 'Medium', 'Large'].includes(profile?.textSize) ? profile.textSize : 'Medium',
  }
}

function cacheAccountPreferences(profile) {
  if (!profile) return
  try {
    localStorage.setItem(ACCOUNT_PREFERENCES_KEY, JSON.stringify(getAccountPreferences(profile)))
  } catch (e) {
    // ignore storage failures
  }
}

export function getCachedAccountPreferences() {
  try {
    return { theme: 'light', highContrast: false, textSize: 'Medium', ...(JSON.parse(localStorage.getItem(ACCOUNT_PREFERENCES_KEY) || '{}') || {}) }
  } catch (e) {
    return { theme: 'light', highContrast: false, textSize: 'Medium' }
  }
}

function getRoleCache() {
  try {
    return JSON.parse(localStorage.getItem(ROLE_CACHE_KEY) || '{}') || {}
  } catch (e) {
    return {}
  }
}

function setCachedRoleForEmail(email, role) {
  const normalizedEmail = String(email || '').trim().toLowerCase()
  const normalizedRole = normalizeAccountRole(role)
  if (!normalizedEmail || !normalizedRole) return

  try {
    const roleCache = getRoleCache()
    roleCache[normalizedEmail] = normalizedRole
    localStorage.setItem(ROLE_CACHE_KEY, JSON.stringify(roleCache))
  } catch (e) {
    // ignore cache write failures
  }
}

function getCachedRoleForEmail(email) {
  const normalizedEmail = String(email || '').trim().toLowerCase()
  if (!normalizedEmail) return null

  try {
    return normalizeAccountRole(getRoleCache()[normalizedEmail])
  } catch (e) {
    return null
  }
}

export function getPreferredUserName(profile) {
  const firstName = String(profile?.firstName || '').trim()
  if (firstName) return firstName

  const displayName = String(profile?.displayName || '').trim()
  if (displayName) return displayName.split(/\s+/)[0]

  const fullName = String(profile?.fullName || '').trim()
  if (fullName) return fullName.split(/\s+/)[0]

  return ''
}

async function saveRoleIndexForUser({ user, role, displayName = '', firstName = '', lastName = '', fullName = '' }) {
  const normalizedRole = normalizeAccountRole(role) || 'resident'
  const normalizedEmail = getEmailRoleId(user?.email)
  if (!firestore || !user?.uid || !normalizedEmail) return

  await setDoc(
    doc(firestore, 'accountRoles', normalizedEmail),
    {
      uid: user.uid,
      email: normalizedEmail,
      displayName: displayName || firstName || user.displayName || '',
      firstName: firstName || '',
      lastName: lastName || '',
      fullName: fullName || '',
      role: normalizedRole,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  )
}

async function saveProfileForUser({ user, role, displayName = '', firstName = '', lastName = '', fullName = '', estateId = '', estateName = '', houseNumber = '', responderCategory = '', accountStatus = 'pending_verification' }) {
  const normalizedRole = normalizeAccountRole(role) || 'resident'
  const normalizedEmail = getEmailRoleId(user?.email)
  if (!firestore || !user?.uid) return null

  const resolvedFirstName = String(firstName || displayName || '').trim()
  const resolvedLastName = String(lastName || '').trim()
  const resolvedFullName = String(fullName || [resolvedFirstName, resolvedLastName].filter(Boolean).join(' ')).trim()
  const resolvedDisplayName = String(displayName || resolvedFirstName || user.displayName || '').trim()

  const profile = {
    uid: user.uid,
    email: normalizedEmail,
    displayName: resolvedDisplayName,
    firstName: resolvedFirstName,
    lastName: resolvedLastName,
    fullName: resolvedFullName,
    role: normalizedRole,
    ...(estateId ? { estateId: String(estateId).trim() } : {}),
    ...(estateName ? { estateName: String(estateName).trim(), jurisdictionName: String(estateName).trim() } : {}),
    ...(houseNumber ? { houseNumber: String(houseNumber).trim() } : {}),
    ...(responderCategory ? { responderCategory: String(responderCategory).trim(), responderCategories: [String(responderCategory).trim()] } : {}),
    accountStatus,
    emailVerified: Boolean(user.emailVerified),
    authProvider: 'password',
    profileImageUrl: '',
    updatedAt: serverTimestamp(),
  }

  await setDoc(
    doc(firestore, 'profiles', user.uid),
    {
      ...profile,
      createdAt: serverTimestamp(),
    },
    { merge: true },
  )
  await saveRoleIndexForUser({ user, role: normalizedRole, displayName: resolvedDisplayName, firstName: resolvedFirstName, lastName: resolvedLastName, fullName: resolvedFullName })

  return {
    ...profile,
    id: user.uid,
  }
}

async function getRoleIndexForEmail(email) {
  const normalizedEmail = getEmailRoleId(email)
  if (!firestore || !normalizedEmail) return null

  const snap = await getDoc(doc(firestore, 'accountRoles', normalizedEmail))
  if (!snap.exists()) return null
  const data = snap.data() || {}
  return normalizeAccountRole(data.role) ? data : null
}

export async function repairExistingSignupProfile({ email, password, role, displayName, firstName = '', lastName = '', fullName = '', responderCategory = '' }) {
  const normalizedEmail = getEmailRoleId(email)
  const normalizedPassword = String(password || '')
  const normalizedRole = normalizeAccountRole(role)
  if (!auth || !normalizedEmail || !normalizedPassword || !normalizedRole) return null

  const previousUser = auth.currentUser || null
  try {
    const credential = await signInWithEmailAndPassword(auth, normalizedEmail, normalizedPassword)
    const user = credential.user
    const profile = await saveProfileForUser({
      user,
      role: normalizedRole,
      displayName,
      firstName,
      lastName,
      fullName,
      responderCategory,
      accountStatus: user.emailVerified ? 'active' : 'pending_verification',
    })
    setCachedRoleForEmail(user.email, normalizedRole)
    return profile
  } finally {
    if (!previousUser && auth.currentUser) {
      try {
        await fbSignOut(auth)
      } catch (e) {
        // ignore sign out errors after profile repair
      }
    }
  }
}

async function waitForAuthReady() {
  if (!auth && !prodAuth) return null
  if (auth?.currentUser) return auth.currentUser
  if (prodAuth?.currentUser) return prodAuth.currentUser

  await new Promise((resolve) => {
    let resolved = false
    const tryResolve = () => {
      if (resolved) return
      if (auth?.currentUser || prodAuth?.currentUser) {
        resolved = true
        unsubscribeAuth?.()
        unsubscribeProd?.()
        resolve()
      }
    }

    const unsubscribeAuth = auth
      ? onAuthStateChanged(auth, () => {
          tryResolve()
        })
      : null
    const unsubscribeProd = prodAuth
      ? onAuthStateChanged(prodAuth, () => {
          tryResolve()
        })
      : null
    // fallback if neither auth provider updates quickly
    setTimeout(() => {
      if (!resolved) {
        resolved = true
        unsubscribeAuth?.()
        unsubscribeProd?.()
        resolve()
      }
    }, 2000)
  })

  return auth?.currentUser || prodAuth?.currentUser || null
}

export function getActiveUser() {
  if (prodAuth?.currentUser?.emailVerified) return prodAuth.currentUser
  if (isEmulatorAuthActive()) {
    if (auth?.currentUser) return auth.currentUser
  }
  if (isEmulatorAuthActive() && auth?.currentUser?.emailVerified) return auth.currentUser
  if (isEmulatorAuthActive() && auth?.currentUser) return auth.currentUser
  // In explicit emulator mode, a production verification link can leave an
  // old emulator session beside the verified production session. Prefer the
  // verified identity so route guards and profile sync use the right account.
  if (auth?.currentUser?.emailVerified) return auth.currentUser
  if (prodAuth?.currentUser?.emailVerified) return prodAuth.currentUser
  return auth?.currentUser || prodAuth?.currentUser || null
}

export function getActiveAuth() {
  if (prodAuth?.currentUser?.emailVerified) return prodAuth
  if (auth?.currentUser?.emailVerified) return auth
  if (isEmulatorAuthActive()) return auth
  if (auth?.currentUser?.emailVerified) return auth
  if (prodAuth?.currentUser?.emailVerified) return prodAuth
  if (auth?.currentUser) return auth
  if (prodAuth?.currentUser) return prodAuth
  return auth || prodAuth
}

function isAccountDeactivated(profile) {
  return String(profile?.accountStatus || '').toLowerCase() === 'deactivated'
}

export async function isBackendAvailable() {
  if (!BACKEND_URL) return false
  if (backendAvailabilityPromise) return backendAvailabilityPromise

  backendAvailabilityPromise = (async () => {
    // Retry logic: try up to 3 times with 1 second delays for initial connection
    const maxRetries = 3
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
        const timeoutId = controller ? setTimeout(() => controller.abort(), 2000) : null
        try {
          const response = await fetch(`${BACKEND_URL}/health`, {
            method: 'GET',
            cache: 'no-store',
            signal: controller?.signal,
          })
          if (response.ok) {
            return true
          }
          // 404 means backend is reachable but the health endpoint doesn't exist
          // This is treated as backend being unavailable for health check purposes
          if (response.status === 404) {
            console.warn('Backend health endpoint not found (404). Running in offline mode with Firestore fallback.')
            backendAvailabilityPromise = null
            return false
          }
          backendAvailabilityPromise = null
          return false
        } finally {
          if (timeoutId) clearTimeout(timeoutId)
        }
      } catch {
        if (attempt < maxRetries) {
          // Wait before retrying
          await new Promise(resolve => setTimeout(resolve, 1000))
        } else {
          // All retries exhausted
          backendAvailabilityPromise = null
          return false
        }
      }
    }
    return false
  })()

  return backendAvailabilityPromise
}

export function normalizeAccountRole(role) {
  const normalized = String(role || '').trim().toLowerCase()
  return VALID_ACCOUNT_ROLES.has(normalized) ? normalized : null
}

export function resolveAccountRole(profile) {
  return normalizeAccountRole(profile?.role) || normalizeAccountRole(profile?.accountType)
}

async function sendVerificationEmailToUser(user) {
  if (!auth || !user || !user.email) {
    return { sent: false, reason: 'No authenticated user available' }
  }

  try {
    await sendEmailVerification(user)
    return { sent: true }
  } catch (e) {
    return { sent: false, reason: e?.message || 'Unable to send verification email' }
  }
}

export async function resendVerificationEmail(email, password = '') {
  if (!auth) throw new Error('Firebase not configured')
  await waitForFirebaseReady()

  const normalizedEmail = String(email || '').trim().toLowerCase()
  const normalizedPassword = String(password || '')
  if (!normalizedEmail) {
    throw new Error('Please enter the email address used for signup.')
  }

  let verificationEmail = { sent: false, reason: 'Unable to send verification email' }
  if (BACKEND_URL && await isBackendAvailable()) {
    try {
      const res = await fetch(`${BACKEND_URL}/resendVerificationEmail`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email: normalizedEmail }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data?.error || 'Backend resend failed')
      }
      const delivery = data?.result || {}
      verificationEmail = {
        sent: Boolean(delivery.sent),
        reason: delivery.reason || (delivery.messageId ? 'Email accepted by the mail server.' : 'Verification email was not accepted for delivery.'),
      }
      if (delivery.verificationLink) {
        verificationEmail.verificationLink = delivery.verificationLink
      }
    } catch (e) {
      verificationEmail = { sent: false, reason: e?.message || 'Backend resend failed' }
    }
  }

  // Production can use Firebase Auth's managed verification email when the
  // optional custom Functions mail endpoint is not deployed or unavailable.
  if (!verificationEmail.sent) {
    if (!normalizedPassword) {
      return { sent: false, reason: 'Enter your password to securely resend the verification email.' }
    }

    const authProviders = [...new Set([auth, prodAuth].filter(Boolean))]
    let fallbackReason = verificationEmail.reason
    for (const authProvider of authProviders) {
      try {
        const credential = await signInWithEmailAndPassword(authProvider, normalizedEmail, normalizedPassword)
        await sendEmailVerification(credential.user)
        return { sent: true, reason: 'Verification email sent by Firebase Auth.' }
      } catch (fallbackError) {
        fallbackReason = fallbackError?.message || fallbackReason
      }
    }
    return { sent: false, reason: fallbackReason || 'Unable to resend verification email.' }
  }

  return verificationEmail
}

export function getCurrentUser() {
  try {
    return JSON.parse(localStorage.getItem(CURRENT_KEY) || 'null')
  } catch (e) {
    return null
  }
}

export async function registerUser({ email, password, role = 'resident', firstName = '', lastName = '', displayName = '', fullName = '', estateId = '', estateName = '', houseNumber = '', responderCategory = '' }) {
  if (!auth) throw new Error('Firebase not configured')
  const usingEmulators = await waitForFirebaseReady()
  const normalizedEmail = String(email || '').trim().toLowerCase()
  const normalizedPassword = String(password || '')
  const resolvedFirstName = String(firstName || displayName || '').trim()
  const resolvedLastName = String(lastName || '').trim()
  const resolvedFullName = String(fullName || [resolvedFirstName, resolvedLastName].filter(Boolean).join(' ')).trim()
  const resolvedDisplayName = String(displayName || resolvedFirstName || '').trim()
  let createdUser = null

  if (usingEmulators && prodAuth) {
    try {
      const methods = await fetchSignInMethodsForEmail(prodAuth, normalizedEmail)
      if (Array.isArray(methods) && methods.length > 0) {
        const err = new Error('auth/email-already-in-use: This email is already registered with production Firebase. Please log in instead.')
        err.code = 'auth/email-already-in-use'
        throw err
      }
    } catch (prodCheckError) {
      // Ignore production lookup failures and continue with emulator registration.
      // We do not want a temporary network issue to block signup.
    }
  }

  let cred
  try {
    cred = await createUserWithEmailAndPassword(auth, normalizedEmail, normalizedPassword)
  } catch (e) {
    const code = e?.code || 'auth/unknown'
    const message = e?.message || String(e)
    const err = new Error(`${code}: ${message}`)
    err.original = e
    // log original Firebase error for debugging in dev only
    try {
      if (import.meta.env.DEV || import.meta.env.VITE_DEBUG_AUTH === 'true') {
        // eslint-disable-next-line no-console
        console.error('Firebase registerUser error:', e)
        // eslint-disable-next-line no-console
        console.error('tokenResponse:', e?._tokenResponse || e?.customData || null)
      }
    } catch (logErr) {
      // ignore logging failures
    }
    throw err
  }
  const user = cred.user
  createdUser = user

  let savedProfile = null
  let verificationEmail = { sent: false, reason: 'Email not configured' }
  if (BACKEND_URL) {
    try {
      const token = await user.getIdToken()
      const res = await fetch(`${BACKEND_URL}/createUserProfile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          displayName: resolvedDisplayName,
          firstName: resolvedFirstName,
          lastName: resolvedLastName,
          fullName: resolvedFullName,
          estateId,
          estateName,
          houseNumber,
          responderCategory,
          role,
          ...(estateId ? { estateId } : {}),
          ...(estateName ? { estateName } : {}),
          ...(houseNumber ? { houseNumber } : {}),
        }),
      })

      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data?.error || 'Backend profile creation failed')
      }
      savedProfile = data?.profile || null
      verificationEmail = data?.verificationEmail || verificationEmail
      if (verificationEmail.sent) {
        verificationEmail.source = 'backend'
      }
      if (data?.verificationLink && !verificationEmail.verificationLink) {
        verificationEmail.verificationLink = data.verificationLink
      }
    } catch (e) {
      const errorMessage = e?.message || 'Backend profile creation failed'
      verificationEmail = { sent: false, reason: errorMessage, source: 'backend' }
      // In local development the functions emulator may not be running.
      // Fall back to direct Firestore so the account still has a durable profile.
      if (!firestore) throw e
    }
  }

  // Create profile doc fallback. This is the critical production path when
  // Firebase Functions are not deployed yet.
  if (firestore) {
    const fallbackProfile = await saveProfileForUser({
      user,
      role,
      displayName: resolvedDisplayName,
      firstName: resolvedFirstName,
      lastName: resolvedLastName,
      fullName: resolvedFullName,
      estateId,
      estateName,
      houseNumber,
      accountStatus: user.emailVerified ? 'active' : 'pending_verification',
    })
    if (!savedProfile && fallbackProfile) {
      savedProfile = fallbackProfile
    }
  }

  if (!verificationEmail.sent) {
    verificationEmail = {
      sent: false,
      reason: verificationEmail.reason || 'Verification email could not be sent because the backend mail sender is not configured.',
      source: 'backend',
    }
  }

  const profile = savedProfile
    ? { id: user.uid, email: user.email, ...(savedProfile || {}) }
    : { id: user.uid, uid: user.uid, email: user.email, displayName: resolvedDisplayName, firstName: resolvedFirstName, lastName: resolvedLastName, fullName: resolvedFullName, role, profileImageUrl: '', accountStatus: 'pending_verification' }

  setCachedRoleForEmail(user.email, profile.role || role)

  setCurrentUserLocal(profile)
  cacheAccountPreferences(profile)
  emitProfileUpdated(profile)

  try {
    return { ...profile, verificationEmail }
  } finally {
    if (auth?.currentUser?.uid === createdUser?.uid) {
      try {
        await fbSignOut(auth)
      } catch (e) {
        // ignore sign out errors; the account was still created and persisted
      }
    }
  }
}

async function refreshEmailVerificationState(user) {
  if (!user) return false
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await user.reload()
      if (user.emailVerified) return true
    } catch (e) {
      // Continue with a short retry; Auth verification can arrive after the link is opened.
    }
    await new Promise((resolve) => window.setTimeout(resolve, 350))
  }
  return Boolean(user.emailVerified)
}

export async function loginUser({ email, password }) {
  if (!auth) throw new Error('Firebase not configured')
  await waitForFirebaseReady()
  const normalizedEmail = String(email || '').trim().toLowerCase()
  const normalizedPassword = String(password || '')
  let cred
  let authError = null
  let authSource = 'production'

  // Production verification is the durable account state. Prefer it before
  // emulator Auth, especially after an email verification link is opened.
  if (prodAuth) {
    try {
      cred = await signInWithEmailAndPassword(prodAuth, normalizedEmail, normalizedPassword)
    } catch (prodError) {
      authError = prodError
    }
  }

  if (!cred && auth) {
    try {
      cred = await signInWithEmailAndPassword(auth, normalizedEmail, normalizedPassword)
      authSource = 'emulator'
    } catch (e) {
      authError = e
    }
  }

  if (!cred) {
    const code = authError?.code || 'auth/unknown'
    const message = authError?.message || String(authError)
    const err = new Error(`${code}: ${message}`)
    err.original = authError
    try {
      if (import.meta.env.DEV || import.meta.env.VITE_DEBUG_AUTH === 'true') {
        // eslint-disable-next-line no-console
        console.error('Firebase loginUser error:', authError)
        // eslint-disable-next-line no-console
        console.error('tokenResponse:', authError?._tokenResponse || authError?.customData || null)
      }
    } catch (logErr) {
      // ignore logging failures
    }
    throw err
  }
  let user = cred.user
  await refreshEmailVerificationState(user)

  if (!user.emailVerified && authSource === 'production' && auth) {
    try {
      const emulatorCred = await signInWithEmailAndPassword(auth, normalizedEmail, normalizedPassword)
      const emulatorUser = emulatorCred.user
      await refreshEmailVerificationState(emulatorUser)
      if (emulatorUser.emailVerified) {
        authSource = 'emulator'
        user = emulatorUser
      }
    } catch (emulatorError) {
      // Keep the production verification requirement below if emulator fallback is unavailable.
    }
  } else if (!user.emailVerified && authSource === 'emulator' && prodAuth) {
    try {
      const prodCred = await signInWithEmailAndPassword(prodAuth, normalizedEmail, normalizedPassword)
      const prodUser = prodCred.user
      await refreshEmailVerificationState(prodUser)
      if (prodUser.emailVerified) {
        authSource = 'production'
        user = prodUser
        // Do not leave an unverified emulator session ahead of the verified
        // account in route guards after the fallback succeeds.
        if (auth?.currentUser && !auth.currentUser.emailVerified) {
          await fbSignOut(auth).catch(() => null)
        }
      }
    } catch (prodError) {
      // ignore production fallback failures here, normal verification flow remains
    }
  }

  if (!user.emailVerified) {
    throw new Error('auth/email-not-verified: Please verify your email before signing in.')
  }

  const cachedProfile = getCurrentUser()
  const cachedRole = normalizeAccountRole(cachedProfile?.role)
  const cachedEmailRole = getCachedRoleForEmail(user.email)
  const resolvedCachedRole = cachedRole || cachedEmailRole

  // A previously resolved role is enough to route immediately. Profile
  // hydration is still used below for first-time or uncached sign-ins.
  if (
    resolvedCachedRole &&
    (!cachedProfile?.email || cachedProfile.email === user.email) &&
    !isAccountDeactivated(cachedProfile)
  ) {
    const profile = {
      ...cachedProfile,
      id: user.uid,
      uid: user.uid,
      email: user.email,
      role: resolvedCachedRole,
    }
    setCurrentUserLocal(profile)
    cacheAccountPreferences(profile)
    emitProfileUpdated(profile)
    return { ...profile, authSource }
  }

  // fetch persisted profile from backend first, then fallback to Firestore
  let profile = { id: user.uid, email: user.email }
  let loadedFromBackend = false
  let backendSourceUrl = null
  let tokenRole = null
  // Do not block a successful sign-in on the optional Functions health check.
  // If the backend is available, the profile request below loads it; otherwise
  // the existing Firestore fallbacks resolve the account locally.
  const backendCandidates = BACKEND_URL ? [BACKEND_URL] : []
  try {
    const tokenResult = await user.getIdTokenResult().catch(() => null)
    tokenRole = normalizeAccountRole(tokenResult?.claims?.role)
    const token = tokenResult?.token || await user.getIdToken()
    for (const candidateUrl of backendCandidates) {
      if (!candidateUrl) continue
      try {
        const res = await fetch(
          `${candidateUrl}/getUserProfile/${encodeURIComponent(user.uid)}?userId=${encodeURIComponent(user.uid)}`,
          {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${token}`,
            },
          },
        )
        const data = await res.json().catch(() => ({}))
        if (res.ok && data?.profile) {
          profile = { id: user.uid, email: user.email, ...(data.profile || {}) }
          loadedFromBackend = true
          backendSourceUrl = candidateUrl
          break
        }
      } catch (e) {
        // try the next backend candidate
      }
    }

    if (loadedFromBackend && isAccountDeactivated(profile)) {
      await fbSignOut(auth)
      throw new Error('auth/account-deactivated: This account has been deactivated. Please contact support.')
    }

    if (loadedFromBackend && profile.emailVerified === false && backendSourceUrl) {
      try {
        await fetch(`${backendSourceUrl}/updateUserProfile`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ emailVerified: true, accountStatus: 'active' }),
        })
      } catch (e) {
        // ignore repair failures
      }
    }
  } catch (e) {
    // ignore backend profile fetch failure and fallback to Firestore
  }

  if ((!loadedFromBackend || !normalizeAccountRole(profile.role)) && profile.id === user.uid && profile.email === user.email && firestore) {
    try {
      const snap = await getDoc(doc(firestore, 'profiles', user.uid))
      if (snap.exists()) {
        const firestoreProfile = { id: user.uid, email: user.email, ...(snap.data() || {}) }
        profile = { ...profile, ...firestoreProfile }
      }
    } catch (e) {
      // ignore
    }
  }

  if (!normalizeAccountRole(profile.role) && firestore && user.email) {
    try {
      const roleIndex = await getRoleIndexForEmail(user.email)
      if (roleIndex?.uid === user.uid || roleIndex?.email === getEmailRoleId(user.email)) {
        profile = {
          ...profile,
          id: user.uid,
          uid: user.uid,
          email: user.email,
          displayName: profile.displayName || roleIndex.displayName || user.displayName || '',
          role: roleIndex.role,
          accountStatus: profile.accountStatus || (user.emailVerified ? 'active' : 'pending_verification'),
        }
      }
    } catch (e) {
      // ignore role index fallback failures
    }
  }

  if (!normalizeAccountRole(profile.role) && firestore && user.email) {
    try {
      const emailQuery = query(collection(firestore, 'profiles'), where('email', '==', user.email))
      const querySnap = await getDocs(emailQuery)
      const matchingDoc = querySnap.docs.find((docSnap) => normalizeAccountRole(docSnap.data()?.role) || docSnap.data()?.accountType)
      if (matchingDoc) {
        const recoveredProfile = { id: user.uid, email: user.email, ...(matchingDoc.data() || {}) }
        profile = { ...profile, ...recoveredProfile }
      }
    } catch (e) {
      // ignore email query fallback failures
    }
  }

  const resolvedProfileRole = resolveAccountRole(profile)
  const resolvedRole =
    resolvedProfileRole ||
    cachedRole ||
    cachedEmailRole ||
    tokenRole ||
    normalizeAccountRole(user?.role)

  if (!normalizeAccountRole(profile.role) && resolvedRole && (!profile.email || profile.email === user.email)) {
    profile = {
      ...profile,
      ...cachedProfile,
      id: user.uid,
      email: user.email,
      role: resolvedRole,
    }
  }

  if (!normalizeAccountRole(profile.role)) {
    if (!resolvedRole) {
      // If no role is found anywhere, default to 'resident' instead of throwing
      // This handles cases where the profile was created but role wasn't saved properly
      console.warn('No role found for user, defaulting to resident. User:', user.uid, 'Email:', user.email)
      profile.role = 'resident'
      // Save the default role to prevent future issues
      if (firestore) {
        try {
          await saveProfileForUser({
            user,
            role: 'resident',
            displayName: profile.displayName || user.displayName || '',
            accountStatus: user.emailVerified ? 'active' : 'pending_verification',
          })
        } catch (saveError) {
          // Ignore save errors - we still allow login with default role
        }
      }
    } else {
      profile.role = resolvedRole
    }
  } else {
    profile.role = resolvedRole
  }

  setCurrentUserLocal(profile)
  emitProfileUpdated(profile)

  if (isAccountDeactivated(profile)) {
    try {
      await fbSignOut(auth)
    } catch (e) {
      // ignore
    }
    setCurrentUserLocal(null)
    emitProfileUpdated(null)
    throw new Error('auth/account-deactivated: This account has been deactivated. Please contact support.')
  }

  return { ...profile, authSource }
}

export async function logout() {
  await Promise.all([auth, prodAuth].filter(Boolean).map((provider) => fbSignOut(provider).catch(() => null)))
  cacheAccountPreferences(getCurrentUser())
  setCurrentUserLocal(null)
  emitProfileUpdated(null)
}

export async function deactivateCurrentUserAccount() {
  await waitForAuthReady()
  const current = auth && auth.currentUser
  if (!current) throw new Error('Not authenticated')

  if (BACKEND_URL) {
    const token = await current.getIdToken()
    const res = await fetch(`${BACKEND_URL}/deactivateUserAccount`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw new Error(data?.error || 'Backend error')
    }
  }

  const profile = { ...(getCurrentUser() || {}), id: current.uid, accountStatus: 'deactivated' }
  setCurrentUserLocal(profile)
  emitProfileUpdated(profile)
  await logout()
  return profile
}

export async function deleteCurrentUserAccount() {
  await waitForAuthReady()
  const current = auth && auth.currentUser
  if (!current) throw new Error('Not authenticated')

  if (BACKEND_URL) {
    const token = await current.getIdToken()
    const res = await fetch(`${BACKEND_URL}/deleteUserAccount`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw new Error(data?.error || 'Backend error')
    }
  }

  await logout()
}

function queueProfileUpdates(updates) {
  try {
    const queued = JSON.parse(localStorage.getItem(PROFILE_UPDATE_QUEUE_KEY) || '{}') || {}
    localStorage.setItem(PROFILE_UPDATE_QUEUE_KEY, JSON.stringify({ ...queued, ...(updates || {}) }))
  } catch (e) {
    // ignore storage failures
  }
}

function takeQueuedProfileUpdates() {
  try {
    const queued = JSON.parse(localStorage.getItem(PROFILE_UPDATE_QUEUE_KEY) || '{}') || {}
    return queued && typeof queued === 'object' ? queued : {}
  } catch (e) {
    return {}
  }
}

function clearQueuedProfileUpdates() {
  try {
    localStorage.removeItem(PROFILE_UPDATE_QUEUE_KEY)
  } catch (e) {
    // ignore storage failures
  }
}

export async function flushQueuedProfileUpdates() {
  const queued = takeQueuedProfileUpdates()
  if (!Object.keys(queued).length) return null
  await waitForAuthReady()
  const current = getActiveUser()
  if (!current) return null
  const token = await current.getIdToken().catch(() => null)
  if (!BACKEND_URL || !token) return null

  const response = await fetch(`${BACKEND_URL}/updateUserProfile`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(queued),
  }).catch(() => null)
  if (!response?.ok) return null

  const data = await response.json().catch(() => ({}))
  clearQueuedProfileUpdates()
  const profile = data?.profile
    ? { id: current.uid, email: current.email, ...(getCurrentUser() || {}), ...(data.profile || {}) }
    : { id: current.uid, email: current.email, ...(getCurrentUser() || {}), ...queued }
  cacheCurrentUserProfile(profile)
  return profile
}

export async function updateCurrentUserProfile(updates) {
  await waitForAuthReady()

  if (auth && !auth.currentUser) {
    try {
      await ensureAnonymous()
    } catch (e) {
      // ignore
    }
  }

  const current = auth && auth.currentUser
  if (!current) throw new Error('Not authenticated')
  const uid = current.uid
  const backendOnline = await isBackendAvailable()

  if (!backendOnline) {
    const local = getCurrentUser() || { id: uid, email: current.email }
    const merged = { ...local, ...updates, id: uid, email: current.email }
    queueProfileUpdates(updates)
    return cacheCurrentUserProfile(merged)
  }

  // Prefer saving via backend functions when available so server becomes source of truth.
  if (BACKEND_URL && backendOnline) {
    try {
      const token = await current.getIdToken()
      const res = await fetch(`${BACKEND_URL}/updateUserProfile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(updates || {}),
      })

      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data?.error || 'Backend error')
      }
      const profile = data?.profile ? { id: uid, email: current.email, ...(data.profile || {}) } : { id: uid, email: current.email }
      setCurrentUserLocal(profile)
      cacheAccountPreferences(profile)
      emitProfileUpdated(profile)
      return profile
    } catch (e) {
      // If backend request fails, keep a local profile so the UI can continue.
      const local = getCurrentUser() || { id: uid, email: current.email }
      const merged = { ...local, ...updates, id: uid, email: current.email }
      queueProfileUpdates(updates)
      return cacheCurrentUserProfile(merged)
    }
  }

  if (firestore) {
    await setDoc(doc(firestore, 'profiles', uid), { ...updates, updatedAt: serverTimestamp() }, { merge: true })
    const snap = await getDoc(doc(firestore, 'profiles', uid))
    const profile = snap.exists() ? { id: uid, ...(snap.data() || {}) } : { id: uid }
    setCurrentUserLocal(profile)
    emitProfileUpdated(profile)
    return profile
  }
  // fallback: update local cache
  const local = getCurrentUser() || { id: uid }
  const merged = { ...local, ...updates }
  return cacheCurrentUserProfile(merged)
}

export function initAuthListener() {
  if (!auth) return

  onAuthStateChanged(auth, async (user) => {
    await waitForFirebaseReady()

    if (!user) {
      // Don't clear cached profile here.
      // On initial page load, Firebase auth can briefly report null before
      // restoring the session; clearing would wipe the UI on refresh.
      // Explicit logout() already clears local state.
      try {
        await ensureAnonymous()
      } catch (e) {
        // ignore
      }
      return
    }

    // Load profile from backend first when available; fallback to Firestore.
    if (BACKEND_URL && await isBackendAvailable()) {
      try {
        const token = await user.getIdToken()
        const res = await fetch(
          `${BACKEND_URL}/getUserProfile/${encodeURIComponent(user.uid)}?userId=${encodeURIComponent(user.uid)}`,
          {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${token}`,
            },
          },
        )
        const data = await res.json().catch(() => ({}))
        if (res.ok) {
          const backendProfile = data?.profile || null
          const profile = backendProfile
            ? { id: user.uid, email: user.email, ...(backendProfile || {}) }
            : { id: user.uid, email: user.email }
          const loadedFromBackend = Boolean(backendProfile)
          if (isAccountDeactivated(profile)) {
            await fbSignOut(auth)
            setCurrentUserLocal(null)
            emitProfileUpdated(null)
            return
          }
          setCurrentUserLocal(profile)
          emitProfileUpdated(profile)
          if (loadedFromBackend) {
            return
          }
        }
      } catch (e) {
        // ignore and fallback
      }
    }

    try {
      if (firestore) {
        const snap = await getDoc(doc(firestore, 'profiles', user.uid))
        const profile = snap.exists() ? { id: user.uid, email: user.email, ...(snap.data() || {}) } : { id: user.uid, email: user.email }
        setCurrentUserLocal(profile)
        emitProfileUpdated(profile)
      } else {
        setCurrentUserLocal({ id: user.uid, email: user.email })
        emitProfileUpdated({ id: user.uid, email: user.email })
      }
    } catch (e) {
      setCurrentUserLocal({ id: user.uid, email: user.email })
      emitProfileUpdated({ id: user.uid, email: user.email })
    }
  })
}

export default { registerUser, loginUser, logout, getCurrentUser, updateCurrentUserProfile, initAuthListener }
