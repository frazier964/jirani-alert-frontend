const { getFirebaseAdmin } = require('./firebase-admin.cjs')

module.exports = async function listEmergencyReports(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET') return res.status(405).json({ error: 'Use GET for this endpoint' })
  try {
    const firebaseAdmin = getFirebaseAdmin()
    const match = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i)
    if (!match) return res.status(401).json({ error: 'Sign in to view emergency incidents' })
    let user
    try {
      user = await firebaseAdmin.auth().verifyIdToken(match[1])
    } catch {
      return res.status(401).json({ error: 'Your session has expired. Sign in again and retry.' })
    }

    const db = firebaseAdmin.firestore()
    const profile = (await db.collection('profiles').doc(user.uid).get()).data() || {}
    const role = String(user.role || profile.role || profile.accountType || '').trim().toLowerCase()
    if (!['admin', 'responder'].includes(role)) {
      return res.status(403).json({ error: 'Responder access is required' })
    }

    const requestedLimit = Number(req.query?.limit || 25)
    const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(Math.floor(requestedLimit), 100)) : 25
    const snapshot = await db.collection('reports').orderBy('createdAt', 'desc').limit(limit).get()
    return res.status(200).json({ reports: snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) })
  } catch (error) {
    console.error('Emergency incident listing failed:', error)
    return res.status(500).json({ error: 'Emergency incidents could not be loaded. Please retry.' })
  }
}
