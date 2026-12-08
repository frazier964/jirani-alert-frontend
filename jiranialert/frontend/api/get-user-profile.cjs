const { getFirebaseAdmin } = require('./firebase-admin.cjs')

const ALLOWED_ROLES = new Set(['resident', 'responder', 'admin', 'superadmin'])

function normalizeRole(value) {
  const role = String(value || '').trim().toLowerCase()
  return ALLOWED_ROLES.has(role) ? role : null
}

function getUserId(req) {
  const queryUserId = req.query?.userId
  if (typeof queryUserId === 'string') return queryUserId.trim()
  return new URL(req.url || '/', 'http://localhost').searchParams.get('userId')?.trim() || ''
}

function authErrorCode(error) {
  return typeof error?.code === 'string' ? error.code : ''
}

module.exports = async function getUserProfile(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET') return res.status(405).json({ error: 'Use GET for this endpoint' })

  const match = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i)
  if (!match) return res.status(401).json({ error: 'Sign in to view your account profile' })

  try {
    const firebaseAdmin = getFirebaseAdmin({ requireServiceAccount: true })
    let tokenUser
    try {
      tokenUser = await firebaseAdmin.auth().verifyIdToken(match[1])
    } catch {
      return res.status(401).json({ error: 'Your session has expired. Sign in again and retry.' })
    }

    const userId = getUserId(req)
    if (!userId) return res.status(400).json({ error: 'userId is required' })
    if (userId !== tokenUser.uid) return res.status(403).json({ error: 'You can only access your own profile' })

    const db = firebaseAdmin.firestore()
    const profileSnapshot = await db.collection('profiles').doc(userId).get()
    const currentProfile = profileSnapshot.exists ? profileSnapshot.data() || {} : {}
    let authUser = null
    try {
      authUser = await firebaseAdmin.auth().getUser(userId)
    } catch (error) {
      if (authErrorCode(error) !== 'auth/user-not-found') throw error
    }

    const email = String(currentProfile.email || authUser?.email || tokenUser.email || '').trim()
    const profileRole = normalizeRole(currentProfile.role) || normalizeRole(currentProfile.accountType)
    const claims = { ...(authUser?.customClaims || {}), ...tokenUser }
    const claimRole =
      normalizeRole(claims.role) ||
      normalizeRole(claims.accountType) ||
      normalizeRole(authUser?.role) ||
      normalizeRole(authUser?.accountType)

    let role = profileRole || claimRole
    if (!role && email) {
      const roleIndexSnapshot = await db.collection('accountRoles').doc(email.toLowerCase()).get()
      const roleIndex = roleIndexSnapshot.exists ? roleIndexSnapshot.data() || {} : {}
      if (!roleIndex.uid || roleIndex.uid === userId) role = normalizeRole(roleIndex.role)
    }

    if (!profileSnapshot.exists && !authUser) {
      return res.status(200).json({ profile: null })
    }

    const firstName = currentProfile.firstName || authUser?.displayName?.split(/\s+/)[0] || ''
    const resolvedProfile = {
      id: userId,
      uid: userId,
      email,
      ...currentProfile,
      displayName: currentProfile.firstName || currentProfile.displayName || authUser?.displayName || '',
      firstName,
      lastName: currentProfile.lastName || '',
      fullName: currentProfile.fullName || [firstName || authUser?.displayName || '', currentProfile.lastName || ''].filter(Boolean).join(' '),
    }

    if (role) {
      resolvedProfile.role = role
      resolvedProfile.accountType = resolvedProfile.accountType || role
      if (!resolvedProfile.accountStatus) {
        resolvedProfile.accountStatus = authUser?.emailVerified || currentProfile.emailVerified ? 'active' : 'pending_verification'
      }
    }

    if (authUser) {
      const emailVerified = Boolean(authUser.emailVerified || tokenUser.email_verified || currentProfile.emailVerified)
      const currentStatus = String(currentProfile.accountStatus || '').toLowerCase()
      resolvedProfile.emailVerified = emailVerified
      resolvedProfile.accountStatus = ['suspended', 'deactivated', 'rejected'].includes(currentStatus)
        ? currentStatus
        : emailVerified
        ? 'active'
        : 'pending_verification'
    }

    return res.status(200).json({ profile: resolvedProfile })
  } catch (error) {
    console.error('User profile lookup failed:', error)
    return res.status(500).json({ error: 'Your account profile could not be loaded. Please retry.' })
  }
}
