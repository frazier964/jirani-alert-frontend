importScripts('https://www.gstatic.com/firebasejs/10.11.0/firebase-app-compat.js')
importScripts('https://www.gstatic.com/firebasejs/10.11.0/firebase-messaging-compat.js')

firebase.initializeApp({
  apiKey: 'AIzaSyD1mpP_omm9poTSwMWJq5oyBrPcSYHSYr8',
  authDomain: 'jiranialert.firebaseapp.com',
  projectId: 'jiranialert',
  storageBucket: 'jiranialert.firebasestorage.app',
  messagingSenderId: '232389120138',
  appId: '1:232389120138:web:b2b70087a13ad3413c9d73',
})

firebase.messaging().onBackgroundMessage((payload) => {
  const notification = payload.notification || {}
  const reportId = payload.data?.reportId || ''
  const url = payload.data?.url || (reportId ? `/responder/incidents/${reportId}` : '/responder/dashboard')

  self.registration.showNotification(notification.title || 'Jirani Alert emergency', {
    body: notification.body || 'A new emergency incident is available.',
    icon: '/jirani-alert-logo.svg',
    badge: '/jirani-alert-logo.svg',
    data: { url },
  })
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = event.notification.data?.url || '/responder/dashboard'
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
    for (const client of clientList) {
      if ('focus' in client) {
        client.navigate(url)
        return client.focus()
      }
    }
    return clients.openWindow(url)
  }))
})
