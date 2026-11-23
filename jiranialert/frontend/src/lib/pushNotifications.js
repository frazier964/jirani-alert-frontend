import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging'
import { app } from './firebase'
import { updateCurrentUserProfile } from './auth'

export async function registerResponderPushNotifications() {
  if (!app || typeof window === 'undefined' || !('Notification' in window) || !('serviceWorker' in navigator)) {
    throw new Error('Push notifications are not supported by this browser.')
  }
  if (!(await isSupported())) throw new Error('Push notifications are not supported on this device.')

  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('Notification permission was not granted.')

  const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js')
  await navigator.serviceWorker.ready
  const messaging = getMessaging(app)
  const vapidKey = String(import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim()
  if (!vapidKey) throw new Error('Push notification setup is missing the VAPID key.')

  const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration: registration })
  if (!token) throw new Error('A device notification token could not be created.')

  await updateCurrentUserProfile({ fcmToken: token, fcmTokens: [token] })
  return token
}

export async function listenForForegroundAlerts(onAlert) {
  if (!app || !(await isSupported())) return () => {}
  const messaging = getMessaging(app)
  return onMessage(messaging, (payload) => onAlert(payload))
}
