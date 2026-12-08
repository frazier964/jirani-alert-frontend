let admin
try {
  admin = require('firebase-admin')
} catch {
  admin = require('../../backend/functions/node_modules/firebase-admin')
}

function getFirebaseAdmin({ requireServiceAccount = false } = {}) {
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT || 'jiranialert'
  const serviceAccountValue = process.env.FIREBASE_SERVICE_ACCOUNT
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, '\n')

  if (requireServiceAccount && process.env.VERCEL && !serviceAccountValue && !(privateKey && process.env.FIREBASE_ADMIN_CLIENT_EMAIL)) {
    throw new Error('Firebase Admin credentials are required. Configure FIREBASE_SERVICE_ACCOUNT in Vercel.')
  }
  if (admin.apps.length) return admin

  if (serviceAccountValue) {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(serviceAccountValue)), projectId })
  } else if (privateKey && process.env.FIREBASE_ADMIN_CLIENT_EMAIL) {
    admin.initializeApp({
      credential: admin.credential.cert({ projectId, clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL, privateKey }),
      projectId,
    })
  } else {
    admin.initializeApp({ projectId })
  }

  return admin
}

module.exports = { getFirebaseAdmin }
