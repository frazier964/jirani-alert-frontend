const { getFirebaseAdmin } = require('./firebase-admin.cjs')

function timestampMillis(value) {
  if (value && typeof value.toMillis === 'function') return value.toMillis()
  return new Date(value || 0).getTime()
}

module.exports = async function listSystemAnnouncements(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET') return res.status(405).json({ error: 'Use GET for this endpoint' })

  try {
    const firebaseAdmin = getFirebaseAdmin({ requireServiceAccount: true })
    const snapshot = await firebaseAdmin.firestore().collection('broadcasts').limit(100).get()
    const announcements = snapshot.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .filter((announcement) => announcement.isGlobal === true && announcement.status !== 'removed')
      .sort((left, right) => timestampMillis(right.createdAt) - timestampMillis(left.createdAt))
      .slice(0, 20)
    return res.status(200).json({ announcements })
  } catch (error) {
    console.error('System announcement listing failed:', error)
    return res.status(500).json({ error: 'System announcements could not be loaded. Please retry.' })
  }
}
