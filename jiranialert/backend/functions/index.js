const { onRequest } = require('firebase-functions/v2/https')
const admin = require('firebase-admin')
const firestoreAdmin = require('firebase-admin/firestore')
const { getFirestore } = firestoreAdmin
const nodemailer = require('nodemailer')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

function loadLocalEnv() {
  const envFile = path.join(__dirname, '.env')
  if (!fs.existsSync(envFile)) return

  const data = fs.readFileSync(envFile, 'utf8')
  data.split(/\r?\n/).forEach((line) => {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) return
    const equalsIndex = trimmed.indexOf('=')
    if (equalsIndex === -1) return

    const key = trimmed.slice(0, equalsIndex).trim()
    let value = trimmed.slice(equalsIndex + 1).trim()
    if (value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1)
    }
    if (process.env[key] === undefined) {
      process.env[key] = value
    }
  })
}

loadLocalEnv()

const isLocalRuntime =
  process.env.FUNCTIONS_EMULATOR === 'true' ||
  process.env.NODE_ENV !== 'production'

if (isLocalRuntime) {
  // Align with firebase.json emulator ports to avoid startup timeouts and
  // metadata lookups against unavailable local endpoints.
  if (!process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099'
  }
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:9001'
  }
  if (!process.env.GOOGLE_CLOUD_PROJECT) {
    process.env.GOOGLE_CLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'jiranialert'
  }
  if (!process.env.GCLOUD_PROJECT) {
    process.env.GCLOUD_PROJECT = process.env.GOOGLE_CLOUD_PROJECT
  }
}

admin.initializeApp()

const db = getFirestore()

function serverTimestampValue() {
  if (admin.firestore?.FieldValue?.serverTimestamp) {
    return admin.firestore.FieldValue.serverTimestamp()
  }
  if (firestoreAdmin.FieldValue?.serverTimestamp) {
    return firestoreAdmin.FieldValue.serverTimestamp()
  }
  throw new Error('Firestore serverTimestamp is unavailable')
}

const allowedOrigins = new Set([
  'http://localhost:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
  'https://jirani-alert-frontend.vercel.app',
])
const defaultFrontendAppUrl = 'https://jirani-alert-frontend.vercel.app'

const allowedRoles = new Set(['resident', 'responder', 'admin', 'superadmin'])
let mailTransporter = null

function normalizeEnvValue(value) {
  if (typeof value !== 'string') return ''
  let normalized = value.trim()
  if (normalized.startsWith('"') && normalized.endsWith('"')) {
    normalized = normalized.slice(1, -1)
  }
  return normalized
}

function getEnv(name) {
  return normalizeEnvValue(process.env[name] || process.env[name.toLowerCase()] || '')
}

function getMailFromAddress() {
  return (
    getEnv('MAIL_FROM') ||
    getEnv('GMAIL_USER') ||
    getEnv('SMTP_USER') ||
    'Jirani Alert <no-reply@jiranialert.local>'
  )
}

function getMailTransporter() {
  const gmailUser = getEnv('GMAIL_USER')
  const gmailPass = getEnv('GMAIL_APP_PASSWORD').replace(/\s+/g, '')
  const smtpHost = getEnv('SMTP_HOST')
  const smtpPort = Number(getEnv('SMTP_PORT') || 587)
  const smtpUser = getEnv('SMTP_USER')
  const smtpPass = getEnv('SMTP_PASS')

  if (!gmailUser && !smtpHost) {
    console.warn('Email not configured: missing SMTP or Gmail credentials')
    return null
  }
  if (mailTransporter) return mailTransporter

  if (gmailUser && !gmailPass) {
    console.warn('Email not configured: GMAIL_APP_PASSWORD is missing')
    return null
  }

  if (gmailUser && gmailPass) {
    console.log(`Configuring Gmail SMTP transporter for ${gmailUser}`)
    mailTransporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 587,
      secure: false,
      auth: {
        user: gmailUser,
        pass: gmailPass,
      },
      tls: {
        rejectUnauthorized: false,
      },
    })
    return mailTransporter
  }

  if (smtpHost && smtpUser && smtpPass) {
    mailTransporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
    })
    return mailTransporter
  }

  if (smtpHost && (!smtpUser || !smtpPass)) {
    console.warn('Email not configured: SMTP_HOST requires SMTP_USER and SMTP_PASS')
    return null
  }

  return null
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function normalizeFrontendAppUrl(value) {
  const candidate = String(value || '').trim().replace(/\/+$/, '')
  if (!candidate || /^(null|undefined)$/i.test(candidate)) return null
  try {
    const parsed = new URL(candidate)
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.toString().replace(/\/$/, '') : null
  } catch {
    return null
  }
}

function getConfiguredFrontendAppUrl() {
  return normalizeFrontendAppUrl(getEnv('APP_URL')) || defaultFrontendAppUrl
}

function getFrontendAppUrl(req) {
  const origin = normalizeFrontendAppUrl(req?.get?.('origin'))
  return origin && isAllowedOrigin(origin) ? origin : getConfiguredFrontendAppUrl()
}

function normalizeVerificationLink(link, appUrl, role) {
  const destination = normalizeFrontendAppUrl(appUrl) || getConfiguredFrontendAppUrl()
  try {
    const source = new URL(link)
    const mode = source.searchParams.get('mode')
    const oobCode = source.searchParams.get('oobCode')
    if (mode !== 'verifyEmail' || !oobCode) {
      throw new Error('Firebase returned an incomplete verification link')
    }
    const verificationPage = new URL('/verify-email', destination)
    verificationPage.searchParams.set('mode', mode)
    verificationPage.searchParams.set('oobCode', oobCode)
    if (normalizeRole(role)) verificationPage.searchParams.set('accountType', normalizeRole(role))
    return verificationPage.toString()
  } catch (error) {
    throw new Error(`Unable to create a valid verification link: ${error.message}`)
  }
}

async function generateEmailVerificationLink(to, appUrl, role) {
  const destinationAppUrl = normalizeFrontendAppUrl(appUrl) || getConfiguredFrontendAppUrl()
  if (!to) {
    throw new Error('Recipient email is required for verification link generation')
  }

  const link = await admin.auth().generateEmailVerificationLink(to, {
    url: `${destinationAppUrl}/verify-email`,
    handleCodeInApp: true,
  })

  return normalizeVerificationLink(link, destinationAppUrl, role)
}

async function sendSignupConfirmationEmail({ to, displayName, firstName, fullName, role, verificationLink, appUrl }) {
  const transporter = getMailTransporter()
  if (!to) return { sent: false, reason: 'Recipient email is required', verificationLink }
  if (!transporter) return { sent: false, reason: 'Email is not configured', verificationLink }

  const mailFrom = getMailFromAddress()
  const resolvedAppUrl = normalizeFrontendAppUrl(appUrl) || getConfiguredFrontendAppUrl()
  const safeName = firstName || displayName || fullName || 'there'
  const roleLabel = role === 'responder' ? 'Emergency Responder' : role === 'admin' ? 'Local Admin' : 'Resident'
  const roleTone = role === 'responder' ? '#0f766e' : role === 'admin' ? '#7c2d12' : '#1d4ed8'
  const htmlName = escapeHtml(safeName)
  const htmlRoleLabel = escapeHtml(roleLabel)
  const htmlAppUrl = escapeHtml(resolvedAppUrl)
  const verificationHref = verificationLink || `${resolvedAppUrl}/verify-email`
  const htmlVerificationLink = escapeHtml(verificationHref)
  const verificationPreview = escapeHtml(new URL(verificationHref).host)

  const info = await transporter.sendMail({
    from: mailFrom,
    replyTo: mailFrom,
    to,
    subject: 'Confirm your Jirani Alert account',
    text: [
      `Hi ${safeName},`,
      '',
      `Thanks for signing up for Jirani Alert as a ${roleLabel}.`,
      '',
      'Verify your email to activate your account and unlock the correct dashboard for your role.',
      '',
      `Verification link: ${verificationHref}`,
      '',
      `Open Jirani Alert: ${resolvedAppUrl}`,
      '',
      'Stay safe,',
      'JIRANIALERT team',
    ].join('\n'),
    html: `
      <div style="margin:0;padding:0;background:#eef4fb">
        <div style="max-width:680px;margin:0 auto;padding:28px 16px;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
          <div style="border-radius:28px;overflow:hidden;border:1px solid #dbe4f0;box-shadow:0 18px 60px rgba(15,23,42,0.12)">
            <div style="background:linear-gradient(135deg,#0f3d91 0%,#2563eb 55%,#1d4ed8 100%);padding:30px 32px;color:#fff">
              <div style="font-size:12px;letter-spacing:0.18em;text-transform:uppercase;opacity:0.9">Jirani Alert</div>
              <h1 style="margin:10px 0 0;font-size:30px;line-height:1.15">Verify your email address</h1>
              <p style="margin:14px 0 0;font-size:15px;line-height:1.7;color:#eff6ff">Complete signup to unlock your ${htmlRoleLabel} dashboard.</p>
            </div>
            <div style="background:#ffffff;padding:32px">
              <div style="display:inline-block;border-radius:999px;background:${roleTone};color:#fff;padding:8px 14px;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase">${htmlRoleLabel}</div>
              <p style="margin:18px 0 0;font-size:16px;line-height:1.8">Hi ${htmlName},</p>
              <p style="margin:12px 0 0;font-size:16px;line-height:1.8;color:#334155">Your account is ready. Confirm this address so Jirani Alert can activate the profile you registered for and keep your emergency notifications flowing to the right dashboard.</p>
              <div style="margin:28px 0;padding:18px 20px;border-radius:20px;background:#f8fafc;border:1px solid #e2e8f0">
                <p style="margin:0;font-size:14px;line-height:1.7;color:#475569">Use the button below to verify your email. After that, sign in again and you will be taken to the account type you registered as.</p>
              </div>
              <p style="margin:0 0 28px">
                <a href="${htmlVerificationLink}" style="display:inline-block;background:#2563eb;color:#fff;padding:15px 24px;border-radius:14px;text-decoration:none;font-weight:700;box-shadow:0 10px 24px rgba(37,99,235,0.28)">Verify email</a>
              </p>
              <div style="padding:16px 18px;border-radius:16px;background:#f8fafc;border:1px solid #e2e8f0">
                <p style="margin:0;font-size:13px;line-height:1.6;color:#475569">If the button does not work, open the link below.</p>
                <p style="margin:8px 0 0;font-size:13px;line-height:1.6;color:#64748b;word-break:break-word">${verificationPreview}</p>
              </div>
              <p style="margin:22px 0 0;font-size:13px;line-height:1.6;color:#64748b">If you did not create a Jirani Alert account, you can ignore this email.</p>
              <p style="margin:18px 0 0;font-size:13px;color:#64748b">Open Jirani Alert: <a href="${htmlAppUrl}" style="color:#2563eb;text-decoration:none">${htmlAppUrl}</a></p>
            </div>
          </div>
          <p style="margin:18px 0 0;text-align:center;font-size:13px;font-weight:700;letter-spacing:0.08em;color:#475569">JIRANIALERT team</p>
        </div>
      </div>
    `,
  })

  console.log(`Sent verification email to ${to}. messageId=${info.messageId || 'unknown'}`)
  return { sent: true, messageId: info.messageId, verificationLink }
}

function getConfiguredAdminEmails() {
  return getEnv('SUPER_ADMIN_EMAILS')
    .split(/[;,]/)
    .map((email) => email.trim().toLowerCase())
    .filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
}

async function getEmergencyAdminEmails() {
  const configured = getConfiguredAdminEmails()
  const [roleAdmins, accountTypeAdmins] = await Promise.all([
    db.collection('profiles').where('role', '==', 'admin').get(),
    db.collection('profiles').where('accountType', '==', 'admin').get(),
  ])
  const admins = new Map(roleAdmins.docs.concat(accountTypeAdmins.docs).map((profile) => [profile.id, profile]))
  const profileEmails = [...admins.values()]
    .map((snap) => String(snap.data()?.email || '').trim().toLowerCase())
    .filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
  return [...new Set([...configured, ...profileEmails])]
}

function supportRequestRateLimitRef(kind, value) {
  const digest = crypto.createHash('sha256').update(value).digest('hex')
  return db.collection('supportRequestRateLimits').doc(`${kind}_${digest}`)
}

function nextSupportRateLimit(snapshot, now, limit) {
  const previousWindow = Number(snapshot.get('windowStartedAtMs')) || now
  const expired = now - previousWindow >= 60 * 60 * 1000
  const count = expired ? 0 : Number(snapshot.get('count')) || 0
  if (count >= limit) return null
  return {
    count: count + 1,
    windowStartedAtMs: expired ? now : previousWindow,
  }
}

async function createSupportRequestWithRateLimit(request, clientIp) {
  const requestRef = db.collection('supportRequests').doc()
  const emailLimitRef = supportRequestRateLimitRef('email', request.email)
  const ipLimitRef = supportRequestRateLimitRef('ip', clientIp || 'unknown')
  const now = Date.now()

  await db.runTransaction(async (transaction) => {
    const emailLimitSnapshot = await transaction.get(emailLimitRef)
    const ipLimitSnapshot = await transaction.get(ipLimitRef)
    const emailLimit = nextSupportRateLimit(emailLimitSnapshot, now, 3)
    const ipLimit = nextSupportRateLimit(ipLimitSnapshot, now, 20)
    if (!emailLimit || !ipLimit) {
      const error = new Error('Too many support requests. Please try again later.')
      error.status = 429
      throw error
    }

    transaction.set(emailLimitRef, { ...emailLimit, updatedAt: serverTimestampValue() })
    transaction.set(ipLimitRef, { ...ipLimit, updatedAt: serverTimestampValue() })
    transaction.create(requestRef, {
      ...request,
      status: 'open',
      emailDelivery: {
        requesterConfirmation: 'pending',
        adminNotification: 'pending',
      },
      createdAt: serverTimestampValue(),
      updatedAt: serverTimestampValue(),
    })
  })

  return requestRef
}

async function sendSupportRequestEmail(transporter, label, mail) {
  try {
    await transporter.sendMail(mail)
    return { status: 'sent' }
  } catch (error) {
    console.error(`Support ${label} email failed:`, error?.message || error)
    return { status: 'failed' }
  }
}

async function deliverSupportRequestEmails({ ticketId, fullName, email, category, priority, issue }) {
  const transporter = getMailTransporter()
  if (!transporter) {
    return {
      requesterConfirmation: { status: 'not_configured' },
      adminNotification: { status: 'not_configured' },
    }
  }

  let adminEmails = []
  let recipientLookupFailed = false
  try {
    adminEmails = await getEmergencyAdminEmails()
  } catch (error) {
    recipientLookupFailed = true
    console.error('Unable to resolve support email recipients:', error?.message || error)
  }

  const ticketCode = `SUP-${ticketId.slice(0, 8).toUpperCase()}`
  const safe = {
    ticketCode: escapeHtml(ticketCode),
    fullName: escapeHtml(fullName),
    email: escapeHtml(email),
    category: escapeHtml(category),
    priority: escapeHtml(priority),
    issue: escapeHtml(issue),
  }
  const mailFrom = getMailFromAddress()
  const requesterMail = sendSupportRequestEmail(transporter, 'requester confirmation', {
    from: mailFrom,
    replyTo: mailFrom,
    to: email,
    subject: `Support request received (${ticketCode})`,
    text: [
      `Hello ${fullName},`,
      '',
      `This confirms that Jirani Alert Support received your request ${ticketCode}.`,
      `Category: ${category}`,
      `Priority: ${priority}`,
      '',
      'Our support team will review your request and contact you at this email address.',
      '',
      'Jirani Alert Support',
    ].join('\n'),
    html: `<div style="font-family:Arial,sans-serif;color:#0f172a"><h1 style="color:#047857">Support request received</h1><p>Hello ${safe.fullName},</p><p>This confirms that Jirani Alert Support received your request <strong>${safe.ticketCode}</strong>.</p><p><strong>Category:</strong> ${safe.category}<br><strong>Priority:</strong> ${safe.priority}</p><p>Our support team will review your request and contact you at this email address.</p></div>`,
  })

  if (!adminEmails.length) {
    return {
      requesterConfirmation: await requesterMail,
      adminNotification: { status: recipientLookupFailed ? 'failed' : 'no_admin_recipients' },
    }
  }

  const adminMail = sendSupportRequestEmail(transporter, 'admin notification', {
    from: mailFrom,
    replyTo: email,
    to: adminEmails,
    subject: `New support request ${ticketCode}: ${category}`,
    text: [
      `A guest submitted support request ${ticketCode}.`,
      `Name: ${fullName}`,
      `Email: ${email}`,
      `Category: ${category}`,
      `Priority: ${priority}`,
      '',
      'Request details:',
      issue,
    ].join('\n'),
    html: `<div style="font-family:Arial,sans-serif;color:#0f172a"><h1 style="color:#b91c1c">New support request</h1><p><strong>${safe.ticketCode}</strong></p><p><strong>Name:</strong> ${safe.fullName}<br><strong>Email:</strong> ${safe.email}<br><strong>Category:</strong> ${safe.category}<br><strong>Priority:</strong> ${safe.priority}</p><h2>Request details</h2><p style="white-space:pre-wrap">${safe.issue}</p><p><a href="mailto:${safe.email}">Reply to the guest</a></p></div>`,
  })

  const [requesterConfirmation, adminNotification] = await Promise.all([requesterMail, adminMail])
  return { requesterConfirmation, adminNotification }
}

async function sendEmergencyReportEmails({ reportId, type, title, description, location, severity, reporterName, reporterPhone, reporterEmail, appUrl }) {
  const transporter = getMailTransporter()
  if (!transporter) return { sent: false, reason: 'Email is not configured' }

  const mailFrom = getMailFromAddress()
  const reportCode = `JA-${reportId.slice(-8).toUpperCase()}`
  const reportUrl = `${appUrl}/report-emergency/${encodeURIComponent(reportId)}`
  const safe = {
    type: escapeHtml(type), title: escapeHtml(title), description: escapeHtml(description), location: escapeHtml(location),
    severity: escapeHtml(severity), reporterName: escapeHtml(reporterName || 'Not provided'), reporterPhone: escapeHtml(reporterPhone || 'Not provided'),
    reportCode: escapeHtml(reportCode), reportUrl: escapeHtml(reportUrl),
  }
  const adminEmails = await getEmergencyAdminEmails()
  const jobs = []

  if (adminEmails.length) {
    jobs.push(transporter.sendMail({
      from: mailFrom, replyTo: mailFrom, to: adminEmails,
      subject: `Emergency alert ${reportCode}: ${type}`,
      text: `A new ${type} emergency has been reported.\n\nReport: ${reportCode}\nTitle: ${title}\nSeverity: ${severity}\nLocation: ${location}\nDescription: ${description}\nReporter: ${reporterName || 'Not provided'}\nPhone: ${reporterPhone || 'Not provided'}\nEmail: ${reporterEmail || 'Not provided'}`,
      html: `<div style="font-family:Arial,sans-serif;color:#0f172a"><h1 style="color:#b91c1c">New emergency alert</h1><p><strong>${safe.reportCode}</strong> · ${safe.type} · ${safe.severity}</p><p><strong>Location:</strong> ${safe.location}</p><p><strong>Details:</strong> ${safe.description}</p><hr><p><strong>Reporter:</strong> ${safe.reporterName}<br><strong>Phone:</strong> ${safe.reporterPhone}<br><strong>Email:</strong> ${escapeHtml(reporterEmail || 'Not provided')}</p></div>`,
    }))
  }
  if (reporterEmail) {
    jobs.push(transporter.sendMail({
      from: mailFrom, replyTo: mailFrom, to: reporterEmail,
      subject: `Emergency report received (${reportCode})`,
      text: `Your ${type} emergency report has been received. Report ID: ${reportCode}. Responders are being notified. Track it here: ${reportUrl}`,
      html: `<div style="font-family:Arial,sans-serif;color:#0f172a"><h1 style="color:#047857">Emergency report received</h1><p>Your <strong>${safe.type}</strong> report has been received and responders are being notified.</p><p><strong>Report ID:</strong> ${safe.reportCode}</p><p><a href="${safe.reportUrl}" style="display:inline-block;background:#2563eb;color:#fff;padding:12px 18px;border-radius:10px;text-decoration:none;font-weight:bold">Track my report</a></p></div>`,
    }))
  }
  const results = await Promise.allSettled(jobs)
  const sent = results.filter((result) => result.status === 'fulfilled').length
  results.filter((result) => result.status === 'rejected').forEach((result) => console.error('Emergency email failed:', result.reason))
  return { sent: sent > 0, recipients: sent, adminRecipients: adminEmails.length, reporterConfirmation: Boolean(reporterEmail) }
}

function getEmailTestSecret() {
  return getEnv('EMAIL_TEST_SECRET')
}

function verifyTestEmailAccess(req) {
  const secret = getEmailTestSecret()
  if (secret) {
    const token = String((req.query && req.query.secret) || (req.body && req.body.secret) || '').trim()
    if (!token || token !== secret) {
      const error = new Error('Invalid email test secret')
      error.status = 401
      throw error
    }
  } else if (process.env.NODE_ENV === 'production') {
    const error = new Error('Email test endpoint is disabled in production')
    error.status = 403
    throw error
  }
}

async function sendTestEmail({ to, subject, message, verificationLink }) {
  const transporter = getMailTransporter()
  if (!transporter || !to) return { sent: false, reason: 'Email is not configured. Set GMAIL_APP_PASSWORD or SMTP_* in backend/functions/.env and restart the backend.' }

  const mailFrom = getMailFromAddress()
  const appUrl = getConfiguredFrontendAppUrl()
  const safeMessage = message || 'You have been invited to Jirani Alert. Click the link below to verify your account and sign in.'
  const link = verificationLink || `${appUrl}/verify-email`
  const safeLink = escapeHtml(link)

  const info = await transporter.sendMail({
    from: mailFrom,
    replyTo: mailFrom,
    to,
    subject: subject || 'Confirm your Jirani Alert account',
    text: [
      safeMessage,
      '',
      `Verify your account: ${link}`,
      '',
      `If the button does not work, paste this link into your browser.`,
    ].join('\n'),
    html: `
      <div style="font-family:Arial,sans-serif;line-height:1.6;color:#0f172a">
        <h2 style="color:#2563eb">You are invited to Jirani Alert</h2>
        <p>${escapeHtml(safeMessage)}</p>
        <p>
          <a href="${safeLink}" style="display:inline-block;background:#2563eb;color:#fff;padding:12px 18px;border-radius:10px;text-decoration:none;font-weight:700">
            Verify your account
          </a>
        </p>
        <p style="margin-top:1rem;color:#64748b;font-size:13px">
          If the button does not work, paste this link into your browser:
        </p>
        <p style="word-break:break-word"><a href="${safeLink}" style="color:#2563eb">${safeLink}</a></p>
      </div>
    `,
  })

  console.log(`Sent backend test email to ${to}. messageId=${info.messageId || 'unknown'}`)
  return { sent: true, messageId: info.messageId }
}

exports.sendTestEmail = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    verifyTestEmailAccess(req)

    const body = req.body || {}
    const to = String(body.to || req.query?.to || 'mabwogahillary@gmail.com').trim()
    const subject = String(body.subject || req.query?.subject || 'You are invited to Jirani Alert').trim()
    const message = String(
      body.message || req.query?.message || 'You have been invited to Jirani Alert. Click the verification link below to verify your account and access your assigned account type.',
    ).trim()
    const verificationLink = String(body.verificationLink || req.query?.verificationLink || '').trim()

    if (!to) {
      const error = new Error('Recipient email is required')
      error.status = 400
      throw error
    }

    const result = await sendTestEmail({ to, subject, message, verificationLink })
    res.json({ ok: true, result })
  } catch (error) {
    sendError(res, error)
  }
})

exports.resendVerificationEmail = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const body = req.body || {}
    const requestedEmail = String(body.email || req.query?.email || '').trim().toLowerCase()
    const appUrl = getFrontendAppUrl(req)

    let user = null
    if (requestedEmail) {
      try {
        user = await admin.auth().getUserByEmail(requestedEmail)
      } catch (lookupError) {
        const error = new Error('No account found for that email')
        error.status = 404
        throw error
      }
    } else {
      user = await requireUser(req)
    }

    const profileSnap = await db.collection('profiles').doc(user.uid).get()
    const profile = profileSnap.exists ? profileSnap.data() : {}
    const firstName = profile.firstName || String(user.displayName || '').trim().split(/\s+/)[0] || ''
    const lastName = profile.lastName || ''
    const fullName = profile.fullName || [firstName, lastName].filter(Boolean).join(' ')
    const displayName = profile.displayName || firstName || user.displayName || ''
    const role = typeof profile.role === 'string' && profile.role ? profile.role : 'resident'
    const email = String(user.email || requestedEmail || '').trim()

    if (!email) {
      const error = new Error('User email is missing')
      error.status = 400
      throw error
    }

    const verificationLink = await generateEmailVerificationLink(email, appUrl, role)
    const result = await sendSignupConfirmationEmail({ to: email, displayName, firstName, fullName, role, verificationLink, appUrl })
    if (!result.sent) {
      const error = new Error(result.reason || 'Unable to send verification email')
      error.status = 500
      throw error
    }

    res.json({ ok: true, result })
  } catch (error) {
    sendError(res, error)
  }
})

function isAllowedOrigin(origin) {
  if (!origin) return false
  if (allowedOrigins.has(origin)) return true
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true
  if (/^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin)) return true
  return /^https:\/\/jirani-alert-frontend(?:-[a-z0-9-]+)?\.vercel\.app$/i.test(origin)
}

function setCors(req, res) {
  const origin = req.get('origin')
  if (isAllowedOrigin(origin)) {
    res.set('Access-Control-Allow-Origin', origin)
    res.set('Access-Control-Allow-Credentials', 'true')
  }
  res.set('Vary', 'Origin')
  res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept')
  res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.set('Access-Control-Max-Age', '600')
}

function handleOptions(req, res) {
  setCors(req, res)
  if (req.method === 'OPTIONS') {
    res.status(204).send('')
    return true
  }
  return false
}

async function requireUser(req) {
  const header = req.get('authorization') || ''
  const match = header.match(/^Bearer (.+)$/)
  if (!match) {
    const error = new Error('Missing Firebase ID token')
    error.status = 401
    throw error
  }

  let user
  try {
    user = await admin.auth().verifyIdToken(match[1])
  } catch {
    const error = new Error('Invalid or expired Firebase ID token')
    error.status = 401
    throw error
  }

  const profileSnapshot = await db.collection('profiles').doc(user.uid).get()
  const accountStatus = String(profileSnapshot.data()?.accountStatus || '').toLowerCase()
  if (['suspended', 'deactivated', 'rejected'].includes(accountStatus)) {
    const error = new Error('This account is closed or suspended')
    error.status = 403
    throw error
  }
  return user
}

async function optionalUser(req) {
  const header = req.get('authorization') || ''
  const match = header.match(/^Bearer (.+)$/)
  if (!match) return null
  try {
    return await admin.auth().verifyIdToken(match[1])
  } catch {
    return null
  }
}

async function requireResponderUser(req) {
  const user = await requireUser(req)
  const profileSnap = await db.collection('profiles').doc(user.uid).get().catch(() => null)
  const profile = profileSnap?.data?.() || {}
  const role = normalizeRole(profile.role) || normalizeRole(profile.accountType) || normalizeRole(user.role)
  if (!['responder', 'admin'].includes(role)) {
    const error = new Error('Responder access is required')
    error.status = 403
    throw error
  }
  if (role === 'responder') {
    const accountStatus = String(profile.accountStatus || '').trim().toLowerCase()
    const verificationStatus = String(profile.verificationStatus || '').trim().toLowerCase()
    if (['suspended', 'deactivated', 'rejected', 'pending', 'pending_admin_approval', 'pending_verification'].includes(accountStatus)
      || (verificationStatus && !['verified', 'approved'].includes(verificationStatus))) {
      const error = new Error('An active, verified responder account is required')
      error.status = 403
      throw error
    }
  }
  return { ...user, role }
}

async function resolveRequestUserRole(user) {
  const profileSnap = await db.collection('profiles').doc(user.uid).get().catch(() => null)
  const profile = profileSnap?.data?.() || {}
  return normalizeRole(profile.role) || normalizeRole(profile.accountType) || normalizeRole(user.role) || 'resident'
}

async function requireSuperAdminUser(req) {
  const user = await requireUser(req)
  const profileSnap = await db.collection('profiles').doc(user.uid).get()
  const profile = profileSnap.exists ? profileSnap.data() || {} : {}
  const role = normalizeRole(profile.role) || normalizeRole(profile.accountType) || normalizeRole(user.role)
  const singletonSnap = await db.collection('systemConfig').doc('superadmin').get()
  const singleton = singletonSnap.exists ? singletonSnap.data() || {} : {}
  const email = String(profile.email || user.email || '').trim().toLowerCase()
  if (role !== 'superadmin' || singleton.uid !== user.uid || singleton.email !== email) {
    const error = new Error('Superadmin access is required')
    error.status = 403
    throw error
  }

  if (['suspended', 'deactivated', 'rejected'].includes(String(profile.accountStatus || '').toLowerCase())) {
    const error = new Error('This superadmin account is closed')
    error.status = 403
    throw error
  }

  return { ...user, role, profile, isSuperAdmin: true }
}

async function requireLocalAdminUser(req) {
  const user = await requireUser(req)
  const profileSnap = await db.collection('profiles').doc(user.uid).get()
  const profile = profileSnap.exists ? profileSnap.data() || {} : {}
  const role = normalizeRole(profile.role) || normalizeRole(profile.accountType) || normalizeRole(user.role)

  if (role === 'superadmin') {
    const superAdmin = await requireSuperAdminUser(req)
    const requestedEstateId = String(req.query?.estateId || req.body?.estateId || '').trim().slice(0, 120)
    if (!requestedEstateId) {
      const error = new Error('Select an estate to open its administrator workspace')
      error.status = 400
      throw error
    }
    return { ...superAdmin, estateId: requestedEstateId }
  }

  if (role !== 'admin') {
    const error = new Error('Local admin access is required')
    error.status = 403
    throw error
  }

  if (['suspended', 'deactivated', 'rejected'].includes(String(profile.accountStatus || '').toLowerCase())) {
    const error = new Error('This administrator account is closed')
    error.status = 403
    throw error
  }

  const estateId = String(profile.estateId || profile.assignedEstateId || '').trim()
  if (!estateId) {
    const error = new Error('This admin account is not assigned to an estate')
    error.status = 403
    throw error
  }

  return { ...user, role, estateId, profile, isSuperAdmin: false }
}

async function writeLocalAdminAudit({ admin, action, targetId = null, metadata = {} }) {
  await db.collection('adminAuditLogs').add({
    adminId: admin.uid,
    adminEmail: admin.email || null,
    estateId: admin.estateId,
    action,
    targetId,
    metadata,
    createdAt: serverTimestampValue(),
  })
}

function profileForAdmin(doc) {
  return { id: doc.id, ...doc.data() }
}

async function getResponderProfiles() {
  const [roleSnapshot, accountTypeSnapshot] = await Promise.all([
    db.collection('profiles').where('role', 'in', ['responder', 'admin']).get(),
    db.collection('profiles').where('accountType', 'in', ['responder', 'admin']).get(),
  ])
  const profiles = new Map()
  roleSnapshot.docs.concat(accountTypeSnapshot.docs).forEach((profile) => profiles.set(profile.id, profile))
  return [...profiles.values()]
}

function getResponderSpecialties(profile) {
  const values = [
    profile.responderCategory,
    profile.specialization,
    ...(Array.isArray(profile.responderCategories) ? profile.responderCategories : []),
    ...(Array.isArray(profile.specialties) ? profile.specialties : []),
  ]
  return [...new Set(values.filter(Boolean).map((value) => String(value).trim().toLowerCase()))]
}

function emergencyCategoriesForType(type) {
  const normalized = String(type || '').trim().toLowerCase()
  if (normalized === 'medical') return ['medical', 'general']
  if (normalized === 'security' || normalized === 'crime' || normalized === 'police') return ['security', 'police', 'general']
  if (normalized === 'fire') return ['fire', 'rescue', 'general']
  if (normalized === 'accident') return ['medical', 'rescue', 'general']
  if (normalized === 'flood' || normalized === 'disaster') return ['rescue', 'fire', 'medical', 'general']
  if (normalized === 'emergency') return ['general']
  return ['general']
}

async function getEligibleResponderProfiles(type, estateId = '') {
  const profiles = await getResponderProfiles()
  const categories = emergencyCategoriesForType(type)
  return profiles.filter((profileSnapshot) => {
    const profile = profileSnapshot.data ? profileSnapshot.data() : profileSnapshot
    const role = normalizeRole(profile.role) || normalizeRole(profile.accountType)
    if (role !== 'responder') return false
    const status = String(profile.accountStatus || '').trim().toLowerCase()
    if (['deactivated', 'suspended', 'pending', 'pending_admin_approval', 'pending_verification', 'rejected'].includes(status)) return false
    const verificationStatus = String(profile.verificationStatus || '').trim().toLowerCase()
    if (verificationStatus && !['verified', 'approved'].includes(verificationStatus)) return false
    if (profile.emailVerified === false && status === 'pending_verification') return false
    if (estateId && profile.estateId && String(profile.estateId) !== String(estateId)) return false
    const specialties = getResponderSpecialties(profile)
    return specialties.length === 0 || specialties.some((specialty) => categories.includes(specialty))
  }).map((profileSnapshot) => ({
    id: profileSnapshot.id,
    ...(profileSnapshot.data ? profileSnapshot.data() : profileSnapshot),
  }))
}

async function sendResponderPushNotifications(profiles, report) {
  const tokens = [...new Set(profiles.flatMap((profile) => {
    const values = [
      ...(Array.isArray(profile.fcmTokens) ? profile.fcmTokens : []),
      ...(Array.isArray(profile.notificationTokens) ? profile.notificationTokens : []),
      profile.fcmToken,
    ]
    return values.filter((token) => typeof token === 'string' && token.trim()).map((token) => token.trim())
  }))]
  if (!tokens.length) return { attempted: false, sent: 0, failed: 0, reason: 'No registered responder devices' }

  try {
    const response = await admin.messaging().sendEachForMulticast({
      tokens,
      notification: {
        title: `New ${report.type || 'Emergency'} incident`,
        body: `${report.severity || 'Emergency'} severity at ${report.location || 'reported location'}`,
      },
      data: {
        reportId: String(report.id || ''),
        category: String(report.type || 'Emergency'),
        url: `/responder/incidents/${String(report.id || '')}`,
      },
      android: { priority: 'high' },
      webpush: { fcmOptions: { link: `/responder/incidents/${String(report.id || '')}` } },
    })

    const invalidTokens = new Set()
    response.responses.forEach((item, index) => {
      if (!item.success) {
        const code = item.error?.code || ''
        if (code.includes('registration-token-not-registered') || code.includes('invalid-registration-token')) {
          invalidTokens.add(tokens[index])
        }
      }
    })
    if (invalidTokens.size) {
      await Promise.all(profiles.map((profile) => {
        const profileTokens = [
          ...(Array.isArray(profile.fcmTokens) ? profile.fcmTokens : []),
          ...(Array.isArray(profile.notificationTokens) ? profile.notificationTokens : []),
        ]
        return db.collection('profiles').doc(profile.id).set({
          fcmTokens: profileTokens.filter((token) => !invalidTokens.has(token)),
        }, { merge: true })
      }))
    }
    return { attempted: true, sent: response.successCount, failed: response.failureCount }
  } catch (error) {
    console.error('FCM delivery failed:', error)
    return { attempted: true, sent: 0, failed: tokens.length, reason: error?.message || 'FCM delivery failed' }
  }
}

function sendError(res, error) {
  const status = error.status || 500
  if (status === 500) {
    console.error(error)
  }
  const payload = {
    error: status === 500 ? 'Internal server error' : error.message,
  }
  if (status === 500 && process.env.NODE_ENV !== 'production') {
    payload.error = error.message || 'Internal server error'
    payload.stack = error.stack ? error.stack.split('\n') : []
  }
  res.status(status).json(payload)
}

function requireMethod(req, method) {
  if (req.method !== method) {
    const error = new Error(`Use ${method} for this endpoint`)
    error.status = 405
    throw error
  }
}

function requiredString(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    const error = new Error(`${field} is required`)
    error.status = 400
    throw error
  }
  return value.trim()
}

function optionalString(value) {
  return typeof value === 'string' ? value.trim() : ''
}

exports.submitSupportRequest = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    if (optionalString(body.website)) {
      const error = new Error('Unable to submit support request')
      error.status = 400
      throw error
    }

    const fullName = requiredString(body.fullName, 'Full name')
    const email = requiredString(body.email, 'Email address').toLowerCase()
    const category = requiredString(body.category, 'Issue category')
    const priority = requiredString(body.priority, 'Priority').toLowerCase()
    const issue = requiredString(body.issue, 'Issue description')
    const categories = ['Account', 'Emergency Reporting', 'Notifications', 'Technical Problem', 'Security Concern', 'Other']

    if (fullName.length > 120 || issue.length > 5000 || category.length > 60 || email.length > 254) {
      const error = new Error('One or more support request fields exceed the allowed length')
      error.status = 400
      throw error
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      const error = new Error('Enter a valid email address')
      error.status = 400
      throw error
    }
    if (!categories.includes(category)) {
      const error = new Error('Choose a valid issue category')
      error.status = 400
      throw error
    }
    if (!['normal', 'important', 'urgent'].includes(priority)) {
      const error = new Error('Choose a valid priority')
      error.status = 400
      throw error
    }

    const requestRef = await createSupportRequestWithRateLimit({
      fullName,
      email,
      category,
      priority,
      issue,
    }, String(req.ip || req.socket?.remoteAddress || 'unknown'))

    let delivery = {
      requesterConfirmation: { status: 'failed' },
      adminNotification: { status: 'failed' },
    }
    try {
      delivery = await deliverSupportRequestEmails({
        ticketId: requestRef.id,
        fullName,
        email,
        category,
        priority,
        issue,
      })
    } catch (error) {
      console.error('Support request email delivery failed:', error?.message || error)
    }

    let deliveryStatusSaved = true
    try {
      await requestRef.update({
        emailDelivery: delivery,
        updatedAt: serverTimestampValue(),
      })
    } catch (error) {
      deliveryStatusSaved = false
      console.error('Unable to save support email delivery status:', error?.message || error)
    }

    res.status(201).json({
      ticketId: requestRef.id,
      emailDelivery: {
        confirmationSent: delivery.requesterConfirmation.status === 'sent',
        adminNotificationSent: delivery.adminNotification.status === 'sent',
        statuses: {
          requesterConfirmation: delivery.requesterConfirmation.status,
          adminNotification: delivery.adminNotification.status,
        },
      },
      deliveryStatusSaved,
    })
  } catch (error) {
    sendError(res, error)
  }
})

exports.getLocalAdminDashboard = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'GET')
    const adminUser = await requireLocalAdminUser(req)
    const [residentSnapshot, alertSnapshot, reportSnapshot, broadcastSnapshot, auditSnapshot, supportSnapshot] = await Promise.all([
      db.collection('profiles').where('estateId', '==', adminUser.estateId).get(),
      db.collection('alerts').where('estateId', '==', adminUser.estateId).get(),
      db.collection('reports').where('estateId', '==', adminUser.estateId).get(),
      db.collection('broadcasts').where('estateId', '==', adminUser.estateId).get(),
      db.collection('adminAuditLogs').where('estateId', '==', adminUser.estateId).get(),
      db.collection('supportRequests').orderBy('createdAt', 'desc').limit(200).get(),
    ])
    const profiles = residentSnapshot.docs.map(profileForAdmin)
    const verificationRequests = profiles.filter((profile) => normalizeRole(profile.role) === 'resident')
    const residents = profiles
      .filter((profile) => normalizeRole(profile.role) === 'resident' && profile.accountStatus !== 'pending_admin_approval')
      .filter((profile) => profile.accountStatus !== 'deactivated')
    const responders = profiles.filter((profile) => normalizeRole(profile.role) === 'responder')
    const pendingResponders = responders.filter((profile) => {
      const verificationStatus = String(profile.verificationStatus || '').toLowerCase()
      const status = verificationStatus || String(profile.accountStatus || '').toLowerCase()
      return ['pending', 'pending_admin_approval', 'pending_verification', 'additional_documents_requested'].includes(status)
    })
    const pendingResidents = profiles
      .filter((profile) => normalizeRole(profile.role) === 'resident')
      .filter((profile) => ['pending', 'pending_admin_approval', 'pending_verification'].includes(String(profile.accountStatus || '').toLowerCase()))
    const reportById = new Map(reportSnapshot.docs.map((report) => [report.id, report.data() || {}]))
    const profileById = new Map(profiles.map((profile) => [profile.id, profile]))
    const allAlerts = alertSnapshot.docs.map((alertDoc) => {
      const alert = profileForAdmin(alertDoc)
      const report = reportById.get(alert.reportId || alert.id) || {}
      const submitter = profileById.get(report.reporterId)
      return {
        ...alert,
        submitterName: report.anonymous ? 'Anonymous reporter' : (report.reporterName || submitter?.fullName || submitter?.displayName || null),
        submitterEmail: report.anonymous ? null : (report.reporterEmail || submitter?.email || null),
        submitterRole: submitter?.role || null,
        emergencyResponseStatus: report.status || alert.status || 'Pending',
        flags: Array.isArray(alert.flags) ? alert.flags : [],
      }
    })
    const alerts = allAlerts
      .filter((alert) => !['dismissed', 'resolved', 'completed'].includes(String(alert.status || '').toLowerCase()))
    const incidents = reportSnapshot.docs.map(profileForAdmin)
    const broadcasts = broadcastSnapshot.docs.map(profileForAdmin)
    const auditLogs = auditSnapshot.docs.map(profileForAdmin)
    const supportRequests = supportSnapshot.docs.map((doc) => {
      const request = profileForAdmin(doc)
      return {
        ...request,
        createdAt: request.createdAt?.toDate ? request.createdAt.toDate().toISOString() : null,
      }
    })

    if (adminUser.isSuperAdmin) {
      await writeLocalAdminAudit({
        admin: adminUser,
        action: 'superadmin_estate_workspace_viewed',
        metadata: {
          estateId: adminUser.estateId,
          userCount: profiles.length,
          incidentCount: incidents.length,
          alertCount: alerts.length,
        },
      })
    }

    res.json({
      estateId: adminUser.estateId,
      jurisdictionName: adminUser.profile.jurisdictionName || adminUser.profile.estateName || adminUser.estateId,
      stats: {
        pendingResidents: pendingResidents.length,
        activeAlerts: alerts.length,
        moderationPending: allAlerts.filter((alert) => !alert.moderationStatus || alert.moderationStatus === 'pending_review').length,
        moderationPublished: allAlerts.filter((alert) => alert.moderationStatus === 'published').length,
        moderationFlagged: allAlerts.filter((alert) => alert.moderationStatus === 'flagged').length,
        moderationRestricted: allAlerts.filter((alert) => ['restricted', 'changes_requested'].includes(alert.moderationStatus)).length,
        moderationArchived: allAlerts.filter((alert) => alert.moderationStatus === 'archived').length,
        verifiedResidents: residents.filter((profile) => String(profile.accountStatus || '').toLowerCase() === 'active').length,
        totalResidents: residents.length,
        totalResponders: responders.length,
        pendingResponders: pendingResponders.length,
        activeIncidents: incidents.filter((incident) => !['resolved', 'completed', 'cancelled', 'dismissed'].includes(String(incident.status || '').toLowerCase())).length,
        resolvedIncidents: incidents.filter((incident) => ['resolved', 'completed'].includes(String(incident.status || '').toLowerCase())).length,
      },
      pendingResidents,
      verificationRequests,
      residents,
      responders,
      users: profiles,
      pendingResponders,
      incidents,
      alerts,
      allAlerts,
      broadcasts,
      auditLogs,
      supportRequests,
    })
  } catch (error) {
    sendError(res, error)
  }
})

exports.getSuperAdminDashboard = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'GET')
    const superAdmin = await requireSuperAdminUser(req)
    const profileSnapshot = await db.collection('profiles').get()
    const users = profileSnapshot.docs.map((profileDoc) => {
      const profile = { ...(profileDoc.data() || {}) }
      for (const field of [
        'fcmToken',
        'fcmTokens',
        'notificationTokens',
        'pushToken',
        'pushTokens',
        'deviceToken',
        'deviceTokens',
        'password',
        'passwordHash',
        'idToken',
        'refreshToken',
        'accessToken',
        'apiKey',
        'privateKey',
      ]) {
        delete profile[field]
      }
      return { ...profile, id: profileDoc.id }
    })
    const estatesById = new Map()
    users.forEach((profile) => {
      const estateId = String(profile.estateId || profile.assignedEstateId || '').trim()
      if (!estateId) return
      const estate = estatesById.get(estateId) || {
        id: estateId,
        name: profile.jurisdictionName || profile.estateName || estateId,
        userCount: 0,
      }
      estate.userCount += 1
      estatesById.set(estateId, estate)
    })
    const localAdminRequests = users.filter((profile) =>
      profile.requestedRole === 'admin' && profile.localAdminRequestStatus === 'pending')

    await writeLocalAdminAudit({
      admin: { ...superAdmin, estateId: null },
      action: 'superadmin_user_directory_viewed',
      metadata: { userCount: users.length },
    })
    res.json({
      superadmin: { uid: superAdmin.uid, email: superAdmin.email },
      stats: {
        users: users.length,
        estates: estatesById.size,
        localAdmins: users.filter((profile) => normalizeRole(profile.role) === 'admin').length,
        pendingLocalAdminRequests: localAdminRequests.length,
      },
      users,
      estates: [...estatesById.values()].sort((left, right) => left.name.localeCompare(right.name)),
      localAdminRequests,
    })
  } catch (error) {
    sendError(res, error)
  }
})

exports.reviewSuperAdminApplication = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const superAdmin = await requireSuperAdminUser(req)
    const userId = requiredString(req.body?.userId, 'userId')
    const decision = requiredString(req.body?.decision, 'decision').toLowerCase()
    if (!['approve', 'reject'].includes(decision)) {
      const error = new Error('Decision must be approve or reject')
      error.status = 400
      throw error
    }

    const profileRef = db.collection('profiles').doc(userId)
    const profileSnap = await profileRef.get()
    const applicant = profileSnap.exists ? profileSnap.data() || {} : null
    if (!applicant || applicant.requestedRole !== 'admin' || applicant.localAdminRequestStatus !== 'pending') {
      const error = new Error('This Local Admin request is no longer pending')
      error.status = 409
      throw error
    }

    const now = serverTimestampValue()
    const updates = {
      localAdminRequestStatus: decision === 'approve' ? 'approved' : 'rejected',
      requestedRole: null,
      localAdminReviewedBy: superAdmin.uid,
      localAdminReviewedAt: now,
      updatedAt: now,
    }
    if (decision === 'approve') {
      if (applicant.emailVerified !== true || String(applicant.accountStatus || '').toLowerCase() !== 'active') {
        const error = new Error('The applicant must verify their email before Local Admin approval')
        error.status = 400
        throw error
      }
      const estateId = String(applicant.estateId || applicant.assignedEstateId || '').trim()
      if (!estateId) {
        const error = new Error('The applicant must have an assigned estate')
        error.status = 400
        throw error
      }
      await admin.auth().setCustomUserClaims(userId, { role: 'admin', estateId })
      updates.role = 'admin'
      updates.accountType = 'admin'
      updates.accountStatus = 'active'
      if (applicant.email) {
        const email = String(applicant.email).trim().toLowerCase()
        await db.collection('accountRoles').doc(email).set(
          { uid: userId, email, role: 'admin', updatedAt: now },
          { merge: true },
        )
      }
    }

    await profileRef.set(updates, { merge: true })
    await writeLocalAdminAudit({
      admin: { ...superAdmin, estateId: applicant.estateId || null },
      action: `local_admin_request_${decision}`,
      targetId: userId,
      metadata: { applicantEmail: applicant.email || null, estateId: applicant.estateId || null },
    })
    res.json({ ok: true, decision, userId })
  } catch (error) {
    sendError(res, error)
  }
})

const allowedAdminSettings = {
  notifications: ['localIncidents', 'incidentUpdates', 'assignments', 'verificationRequests', 'announcements', 'securityAlerts'],
  response: ['dashboardView', 'incidentSort', 'soundAlerts'],
  appearance: ['theme', 'highContrast', 'reducedMotion', 'textSize'],
}

function sanitizeAdminSettings(settings) {
  const source = settings && typeof settings === 'object' ? settings : {}
  const result = {}
  Object.entries(allowedAdminSettings).forEach(([group, keys]) => {
    if (!source[group] || typeof source[group] !== 'object') return
    result[group] = {}
    keys.forEach((key) => {
      const value = source[group][key]
      if (typeof value === 'boolean') result[group][key] = value
      if (typeof value === 'string' && value.length <= 40) result[group][key] = value
    })
  })
  return result
}

exports.getLocalAdminSettings = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return
  try {
    requireMethod(req, 'GET')
    const adminUser = await requireLocalAdminUser(req)
    const profile = adminUser.profile || {}
    res.json({
      profile: {
        uid: adminUser.uid,
        email: profile.email || adminUser.email || '',
        firstName: profile.firstName || '',
        lastName: profile.lastName || '',
        displayName: profile.displayName || '',
        fullName: profile.fullName || '',
        phoneNumber: profile.phoneNumber || '',
        emailVerified: Boolean(adminUser.email_verified || profile.emailVerified),
        estateId: adminUser.estateId,
        estateName: profile.estateName || '',
        jurisdictionName: profile.jurisdictionName || profile.estateName || adminUser.estateId,
        role: 'admin',
      },
      settings: sanitizeAdminSettings(profile.settings),
    })
  } catch (error) {
    sendError(res, error)
  }
})

exports.updateLocalAdminSettings = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return
  try {
    requireMethod(req, 'POST')
    const adminUser = await requireLocalAdminUser(req)
    const settings = sanitizeAdminSettings(req.body?.settings)
    await db.collection('profiles').doc(adminUser.uid).set({ settings, updatedAt: serverTimestampValue() }, { merge: true })
    res.json({ ok: true, settings })
  } catch (error) {
    sendError(res, error)
  }
})

exports.reviewLocalResident = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const adminUser = await requireLocalAdminUser(req)
    const residentId = requiredString(req.body?.residentId, 'residentId')
    const action = requiredString(req.body?.action, 'action').toLowerCase()
    const statusByAction = { approve: 'active', reject: 'rejected', suspend: 'suspended' }
    if (!statusByAction[action]) {
      const error = new Error('Action must be approve, reject, or suspend')
      error.status = 400
      throw error
    }

    const residentRef = db.collection('profiles').doc(residentId)
    const residentSnap = await residentRef.get()
    const resident = residentSnap.exists ? residentSnap.data() || {} : null
    if (!resident || resident.estateId !== adminUser.estateId || normalizeRole(resident.role) !== 'resident') {
      const error = new Error('Resident is not in your assigned estate')
      error.status = 404
      throw error
    }
    const currentStatus = String(resident.accountStatus || '').toLowerCase()
    if (!['pending', 'pending_admin_approval', 'pending_verification'].includes(currentStatus)) {
      const error = new Error(`This verification request is already ${resident.accountStatus || 'processed'}`)
      error.status = 409
      throw error
    }
    const now = serverTimestampValue()
    const rejectionReason = action === 'reject' ? requiredString(req.body?.reason, 'reason').slice(0, 500) : null
    await residentRef.set({
      accountStatus: statusByAction[action],
      verificationStatus: action === 'approve' ? 'approved' : 'rejected',
      reviewedBy: adminUser.uid,
      reviewedAt: now,
      ...(rejectionReason ? { rejectionReason } : {}),
      updatedAt: now,
    }, { merge: true })
    await writeLocalAdminAudit({
      admin: adminUser,
      action: `resident_${action}`,
      targetId: residentId,
      metadata: { rejectionReason },
    })
    res.json({ ok: true, status: statusByAction[action] })
  } catch (error) {
    sendError(res, error)
  }
})

exports.moderateLocalAlert = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const adminUser = await requireLocalAdminUser(req)
    const alertId = requiredString(req.body?.alertId, 'alertId')
    const action = requiredString(req.body?.action, 'action').toLowerCase()
    const reasonRequired = ['request_corrections', 'flag', 'restrict', 'archive', 'restore'].includes(action)
    const reason = reasonRequired ? requiredString(req.body?.reason, 'reason').slice(0, 1000) : optionalString(req.body?.reason).slice(0, 1000)
    const statusByAction = {
      publish: 'published',
      approve: 'published',
      request_corrections: 'changes_requested',
      flag: 'flagged',
      restrict: 'restricted',
      archive: 'archived',
      restore: 'published',
    }
    const updatesByAction = {
      pin: { pinned: true, pinnedBy: adminUser.uid, pinnedAt: serverTimestampValue() },
      dismiss: {
        moderationStatus: 'restricted',
        isPublic: false,
        dismissedBy: adminUser.uid,
        reviewedBy: adminUser.uid,
        reviewedAt: serverTimestampValue(),
        moderationReason: reason,
      },
    }
    if (!updatesByAction[action] && !statusByAction[action]) {
      const error = new Error('Action must be publish, request_corrections, flag, restrict, archive, restore, pin, or dismiss')
      error.status = 400
      throw error
    }
    const alertRef = db.collection('alerts').doc(alertId)
    const alertSnap = await alertRef.get()
    if (!alertSnap.exists || alertSnap.data()?.estateId !== adminUser.estateId) {
      const error = new Error('Alert is not in your assigned estate')
      error.status = 404
      throw error
    }
    const now = serverTimestampValue()
    const updates = updatesByAction[action] || {
      moderationStatus: statusByAction[action],
      moderationReason: reason,
      reviewedBy: adminUser.uid,
      reviewedAt: now,
      updatedAt: now,
      isPublic: ['published', 'flagged'].includes(statusByAction[action]),
    }
    await alertRef.set({ ...updates, updatedAt: now }, { merge: true })
    await writeLocalAdminAudit({ admin: adminUser, action: `alert_${action}`, targetId: alertId, metadata: { moderationReason: reason } })
    res.json({ ok: true, alert: { id: alertId, ...(await alertRef.get()).data() } })
  } catch (error) {
    sendError(res, error)
  }
})

exports.createLocalBroadcast = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const adminUser = await requireLocalAdminUser(req)
    const title = requiredString(req.body?.title, 'title').slice(0, 160)
    const message = requiredString(req.body?.message, 'message').slice(0, 4000)
    const severity = ['Info', 'Warning', 'Urgent'].includes(req.body?.severity) ? req.body.severity : 'Info'
    const now = serverTimestampValue()
    const broadcastRef = db.collection('broadcasts').doc()
    const residentSnapshot = await db.collection('profiles')
      .where('estateId', '==', adminUser.estateId)
      .where('role', '==', 'resident')
      .get()
    const batch = db.batch()
    batch.set(broadcastRef, {
      estateId: adminUser.estateId,
      isGlobal: true,
      status: 'published',
      title,
      message,
      severity,
      authorId: adminUser.uid,
      createdAt: now,
    })
    residentSnapshot.docs
      .filter((resident) => resident.data()?.accountStatus === 'active')
      .forEach((resident) => {
        batch.set(db.collection('notifications').doc(), {
          recipientId: resident.id,
          estateId: adminUser.estateId,
          title,
          message,
          severity,
          broadcastId: broadcastRef.id,
          read: false,
          createdAt: now,
        })
      })
    await batch.commit()
    await writeLocalAdminAudit({ admin: adminUser, action: 'broadcast_created', targetId: broadcastRef.id, metadata: { recipientCount: residentSnapshot.size } })
    res.status(201).json({ ok: true, broadcastId: broadcastRef.id, recipientCount: residentSnapshot.size })
  } catch (error) {
    sendError(res, error)
  }
})

exports.listSystemAnnouncements = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'GET')
    const snapshot = await db.collection('broadcasts').limit(100).get()
    const announcements = snapshot.docs
      .map(profileForAdmin)
      .filter((announcement) => announcement.isGlobal === true && announcement.status !== 'removed')
      .sort((left, right) => {
        const leftTime = left.createdAt?.toMillis ? left.createdAt.toMillis() : new Date(left.createdAt || 0).getTime()
        const rightTime = right.createdAt?.toMillis ? right.createdAt.toMillis() : new Date(right.createdAt || 0).getTime()
        return rightTime - leftTime
      })
      .slice(0, 20)
    res.json({ announcements })
  } catch (error) {
    sendError(res, error)
  }
})

exports.updateLocalBroadcast = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const adminUser = await requireLocalAdminUser(req)
    const broadcastId = requiredString(req.body?.broadcastId, 'broadcastId')
    const title = requiredString(req.body?.title, 'title').slice(0, 160)
    const message = requiredString(req.body?.message, 'message').slice(0, 4000)
    const severity = ['Info', 'Warning', 'Urgent'].includes(req.body?.severity) ? req.body.severity : 'Info'
    const ref = db.collection('broadcasts').doc(broadcastId)
    const snapshot = await ref.get()
    if (!snapshot.exists || snapshot.data()?.estateId !== adminUser.estateId || snapshot.data()?.isGlobal !== true) {
      const error = new Error('Announcement is not in your assigned estate')
      error.status = 404
      throw error
    }
    const now = serverTimestampValue()
    await ref.set({ title, message, severity, status: 'published', updatedAt: now }, { merge: true })
    await writeLocalAdminAudit({ admin: adminUser, action: 'broadcast_updated', targetId: broadcastId })
    res.json({ ok: true, announcement: { id: broadcastId, ...(await ref.get()).data() } })
  } catch (error) {
    sendError(res, error)
  }
})

exports.removeLocalBroadcast = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const adminUser = await requireLocalAdminUser(req)
    const broadcastId = requiredString(req.body?.broadcastId, 'broadcastId')
    const ref = db.collection('broadcasts').doc(broadcastId)
    const snapshot = await ref.get()
    if (!snapshot.exists || snapshot.data()?.estateId !== adminUser.estateId || snapshot.data()?.isGlobal !== true) {
      const error = new Error('Announcement is not in your assigned estate')
      error.status = 404
      throw error
    }
    await ref.set({ status: 'removed', removedAt: serverTimestampValue(), removedBy: adminUser.uid }, { merge: true })
    await writeLocalAdminAudit({ admin: adminUser, action: 'broadcast_removed', targetId: broadcastId })
    res.json({ ok: true })
  } catch (error) {
    sendError(res, error)
  }
})

exports.manageLocalUser = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const adminUser = await requireLocalAdminUser(req)
    const userId = requiredString(req.body?.userId, 'userId')
    const action = requiredString(req.body?.action, 'action').toLowerCase()
    const userRef = db.collection('profiles').doc(userId)
    const userSnap = await userRef.get()
    const target = userSnap.exists ? userSnap.data() || {} : null
    if (!target || target.estateId !== adminUser.estateId) {
      const error = new Error('User is not in your assigned estate')
      error.status = 404
      throw error
    }
    if (normalizeRole(target.role || target.accountType) === 'admin' && !adminUser.isSuperAdmin) {
      const error = new Error('Only the superadmin can manage administrator accounts')
      error.status = 403
      throw error
    }
    if (userId === adminUser.uid && ['suspend', 'deactivate', 'role'].includes(action)) {
      const error = new Error('You cannot disable or change your own administrator account')
      error.status = 400
      throw error
    }

    const now = serverTimestampValue()
    const updates = { updatedAt: now, reviewedBy: adminUser.uid, reviewedAt: now }
    if (action === 'suspend' || action === 'reactivate') {
      updates.accountStatus = action === 'suspend' ? 'suspended' : 'active'
      updates.suspensionReason = action === 'suspend'
        ? optionalString(req.body?.reason).slice(0, 500) || 'Suspended by administrator'
        : null
      await admin.auth().updateUser(userId, { disabled: action === 'suspend' })
    } else if (action === 'role') {
      const nextRole = normalizeRole(req.body?.role)
      if (!nextRole) {
        const error = new Error('A valid role is required')
        error.status = 400
        throw error
      }
      const hasPendingLocalAdminRequest = target.localAdminRequestStatus === 'pending' && target.requestedRole === 'admin'
      if (hasPendingLocalAdminRequest) {
        if (!adminUser.isSuperAdmin) {
          const error = new Error('Only the superadmin can approve Local Admin requests')
          error.status = 403
          throw error
        }
        if (nextRole !== 'admin') {
          const error = new Error('Pending Local Admin requests must be approved or rejected')
          error.status = 400
          throw error
        }
        if (target.emailVerified !== true || String(target.accountStatus || '').toLowerCase() !== 'active') {
          const error = new Error('The applicant must verify their email before Local Admin approval')
          error.status = 400
          throw error
        }
        updates.localAdminRequestStatus = 'approved'
        updates.requestedRole = null
        updates.localAdminReviewedBy = adminUser.uid
        updates.localAdminReviewedAt = now
        updates.accountStatus = 'active'
      }
      if (nextRole === 'superadmin' || (nextRole === 'admin' && !hasPendingLocalAdminRequest)) {
        const error = new Error('Administrator access can only be granted by approving a pending Local Admin request')
        error.status = 403
        throw error
      }
      if (normalizeRole(target.role) === 'admin' && nextRole !== 'admin') {
        const activeAdmins = await db.collection('profiles').where('estateId', '==', adminUser.estateId).get()
        if (activeAdmins.docs.filter((item) => item.id !== userId && normalizeRole(item.data()?.role || item.data()?.accountType) === 'admin' && !['suspended', 'deactivated'].includes(String(item.data()?.accountStatus || '').toLowerCase())).length === 0) {
          const error = new Error('The last active administrator cannot be removed')
          error.status = 400
          throw error
        }
      }
      updates.role = nextRole
      updates.accountType = nextRole
      if (nextRole === 'responder' && normalizeRole(target.role) !== 'responder') {
        updates.verificationStatus = 'pending'
        updates.accountStatus = 'pending_verification'
      }
      await admin.auth().setCustomUserClaims(userId, { role: nextRole, estateId: adminUser.estateId })
    } else if (action === 'review_local_admin') {
      if (!adminUser.isSuperAdmin) {
        const error = new Error('Only the superadmin can review Local Admin requests')
        error.status = 403
        throw error
      }
      const hasPendingLocalAdminRequest = target.localAdminRequestStatus === 'pending' && target.requestedRole === 'admin'
      if (!hasPendingLocalAdminRequest) {
        const error = new Error('This Local Admin request is no longer pending')
        error.status = 409
        throw error
      }
      if (String(req.body?.decision || '').toLowerCase() !== 'reject') {
        const error = new Error('Decision must be reject')
        error.status = 400
        throw error
      }
      updates.localAdminRequestStatus = 'rejected'
      updates.requestedRole = null
      updates.localAdminReviewedBy = adminUser.uid
      updates.localAdminReviewedAt = now
    } else {
      const error = new Error('Action must be suspend, reactivate, role, or review_local_admin')
      error.status = 400
      throw error
    }

    await userRef.set(updates, { merge: true })
    if (action === 'role' && target.email) {
      const email = String(target.email).trim().toLowerCase()
      if (email) {
        await db.collection('accountRoles').doc(email).set(
          { uid: userId, email, role: updates.role, updatedAt: now },
          { merge: true },
        )
      }
    }
    await writeLocalAdminAudit({
      admin: adminUser,
      action: `user_${action}`,
      targetId: userId,
      metadata: {
        before: { role: target.role || null, accountStatus: target.accountStatus || null },
        after: {
          role: updates.role || target.role || null,
          accountStatus: updates.accountStatus || target.accountStatus || null,
          localAdminRequestStatus: updates.localAdminRequestStatus || target.localAdminRequestStatus || null,
        },
      },
    })
    res.json({ ok: true, user: { id: userId, ...target, ...updates } })
  } catch (error) {
    sendError(res, error)
  }
})

exports.reviewLocalResponder = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const adminUser = await requireLocalAdminUser(req)
    const responderId = requiredString(req.body?.responderId, 'responderId')
    const action = requiredString(req.body?.action, 'action').toLowerCase()
    const responderRef = db.collection('profiles').doc(responderId)
    const responderSnap = await responderRef.get()
    const responder = responderSnap.exists ? responderSnap.data() || {} : null
    if (!responder || responder.estateId !== adminUser.estateId || normalizeRole(responder.role) !== 'responder') {
      const error = new Error('Responder is not in your assigned estate')
      error.status = 404
      throw error
    }
    const statusByAction = { activate: 'active', suspend: 'suspended', reactivate: 'active' }
    const verificationStatuses = ['verified', 'approved']
    const currentVerificationStatus = String(responder.verificationStatus || '').toLowerCase()
    const isVerified = verificationStatuses.includes(currentVerificationStatus)
      || (!currentVerificationStatus && String(responder.accountStatus || '').toLowerCase() === 'active')
    if (action === 'activate' && !isVerified) {
      const error = new Error('Approve responder verification before activating the account')
      error.status = 409
      throw error
    }
    if (action === 'reactivate' && currentVerificationStatus && !verificationStatuses.includes(currentVerificationStatus)) {
      const error = new Error('Only a verified responder can be reactivated')
      error.status = 409
      throw error
    }
    const reason = optionalString(req.body?.reason).slice(0, 500)
    if (!statusByAction[action]) {
      if (!['approve', 'reject', 'request_documents', 'update_profile'].includes(action)) {
        const error = new Error('Action must be approve, reject, request_documents, activate, suspend, reactivate, or update_profile')
        error.status = 400
        throw error
      }
    }
    if (['reject', 'request_documents'].includes(action) && reason.length < 5) {
      const error = new Error('A reason of at least 5 characters is required')
      error.status = 400
      throw error
    }
    const now = serverTimestampValue()
    let updates = { reviewedBy: adminUser.uid, reviewedAt: now, updatedAt: now }
    if (action === 'approve') {
      updates.verificationStatus = 'verified'
      updates.rejectionReason = null
      updates.additionalDocumentsRequest = null
    } else if (action === 'reject') {
      updates.verificationStatus = 'rejected'
      updates.rejectionReason = reason
      updates.additionalDocumentsRequest = null
    } else if (action === 'request_documents') {
      updates.verificationStatus = 'additional_documents_requested'
      updates.additionalDocumentsRequest = reason
    } else if (action === 'update_profile') {
      const allowedFields = {
        firstName: 100,
        lastName: 100,
        fullName: 200,
        displayName: 120,
        phoneNumber: 40,
        phone: 40,
        organization: 160,
        organizationName: 160,
        station: 160,
        county: 100,
        operationalLocation: 240,
        responderCategory: 100,
        specialization: 100,
        badgeNumber: 80,
        licenseNumber: 100,
        profileImageUrl: 2048,
      }
      const submitted = req.body?.profile
      if (!submitted || typeof submitted !== 'object' || Array.isArray(submitted)) {
        const error = new Error('Responder profile details are required')
        error.status = 400
        throw error
      }
      const submittedFields = Object.entries(submitted)
      if (submittedFields.some(([key, value]) => !Object.prototype.hasOwnProperty.call(allowedFields, key) || typeof value !== 'string')) {
        const error = new Error('Responder profile contains unsupported or invalid fields')
        error.status = 400
        throw error
      }
      updates = Object.fromEntries(submittedFields.map(([key, value]) => [key, value.trim().slice(0, allowedFields[key])]))
      if (Object.prototype.hasOwnProperty.call(updates, 'responderCategory')) {
        updates.responderCategories = updates.responderCategory ? [updates.responderCategory] : []
      }
      if (!Object.keys(updates).length) {
        const error = new Error('No supported responder profile fields were supplied')
        error.status = 400
        throw error
      }
      updates.reviewedBy = adminUser.uid
      updates.reviewedAt = now
      updates.updatedAt = now
    } else if (statusByAction[action]) {
      updates.accountStatus = statusByAction[action]
      if (action === 'suspend' && !currentVerificationStatus && String(responder.accountStatus || '').toLowerCase() === 'active') {
        updates.verificationStatus = 'verified'
      }
      if (action === 'suspend') updates.suspensionReason = reason || 'Suspended by administrator'
      if (action === 'activate' || action === 'reactivate') updates.suspensionReason = null
    }
    await responderRef.set(updates, { merge: true })
    await writeLocalAdminAudit({
      admin: adminUser,
      action: `responder_${action}`,
      targetId: responderId,
      metadata: action === 'update_profile'
        ? { fields: Object.keys(updates).filter((key) => !['reviewedBy', 'reviewedAt', 'updatedAt'].includes(key)) }
        : { reason: updates.rejectionReason || updates.additionalDocumentsRequest || updates.suspensionReason || reason || null },
    })
    res.json({ ok: true, status: updates.accountStatus || responder.accountStatus, verificationStatus: updates.verificationStatus || responder.verificationStatus })
  } catch (error) {
    sendError(res, error)
  }
})

exports.manageLocalIncident = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const adminUser = await requireLocalAdminUser(req)
    const incidentId = requiredString(req.body?.incidentId, 'incidentId')
    const action = requiredString(req.body?.action, 'action').toLowerCase()
    const incidentRef = db.collection('reports').doc(incidentId)
    const incidentSnap = await incidentRef.get()
    const incident = incidentSnap.exists ? incidentSnap.data() || {} : null
    if (!incident || incident.estateId !== adminUser.estateId) {
      const error = new Error('Incident is not in your assigned estate')
      error.status = 404
      throw error
    }
    const now = serverTimestampValue()
    const updates = { updatedAt: now }
    if (action === 'status') {
      const status = requiredString(req.body?.status, 'status')
      if (!['Pending', 'Under Review', 'Assigned', 'In Progress', 'Resolved', 'Cancelled'].includes(status)) {
        const error = new Error('Invalid incident status')
        error.status = 400
        throw error
      }
      updates.status = status
      updates.adminNote = optionalString(req.body?.note).slice(0, 1000) || null
    } else if (action === 'assign') {
      const responderId = requiredString(req.body?.responderId, 'responderId')
      const responderSnap = await db.collection('profiles').doc(responderId).get()
      const responder = responderSnap.exists ? responderSnap.data() || {} : null
      if (!responder || responder.estateId !== adminUser.estateId || normalizeRole(responder.role) !== 'responder' || responder.accountStatus === 'suspended') {
        const error = new Error('A verified responder in this estate is required')
        error.status = 400
        throw error
      }
      updates.assignedResponderId = responderId
      updates.assignedResponderEmail = responder.email || null
      updates.assignmentStatus = 'Assigned'
      updates.status = 'Assigned'
    } else {
      const error = new Error('Action must be status or assign')
      error.status = 400
      throw error
    }
    updates.timeline = admin.firestore.FieldValue.arrayUnion({
      type: `admin_${action}`,
      label: `Administrator ${action}d incident`,
      adminId: adminUser.uid,
      createdAt: new Date().toISOString(),
    })
    await incidentRef.set(updates, { merge: true })
    await writeLocalAdminAudit({ admin: adminUser, action: `incident_${action}`, targetId: incidentId, metadata: { status: updates.status || null, responderId: updates.assignedResponderId || null } })
    const saved = await incidentRef.get()
    res.json({ ok: true, incident: { id: saved.id, ...saved.data() } })
  } catch (error) {
    sendError(res, error)
  }
})

function normalizeRole(role) {
  const value = String(role || '').trim().toLowerCase()
  return allowedRoles.has(value) ? value : null
}

async function resolveProfileRole({ userId, email, profile }) {
  const profileRole = normalizeRole(profile?.role) || normalizeRole(profile?.accountType)
  if (profileRole) return profileRole

  const authUser = await admin.auth().getUser(userId).catch(() => null)
  const authRole =
    normalizeRole(authUser?.customClaims?.role) ||
    normalizeRole(authUser?.customClaims?.accountType) ||
    normalizeRole(authUser?.role) ||
    normalizeRole(authUser?.accountType)
  if (authRole) return authRole

  const normalizedEmail = String(email || authUser?.email || '').trim().toLowerCase()
  if (normalizedEmail) {
    const roleIndexSnap = await db.collection('accountRoles').doc(normalizedEmail).get().catch(() => null)
    const roleIndexData = roleIndexSnap?.data ? roleIndexSnap.data() : null
    const roleIndexRole = normalizeRole(roleIndexData?.role)
    if (roleIndexRole) return roleIndexRole
  }

  return null
}

exports.health = onRequest({ region: 'us-central1' }, (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  res.json({
    ok: true,
    service: 'jiranialert-firebase-backend',
    timestamp: new Date().toISOString(),
  })
})

exports.createUserProfile = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await requireUser(req)
    if (!user.email || user.firebase?.sign_in_provider === 'anonymous') {
      const error = new Error('An email-based account is required to register')
      error.status = 400
      throw error
    }
    const body = req.body || {}
    const appUrl = getFrontendAppUrl(req)

    const firstName = typeof body.firstName === 'string' ? body.firstName.trim() : ''
    const lastName = typeof body.lastName === 'string' ? body.lastName.trim() : ''
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : ''
    const displayName = (typeof body.displayName === 'string' ? body.displayName.trim() : '') || firstName
    const requestedRole = typeof body.role === 'string' ? body.role.trim().toLowerCase() : ''
    if (!['resident', 'responder'].includes(requestedRole)) {
      const error = new Error('A valid resident or responder account type is required')
      error.status = 400
      throw error
    }
    const localAdminRequest = body.localAdminRequest === true
    if (localAdminRequest && requestedRole !== 'resident') {
      const error = new Error('Local Admin applications must start with resident access')
      error.status = 400
      throw error
    }
    const role = requestedRole
    const estateId = typeof body.estateId === 'string' ? body.estateId.trim().slice(0, 120) : ''
    if (!estateId) {
      const error = new Error('An Estate ID is required to link this account to its community')
      error.status = 400
      throw error
    }
    const estateName = typeof body.estateName === 'string' ? body.estateName.trim().slice(0, 160) : ''
    const houseNumber = typeof body.houseNumber === 'string' ? body.houseNumber.trim().slice(0, 80) : ''
    const responderCategory = typeof body.responderCategory === 'string' ? body.responderCategory.trim().slice(0, 40) : ''
    const now = serverTimestampValue()
    const profileRef = db.collection('profiles').doc(user.uid)
    const notificationRef = db.collection('notifications').doc()
    const email = user.email || ''
    const emailVerified = Boolean(user.email_verified || user.emailVerified)

    try {
      await admin.auth().setCustomUserClaims(user.uid, { role, ...(estateId ? { estateId } : {}) })
    } catch (claimsError) {
      console.warn('Could not set custom user claims:', claimsError.message || claimsError)
    }

    try {
      if (firstName || displayName) {
        await admin.auth().updateUser(user.uid, { displayName: firstName || displayName })
      }
    } catch (displayNameError) {
      console.warn('Could not set auth displayName:', displayNameError.message || displayNameError)
    }

    await db.runTransaction(async (transaction) => {
      transaction.set(
        profileRef,
        {
          uid: user.uid,
          email,
          displayName,
          firstName,
          lastName,
          fullName: fullName || [firstName, lastName].filter(Boolean).join(' '),
          role,
          ...(estateId ? { estateId } : {}),
          ...(estateName ? { estateName, jurisdictionName: estateName } : {}),
          ...(houseNumber ? { houseNumber } : {}),
          ...(responderCategory ? { responderCategory, responderCategories: [responderCategory] } : {}),
          ...(localAdminRequest ? {
            requestedRole: 'admin',
            localAdminRequestStatus: 'pending',
            localAdminRequestedAt: now,
          } : {}),
          ...(role === 'responder' ? { verificationStatus: 'pending' } : {}),
          accountStatus: emailVerified ? 'active' : 'pending_verification',
          emailVerified,
          authProvider: 'password',
          profileImageUrl: '',
          theme: 'light',
          highContrast: false,
          textSize: 'Medium',
          alertTone: 'Gentle',
          createdAt: now,
          updatedAt: now,
        },
        { merge: true },
      )

      transaction.set(notificationRef, {
        recipientId: user.uid,
        title: 'Account created',
        message: localAdminRequest
          ? 'Your account has resident access while your Local Admin request is awaiting administrator approval.'
          : role === 'responder'
            ? 'Your responder profile is awaiting administrator verification.'
            : 'Your Jirani Alert account is active and ready to use.',
        read: false,
        createdAt: now,
      })
    })

    let verificationEmail = { sent: false, reason: 'Email is not configured' }
    try {
      const verificationLink = await generateEmailVerificationLink(email, appUrl, role)
      verificationEmail = await sendSignupConfirmationEmail({ to: email, displayName, firstName, fullName, role, verificationLink, appUrl })
    } catch (emailError) {
      verificationEmail = { sent: false, reason: emailError.message || 'Verification email could not be sent' }
    }

    const saved = await profileRef.get()
    const pushNotifications = await sendResponderPushNotifications(responderProfiles, {
      id: reportRef.id,
      type,
      location,
      severity,
    })

    res.status(201).json({
      ok: true,
      profile: saved.data(),
      notificationId: notificationRef.id,
      verificationEmail,
    })
  } catch (error) {
    sendError(res, error)
  }
})

exports.createEmergencyReport = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await optionalUser(req)
    const body = req.body || {}

    const type = requiredString(body.type, 'type')
    const title = requiredString(body.title, 'title')
    const location = requiredString(body.location, 'location')
    const description = requiredString(body.description, 'description')
    const severity = typeof body.severity === 'string' ? body.severity.trim() : 'Medium'
    const isAnonymousUser = Boolean(user?.firebase?.sign_in_provider === 'anonymous')
    const anonymous = isAnonymousUser || Boolean(body.anonymous)
    const evidenceUrl = typeof body.evidenceUrl === 'string' && body.evidenceUrl.trim() !== '' ? body.evidenceUrl.trim() : null
    const notify = Array.isArray(body.notify) ? body.notify : []
    const submittedReporterName = typeof body.reporterName === 'string' ? body.reporterName.trim().slice(0, 120) : ''
    const submittedReporterPhone = typeof body.reporterPhone === 'string' ? body.reporterPhone.trim().slice(0, 32) : ''
    const suppliedReporterEmail = typeof body.reporterEmail === 'string' ? body.reporterEmail.trim().toLowerCase().slice(0, 254) : ''
    if (suppliedReporterEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(suppliedReporterEmail)) {
      const error = new Error('A valid reporter email is required when one is provided')
      error.status = 400
      throw error
    }
    // Never persist, display, or email a reporter's identity when anonymous mode is selected.
    // The authenticated uid remains server-side only so the reporter can track their own report.
    const reporterName = anonymous ? '' : submittedReporterName
    const reporterPhone = anonymous ? '' : submittedReporterPhone
    const reporterEmail = anonymous ? null : (user?.email || suppliedReporterEmail || null)
    const publicLocation = anonymous ? 'Exact location shared privately with emergency responders' : location
    const locationCoordinates = body.locationCoordinates
      && Number.isFinite(body.locationCoordinates.latitude)
      && Number.isFinite(body.locationCoordinates.longitude)
      ? { latitude: body.locationCoordinates.latitude, longitude: body.locationCoordinates.longitude }
      : null
    const reporterProfile = user?.uid
      ? await db.collection('profiles').doc(user.uid).get().catch(() => null)
      : null
    const estateId = reporterProfile?.data?.()?.estateId || null

    const now = serverTimestampValue()
    const reportRef = db.collection('reports').doc()
    const alertRef = db.collection('alerts').doc(reportRef.id)
    const notificationRef = db.collection('notifications').doc()
    const responderProfiles = await getEligibleResponderProfiles(type, estateId)
    const responderNotificationRefs = responderProfiles
      .filter((profile) => profile.id !== user?.uid)
      .map((profile) => ({ recipientId: profile.id, ref: db.collection('notifications').doc() }))

    await db.runTransaction(async (transaction) => {
      transaction.set(reportRef, {
        type,
        title,
        location,
        description,
        severity,
        isPublic: true,
        anonymous,
        status: 'Pending',
        evidenceUrl: evidenceUrl || null,
        notify: notify || [],
        reporterId: user?.uid || null,
        guestIdentifier: user ? null : String(body.guestIdentifier || '').trim().slice(0, 120) || null,
        reporterEmail,
        reporterName,
        reporterPhone,
        locationCoordinates,
        ...(estateId ? { estateId } : {}),
        createdAt: now,
        updatedAt: now,
      })

      transaction.set(alertRef, {
        reportId: reportRef.id,
        type,
        title,
        location: publicLocation,
        description,
        severity,
        isPublic: true,
        anonymous,
        status: 'Active',
        evidenceUrl: evidenceUrl || null,
        ...(estateId ? { estateId } : {}),
        createdAt: now,
        updatedAt: now,
      })

      if (user?.uid) {
        transaction.set(notificationRef, {
          recipientId: user.uid,
          title: 'Report received',
          message: `Your ${type.toLowerCase()} report has been submitted.`,
          reportId: reportRef.id,
          read: false,
          createdAt: now,
        })
      }

      responderNotificationRefs.forEach(({ recipientId, ref }) => {
        transaction.set(ref, {
          recipientId,
          title: `New ${type} emergency`,
          message: `${severity} severity at ${location}. Open the incident queue to respond.`,
          reportId: reportRef.id,
          read: false,
          createdAt: now,
        })
      })
    })

    const savedReport = await reportRef.get()
    let emailNotifications = { sent: false, reason: 'Email notifications were not attempted' }
    try {
      emailNotifications = await sendEmergencyReportEmails({
        reportId: reportRef.id,
        type,
        title,
        description,
        location,
        severity,
        reporterName,
        reporterPhone,
        reporterEmail,
        appUrl: getFrontendAppUrl(req),
      })
    } catch (emailError) {
      console.error('Emergency report email notification setup failed:', emailError)
      emailNotifications = { sent: false, reason: 'Email notifications could not be delivered' }
    }

    res.status(201).json({
      reportId: reportRef.id,
      alertId: alertRef.id,
      notificationId: notificationRef.id,
      responderNotifications: responderNotificationRefs.length,
      pushNotifications,
      emailNotifications,
      report: savedReport.exists ? { id: reportRef.id, ...savedReport.data() } : { id: reportRef.id, type, title, location, description, severity, anonymous, evidenceUrl, notify },
    })
  } catch (error) {
    sendError(res, error)
  }
})

exports.activateEmergency = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const body = req.body || {}
    const idempotencyKey = requiredString(body.idempotencyKey, 'idempotencyKey').slice(0, 120)
    const guestIdentifier = requiredString(body.guestIdentifier, 'guestIdentifier').slice(0, 120)
    const user = await optionalUser(req)
    const activationRef = db.collection('emergencyActivations').doc(idempotencyKey)
    const existingActivation = await activationRef.get()
    if (existingActivation.exists) {
      const existing = existingActivation.data()
      return res.status(200).json({ emergencyId: existing.reportId, reportId: existing.reportId, alreadyActivated: true })
    }

    const now = serverTimestampValue()
    const reportRef = db.collection('reports').doc()
    const alertRef = db.collection('alerts').doc(reportRef.id)
    const responderProfiles = await getEligibleResponderProfiles('Emergency')
    const responderNotifications = responderProfiles
      .filter((profile) => profile.id !== user?.uid)
      .map((profile) => ({ recipientId: profile.id, ref: db.collection('notifications').doc() }))
    const locationCoordinates = body.locationCoordinates
      && Number.isFinite(Number(body.locationCoordinates.latitude))
      && Number.isFinite(Number(body.locationCoordinates.longitude))
      ? { latitude: Number(body.locationCoordinates.latitude), longitude: Number(body.locationCoordinates.longitude) }
      : null

    await db.runTransaction(async (transaction) => {
      transaction.create(activationRef, { reportId: reportRef.id, userId: user?.uid || null, guestIdentifier, createdAt: now })
      transaction.set(reportRef, {
        type: 'Emergency',
        title: 'Emergency alert',
        description: '',
        location: locationCoordinates ? `${locationCoordinates.latitude}, ${locationCoordinates.longitude}` : 'Location unavailable',
        locationCoordinates,
        severity: 'Critical',
        status: 'ACTIVE',
        activationMethod: 'HOLD_TO_ALERT',
        userId: user?.uid || null,
        reporterId: user?.uid || null,
        guestIdentifier: user ? null : guestIdentifier,
        isPublic: true,
        anonymous: !user,
        createdAt: now,
        updatedAt: now,
      })
      transaction.set(alertRef, {
        reportId: reportRef.id,
        type: 'Emergency',
        title: 'Emergency alert',
        location: locationCoordinates ? `${locationCoordinates.latitude}, ${locationCoordinates.longitude}` : 'Location unavailable',
        severity: 'Critical',
        status: 'ACTIVE',
        activationMethod: 'HOLD_TO_ALERT',
        isPublic: true,
        createdAt: now,
        updatedAt: now,
      })
      responderNotifications.forEach(({ recipientId, ref }) => transaction.set(ref, {
        recipientId,
        title: 'ACTIVE emergency alert',
        message: 'A hold-to-alert emergency was activated. Open the incident queue immediately.',
        reportId: reportRef.id,
        read: false,
        createdAt: now,
      }))
    })

    const pushNotifications = await sendResponderPushNotifications(responderProfiles, {
      id: reportRef.id,
      type: 'Emergency',
      location: locationCoordinates ? `${locationCoordinates.latitude}, ${locationCoordinates.longitude}` : 'Location unavailable',
      severity: 'Critical',
    })
    const confirmationToken = crypto.randomBytes(24).toString('base64url')
    res.status(201).json({
      emergencyId: reportRef.id,
      reportId: reportRef.id,
      incident_id: crypto.createHash('sha256').update(reportRef.id).digest('hex'),
      confirmationToken,
      status: 'ACTIVE',
      responderNotifications: responderNotifications.length,
      pushNotifications,
    })
  } catch (error) {
    sendError(res, error)
  }
})

exports.updateEmergencyReport = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return
  try {
    requireMethod(req, 'POST')
    const body = req.body || {}
    const reportId = requiredString(body.reportId, 'reportId')
    const guestIdentifier = String(body.guestIdentifier || '').trim()
    const user = await optionalUser(req)
    const reportRef = db.collection('reports').doc(reportId)
    const reportSnap = await reportRef.get()
    if (!reportSnap.exists) { const error = new Error('Emergency report not found'); error.status = 404; throw error }
    const report = reportSnap.data()
    if (report.userId && report.userId !== user?.uid) { const error = new Error('You cannot update this emergency'); error.status = 403; throw error }
    if (!report.userId && report.guestIdentifier !== guestIdentifier) { const error = new Error('Guest emergency session does not match'); error.status = 403; throw error }
    const updates = { updatedAt: serverTimestampValue() }
    for (const field of ['type', 'title', 'description', 'location', 'severity', 'reporterName', 'reporterPhone', 'reporterEmail', 'evidenceUrl']) {
      if (typeof body[field] === 'string') updates[field] = body[field].trim().slice(0, 4000)
    }
    if (body.locationCoordinates && Number.isFinite(Number(body.locationCoordinates.latitude)) && Number.isFinite(Number(body.locationCoordinates.longitude))) updates.locationCoordinates = { latitude: Number(body.locationCoordinates.latitude), longitude: Number(body.locationCoordinates.longitude) }
    if (body.peopleAffected !== undefined) updates.peopleAffected = String(body.peopleAffected).slice(0, 40)
    await reportRef.set(updates, { merge: true })
    await db.collection('alerts').doc(reportId).set({ ...updates, status: 'ACTIVE', updatedAt: updates.updatedAt }, { merge: true })
    const saved = await reportRef.get()
    res.json({ report: { id: reportId, ...saved.data() } })
  } catch (error) { sendError(res, error) }
})

exports.listPublicAlerts = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'GET')
    const limit = Math.min(Number(req.query.limit || 12), 50)
    const activeOnly = String(req.query.activeOnly || 'true').trim().toLowerCase() !== 'false'
    const hiddenStatuses = new Set(['resolved', 'completed', 'cancelled', 'rejected'])

    const snapshot = await db.collection('alerts').orderBy('updatedAt', 'desc').limit(Math.max(limit * 3, 20)).get()
    const alerts = snapshot.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .filter((item) => item.isPublic !== false)
      .filter((item) => !['restricted', 'archived', 'changes_requested'].includes(String(item.moderationStatus || '').toLowerCase()))
      .filter((item) => {
        if (!activeOnly) return true
        const status = String(item.status || '').trim().toLowerCase()
        return !hiddenStatuses.has(status)
      })
      .slice(0, limit)
      .map((item) => ({
        id: item.id,
        reportId: item.reportId || item.id,
        type: item.type || 'Emergency',
        title: item.title || `${item.type || 'Emergency'} alert`,
        location: item.location || 'Location pending',
        status: item.status || 'Pending',
        severity: item.severity || 'Medium',
        description: item.description || '',
        createdAt: item.createdAt || null,
        updatedAt: item.updatedAt || null,
      }))

    res.json({ alerts })
  } catch (error) {
    sendError(res, error)
  }
})

exports.getPublicEmergencyReport = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'GET')
    const reportId = req.path.replace(/^\//, '') || req.query.reportId
    if (!reportId) {
      const error = new Error('reportId is required in path')
      error.status = 400
      throw error
    }

    const [reportSnap, alertSnap] = await Promise.all([
      db.collection('reports').doc(reportId).get(),
      db.collection('alerts').doc(reportId).get().catch(() => null),
    ])

    if (!reportSnap.exists) {
      const error = new Error('Emergency report not found')
      error.status = 404
      throw error
    }

    const report = reportSnap.data() || {}
    const alert = alertSnap?.exists ? (alertSnap.data() || {}) : {}
    const isPublic = report.isPublic === true || alert.isPublic === true
    if (!isPublic) {
      const error = new Error('Emergency report not found')
      error.status = 404
      throw error
    }

    const publicReport = {
      id: reportId,
      type: report.type || alert.type || 'Emergency',
      title: report.title || alert.title || 'Emergency report',
      location: alert.location || report.location || 'Location pending',
      status: alert.status || report.status || 'Pending',
      responseStatus: report.assignmentStatus || alert.status || report.status || 'Pending',
      severity: report.severity || alert.severity || 'Medium',
      description: report.description || alert.description || '',
      peopleAffected: report.peopleAffected || report.victimCount || null,
      evidenceUrl: report.evidenceUrl || alert.evidenceUrl || null,
      createdAt: report.createdAt || alert.createdAt || null,
      updatedAt: report.updatedAt || alert.updatedAt || null,
    }

    res.json({ report: publicReport })
  } catch (error) {
    sendError(res, error)
  }
})

exports.updatePublicAlert = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const body = req.body || {}
    const reportId = requiredString(body.reportId, 'reportId')
    const reportRef = db.collection('reports').doc(reportId)
    const alertRef = db.collection('alerts').doc(reportId)
    const [reportSnap, alertSnap] = await Promise.all([reportRef.get(), alertRef.get()])
    if (!reportSnap.exists && !alertSnap.exists) {
      const error = new Error('Alert not found')
      error.status = 404
      throw error
    }

    const report = reportSnap.exists ? reportSnap.data() || {} : {}
    const alert = alertSnap.exists ? alertSnap.data() || {} : {}
    if (report.isPublic !== true && alert.isPublic !== true) {
      const error = new Error('This alert is not public')
      error.status = 404
      throw error
    }

    const updates = { updatedAt: serverTimestampValue() }
    if (body.action === 'resolve') {
      updates.status = 'resolved'
    } else if (body.action === 'comment') {
      const text = String(body.text || '').trim().slice(0, 1000)
      if (!text) {
        const error = new Error('Comment is required')
        error.status = 400
        throw error
      }
      const comments = Array.isArray(alert.comments) ? alert.comments.slice(-49) : []
      comments.push({ id: crypto.randomUUID(), text, at: new Date().toISOString() })
      updates.comments = comments
    } else {
      const error = new Error('Unsupported alert action')
      error.status = 400
      throw error
    }

    await Promise.all([
      reportSnap.exists ? reportRef.set(updates, { merge: true }) : Promise.resolve(),
      alertRef.set(updates, { merge: true }),
    ])
    const saved = await alertRef.get()
    res.json({ report: { id: reportId, ...saved.data() } })
  } catch (error) {
    sendError(res, error)
  }
})

exports.listEmergencyReports = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'GET')
    const user = await requireUser(req)
    const role = await resolveRequestUserRole(user)
    const limit = Math.min(Number(req.query.limit || 25), 100)

    let query = db.collection('reports').orderBy('createdAt', 'desc').limit(limit)
    if (!['admin', 'responder'].includes(role)) {
      query = db
        .collection('reports')
        .where('reporterId', '==', user.uid)
        .limit(limit)
    }

    const snapshot = await query.get()
    const reports = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      }))
    reports.sort((left, right) => {
      const leftTime = left.createdAt?.toMillis ? left.createdAt.toMillis() : new Date(left.createdAt || 0).getTime()
      const rightTime = right.createdAt?.toMillis ? right.createdAt.toMillis() : new Date(right.createdAt || 0).getTime()
      return rightTime - leftTime
    })
    res.json({ reports })
  } catch (error) {
    sendError(res, error)
  }
})

exports.getEmergencyReport = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'GET')
    const user = await requireUser(req)
    const reportId = req.path.replace(/^\//, '') || req.query.reportId
    if (!reportId) {
      const error = new Error('reportId is required in path')
      error.status = 400
      throw error
    }

    const report = await db.collection('reports').doc(reportId).get()
    if (!report.exists) {
      const error = new Error('Report not found')
      error.status = 404
      throw error
    }

    const data = report.data()
    const role = await resolveRequestUserRole(user)
    if (data.reporterId !== user.uid && !['admin', 'responder'].includes(role)) {
      const error = new Error('You cannot view this report')
      error.status = 403
      throw error
    }

    res.json({ report: { id: report.id, ...data } })
  } catch (error) {
    sendError(res, error)
  }
})

exports.listAssignedIncidents = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'GET')
    const user = await requireResponderUser(req)
    const limit = Math.min(Number(req.query.limit || 50), 100)
    const search = String(req.query.search || '').trim().toLowerCase()
    const snapshot = await db
      .collection('reports')
      .where('assignedResponderId', '==', user.uid)
      .orderBy('updatedAt', 'desc')
      .limit(limit)
      .get()

    const incidents = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      }))
      .filter((incident) => !search || [incident.id, incident.title, incident.type, incident.location, incident.severity, incident.status]
        .some((value) => String(value || '').toLowerCase().includes(search)))

    res.json({ incidents })
  } catch (error) {
    sendError(res, error)
  }
})

exports.acceptIncident = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await requireResponderUser(req)
    const reportId = requiredString(req.body?.reportId, 'reportId')
    const reportRef = db.collection('reports').doc(reportId)
    const alertRef = db.collection('alerts').doc(reportId)
    const now = serverTimestampValue()

    await db.runTransaction(async (transaction) => {
      const reportSnap = await transaction.get(reportRef)
      if (!reportSnap.exists) {
        const error = new Error('Incident not found')
        error.status = 404
        throw error
      }
      const report = reportSnap.data() || {}
      if (report.assignedResponderId) {
        if (report.assignedResponderId === user.uid) {
          return
        }
        const error = new Error('This incident is already assigned to another responder')
        error.status = 409
        throw error
      }

      transaction.set(
        reportRef,
        {
          assignedResponderId: user.uid,
          assignedResponderEmail: user.email || null,
          assignmentStatus: 'Accepted',
          status: 'Accepted',
          acceptedAt: now,
          updatedAt: now,
          timeline: admin.firestore.FieldValue.arrayUnion({
            type: 'accepted',
            label: 'Responder accepted incident',
            responderId: user.uid,
            createdAt: new Date().toISOString(),
          }),
        },
        { merge: true },
      )
      transaction.set(alertRef, { status: 'Accepted', updatedAt: now }, { merge: true })
      transaction.set(db.collection('profiles').doc(user.uid), {
        activeAssignmentId: reportId,
        activeAssignmentTitle: report.title || `${report.type || 'Emergency'} incident`,
        updatedAt: now,
      }, { merge: true })
    })

    const saved = await reportRef.get()
    res.json({ ok: true, incident: { id: saved.id, ...saved.data() } })
  } catch (error) {
    sendError(res, error)
  }
})

exports.rejectIncident = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await requireResponderUser(req)
    const reportId = requiredString(req.body?.reportId, 'reportId')
    const reason = optionalString(req.body?.reason)
    const reportRef = db.collection('reports').doc(reportId)
    const now = serverTimestampValue()

    await reportRef.set(
      {
        rejectedBy: admin.firestore.FieldValue.arrayUnion(user.uid),
        lastRejectionReason: reason || null,
        assignmentStatus: 'Rejected',
        updatedAt: now,
        timeline: admin.firestore.FieldValue.arrayUnion({
          type: 'rejected',
          label: reason ? `Responder rejected incident: ${reason}` : 'Responder rejected incident',
          responderId: user.uid,
          createdAt: new Date().toISOString(),
        }),
      },
      { merge: true },
    )

    const saved = await reportRef.get()
    res.json({ ok: true, incident: { id: saved.id, ...saved.data() } })
  } catch (error) {
    sendError(res, error)
  }
})

exports.updateIncidentStatus = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await requireResponderUser(req)
    const reportId = requiredString(req.body?.reportId, 'reportId')
    const status = requiredString(req.body?.status, 'status')
    const note = optionalString(req.body?.note)
    const allowedStatuses = new Set(['New', 'Pending Assignment', 'Assigned', 'Acknowledged', 'En Route', 'On Scene', 'Resolved', 'Closed', 'Accepted', 'Completed', 'Rejected'])
    if (!allowedStatuses.has(status)) {
      const error = new Error('Unsupported incident status')
      error.status = 400
      throw error
    }
    const reportRef = db.collection('reports').doc(reportId)
    const alertRef = db.collection('alerts').doc(reportId)
    const now = serverTimestampValue()
    const updates = {
      status,
      updatedAt: now,
      timeline: admin.firestore.FieldValue.arrayUnion({
        type: 'status',
        label: note ? `${status}: ${note}` : `Status updated to ${status}`,
        responderId: user.uid,
        createdAt: new Date().toISOString(),
      }),
    }
    if (status.toLowerCase() === 'completed') {
      updates.completedAt = now
      updates.assignmentStatus = 'Completed'
    }

    await db.runTransaction(async (transaction) => {
      const report = await transaction.get(reportRef)
      if (!report.exists) {
        const error = new Error('Incident not found')
        error.status = 404
        throw error
      }
      const current = report.data() || {}
      if (user.role === 'responder' && current.assignedResponderId && current.assignedResponderId !== user.uid) {
        const error = new Error('Only the assigned responder can update this incident')
        error.status = 403
        throw error
      }
      transaction.set(reportRef, updates, { merge: true })
      transaction.set(alertRef, { status, updatedAt: now }, { merge: true })
      if (['Resolved', 'Closed', 'Completed'].includes(status) && current.assignedResponderId) {
        transaction.set(db.collection('profiles').doc(current.assignedResponderId), {
          activeAssignmentId: admin.firestore.FieldValue.delete(),
          activeAssignmentTitle: admin.firestore.FieldValue.delete(),
          updatedAt: now,
        }, { merge: true })
      }
    })

    const saved = await reportRef.get()
    res.json({ ok: true, incident: { id: saved.id, ...saved.data() } })
  } catch (error) {
    sendError(res, error)
  }
})

exports.assignIncident = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await requireResponderUser(req)
    const reportId = requiredString(req.body?.reportId, 'reportId')
    const responderId = requiredString(req.body?.responderId, 'responderId')
    const reportRef = db.collection('reports').doc(reportId)
    const responderRef = db.collection('profiles').doc(responderId)
    const now = serverTimestampValue()

    await db.runTransaction(async (transaction) => {
      const [reportSnap, responderSnap] = await Promise.all([
        transaction.get(reportRef),
        transaction.get(responderRef),
      ])
      if (!reportSnap.exists) {
        const error = new Error('Incident not found')
        error.status = 404
        throw error
      }
      const report = reportSnap.data() || {}
      const responder = responderSnap.exists ? responderSnap.data() || {} : null
      if (!responder || normalizeRole(responder.role) !== 'responder') {
        const error = new Error('A valid responder is required')
        error.status = 400
        throw error
      }
      if (['Resolved', 'Closed', 'Completed'].includes(String(report.status || ''))) {
        const error = new Error('Resolved incidents cannot be assigned')
        error.status = 409
        throw error
      }
      if (report.assignedResponderId) {
        const error = new Error('This incident is already assigned')
        error.status = 409
        throw error
      }
      if (responder.availability !== 'Online') {
        const error = new Error('Only online responders can be assigned')
        error.status = 409
        throw error
      }
      if (responder.activeAssignmentId) {
        const error = new Error('This responder already has an active assignment')
        error.status = 409
        throw error
      }
      transaction.set(reportRef, {
        assignedResponderId: responderId,
        assignedResponderEmail: responder.email || null,
        dispatchedBy: user.uid,
        assignmentStatus: 'Assigned',
        status: 'Assigned',
        updatedAt: now,
        timeline: admin.firestore.FieldValue.arrayUnion({
          type: 'assigned',
          label: 'Incident assigned from dispatch center',
          responderId: user.uid,
          assignedResponderId: responderId,
          createdAt: new Date().toISOString(),
        }),
      }, { merge: true })
      transaction.set(responderRef, {
        activeAssignmentId: reportId,
        activeAssignmentTitle: report.title || `${report.type || 'Emergency'} incident`,
        updatedAt: now,
      }, { merge: true })
    })

    const saved = await reportRef.get()
    res.json({ ok: true, incident: { id: saved.id, ...saved.data() } })
  } catch (error) {
    sendError(res, error)
  }
})

exports.addIncidentNote = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await requireResponderUser(req)
    const reportId = requiredString(req.body?.reportId, 'reportId')
    const note = requiredString(req.body?.note, 'note')
    const reportRef = db.collection('reports').doc(reportId)
    const now = serverTimestampValue()

    await reportRef.set(
      {
        responderNotes: admin.firestore.FieldValue.arrayUnion({
          note,
          responderId: user.uid,
          responderEmail: user.email || null,
          createdAt: new Date().toISOString(),
        }),
        updatedAt: now,
      },
      { merge: true },
    )

    const saved = await reportRef.get()
    res.json({ ok: true, incident: { id: saved.id, ...saved.data() } })
  } catch (error) {
    sendError(res, error)
  }
})

exports.listResponderTeam = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return
  try {
    requireMethod(req, 'GET')
    await requireResponderUser(req)
    const snapshot = await db.collection('profiles').where('role', 'in', ['responder', 'admin']).limit(100).get()
    res.json({ members: snapshot.docs.map((doc) => {
      const member = doc.data() || {}
      return {
        id: doc.id,
        ...member,
        currentAssignment: member.activeAssignmentId
          ? { id: member.activeAssignmentId, title: member.activeAssignmentTitle || 'Active incident' }
          : null,
      }
    }) })
  } catch (error) { sendError(res, error) }
})

exports.updateResponderAvailability = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return
  try {
    requireMethod(req, 'POST')
    const user = await requireResponderUser(req)
    const availability = requiredString(req.body?.availability, 'availability')
    if (!['Online', 'Busy', 'Offline'].includes(availability)) {
      const error = new Error('Unsupported availability')
      error.status = 400
      throw error
    }
    const profileRef = db.collection('profiles').doc(user.uid)
    await profileRef.set({ availability, updatedAt: serverTimestampValue() }, { merge: true })
    const saved = await profileRef.get()
    res.json({ member: { id: saved.id, ...saved.data() } })
  } catch (error) { sendError(res, error) }
})

exports.listResponderResources = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return
  try {
    requireMethod(req, 'GET')
    await requireResponderUser(req)
    const snapshot = await db.collection('responderResources').orderBy('name', 'asc').limit(100).get()
    res.json({ resources: snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) })
  } catch (error) { sendError(res, error) }
})

exports.updateResponderResource = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return
  try {
    requireMethod(req, 'POST')
    const user = await requireResponderUser(req)
    const resourceId = requiredString(req.body?.resourceId, 'resourceId')
    const status = requiredString(req.body?.status, 'status')
    if (!['Available', 'In Use', 'Maintenance', 'Unavailable'].includes(status)) {
      const error = new Error('Unsupported resource status')
      error.status = 400
      throw error
    }
    const resourceRef = db.collection('responderResources').doc(resourceId)
    await resourceRef.set({ status, updatedAt: serverTimestampValue(), updatedBy: user.uid }, { merge: true })
    const saved = await resourceRef.get()
    res.json({ resource: { id: saved.id, ...saved.data() } })
  } catch (error) { sendError(res, error) }
})

exports.recordDispatchAction = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return
  try {
    requireMethod(req, 'POST')
    const user = await requireResponderUser(req)
    const reportId = requiredString(req.body?.reportId, 'reportId')
    const action = requiredString(req.body?.action, 'action')
    if (!['transfer', 'backup'].includes(action)) {
      const error = new Error('Unsupported dispatch action')
      error.status = 400
      throw error
    }
    const actionRef = db.collection('dispatchActions').doc()
    await actionRef.set({ reportId, action, requestedBy: user.uid, createdAt: serverTimestampValue() })
    res.status(201).json({ ok: true, actionId: actionRef.id, action })
  } catch (error) { sendError(res, error) }
})

exports.listNotifications = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'GET')
    const user = await requireUser(req)
    const limit = Math.min(Number(req.query.limit || 25), 100)

    const snapshot = await db
      .collection('notifications')
      .where('recipientId', '==', user.uid)
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .get()

    res.json({
      notifications: snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      })),
    })
  } catch (error) {
    sendError(res, error)
  }
})

exports.markNotificationRead = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await requireUser(req)
    const notificationId = requiredString(req.body && req.body.notificationId, 'notificationId')
    const notificationRef = db.collection('notifications').doc(notificationId)
    const notification = await notificationRef.get()

    if (!notification.exists) {
      const error = new Error('Notification not found')
      error.status = 404
      throw error
    }

    if (notification.data().recipientId !== user.uid) {
      const error = new Error('You cannot update this notification')
      error.status = 403
      throw error
    }

    await notificationRef.update({
      read: true,
      readAt: serverTimestampValue(),
    })

    res.json({ ok: true })
  } catch (error) {
    sendError(res, error)
  }
})

exports.markAllNotificationsRead = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await requireUser(req)

    const snapshot = await db
      .collection('notifications')
      .where('recipientId', '==', user.uid)
      .where('read', '==', false)
      .limit(200)
      .get()

    const batch = db.batch()
    snapshot.docs.forEach((doc) => {
      batch.update(doc.ref, {
        read: true,
        readAt: serverTimestampValue(),
      })
    })
    await batch.commit()

    res.json({ ok: true, updatedCount: snapshot.size })
  } catch (error) {
    sendError(res, error)
  }
})

exports.deleteNotification = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await requireUser(req)
    const notificationId = requiredString(req.body && req.body.notificationId, 'notificationId')
    const notificationRef = db.collection('notifications').doc(notificationId)
    const notification = await notificationRef.get()

    if (!notification.exists) {
      const error = new Error('Notification not found')
      error.status = 404
      throw error
    }

    if (notification.data().recipientId !== user.uid) {
      const error = new Error('You cannot delete this notification')
      error.status = 403
      throw error
    }

    await notificationRef.delete()
    res.json({ ok: true })
  } catch (error) {
    sendError(res, error)
  }
})

exports.clearNotifications = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await requireUser(req)

    const snapshot = await db
      .collection('notifications')
      .where('recipientId', '==', user.uid)
      .limit(200)
      .get()

    const batch = db.batch()
    snapshot.docs.forEach((doc) => {
      batch.delete(doc.ref)
    })
    await batch.commit()

    res.json({ ok: true, deletedCount: snapshot.size })
  } catch (error) {
    sendError(res, error)
  }
})

// Profiles are available only to their authenticated owner; estate-wide admin
// views use the dedicated admin dashboard endpoint.
exports.getUserProfile = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'GET')
    const user = await requireUser(req)
    const requestPath = String(req.path || req.url || '').split('?')[0].replace(/^\/+/, '')
    const pathParts = requestPath.split('/').filter(Boolean)
    const userId = String(req.query.userId || pathParts[1] || pathParts[0] || '').trim()
    if (!userId) {
      const error = new Error('userId is required in path')
      error.status = 400
      throw error
    }
    if (userId !== user.uid) {
      const error = new Error('You can only access your own profile')
      error.status = 403
      throw error
    }

    const doc = await db.collection('profiles').doc(userId).get()
    const currentProfile = doc.exists ? doc.data() || {} : {}
    const authUser = await admin.auth().getUser(userId).catch(() => null)
    const fallbackEmail = String(currentProfile.email || authUser?.email || '').trim()
    const fallbackDisplayName = currentProfile.firstName || currentProfile.displayName || authUser?.displayName || ''
    const resolvedRole = await resolveProfileRole({
      userId,
      email: fallbackEmail,
      profile: currentProfile,
    })

    if (!doc.exists && !authUser) {
      return res.json({ profile: null })
    }

    const resolvedProfile = {
      uid: userId,
      email: fallbackEmail,
      ...currentProfile,
      displayName: currentProfile.firstName || currentProfile.displayName || authUser?.displayName || fallbackDisplayName,
      firstName: currentProfile.firstName || authUser?.displayName?.split(/\s+/)[0] || '',
      lastName: currentProfile.lastName || '',
      fullName: currentProfile.fullName || [currentProfile.firstName || authUser?.displayName || '', currentProfile.lastName || ''].filter(Boolean).join(' '),
    }

    if (resolvedRole) {
      resolvedProfile.role = resolvedRole
      resolvedProfile.accountType = resolvedProfile.accountType || resolvedRole
      if (!resolvedProfile.accountStatus) {
        resolvedProfile.accountStatus = authUser?.emailVerified || currentProfile.emailVerified ? 'active' : 'pending_verification'
      }

      if (!doc.exists || !normalizeRole(currentProfile.role)) {
        await db.collection('profiles').doc(userId).set(
          {
            ...resolvedProfile,
            updatedAt: serverTimestampValue(),
          },
          { merge: true },
        )
      }
    }

    if (authUser) {
      // Firebase Auth owns email verification. A profile document can be
      // temporarily stale immediately after a user follows the one-time
      // verification link, so never let that old false value override the
      // durable Auth record.
      const emailVerified = Boolean(authUser.emailVerified || currentProfile.emailVerified)
      resolvedProfile.emailVerified = emailVerified
      const currentStatus = String(currentProfile.accountStatus || '').toLowerCase()
      const accountStatus = ['suspended', 'deactivated', 'rejected'].includes(currentStatus)
        ? currentStatus
        : emailVerified
        ? 'active'
        : 'pending_verification'
      resolvedProfile.accountStatus = accountStatus

      if (currentProfile.emailVerified !== emailVerified || currentProfile.accountStatus !== accountStatus) {
        await db.collection('profiles').doc(userId).set(
          {
            emailVerified,
            accountStatus,
            updatedAt: serverTimestampValue(),
          },
          { merge: true },
        )
      }
    }

    res.json({ profile: resolvedProfile })
  } catch (error) {
    sendError(res, error)
  }
})

// Update user profile (public for prototype)
exports.updateUserProfile = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    // require authenticated user; use their uid for profile id
    const user = await requireUser(req)
    const userId = user.uid

    const body = req.body || {}
    const updates = {}
    if (typeof body.displayName === 'string') updates.displayName = body.displayName.trim()
    if (typeof body.firstName === 'string') updates.firstName = body.firstName.trim()
    if (typeof body.lastName === 'string') updates.lastName = body.lastName.trim()
    if (typeof body.fullName === 'string') updates.fullName = body.fullName.trim()
    if (typeof body.phoneNumber === 'string') updates.phoneNumber = body.phoneNumber.trim()
    if (typeof body.residentialArea === 'string') updates.residentialArea = body.residentialArea.trim()
    if (typeof body.responderCategory === 'string') updates.responderCategory = body.responderCategory.trim().slice(0, 40)
    if (Array.isArray(body.responderCategories)) updates.responderCategories = body.responderCategories.filter((value) => typeof value === 'string').map((value) => value.trim()).filter(Boolean).slice(0, 20)
    if (Array.isArray(body.specialties)) updates.specialties = body.specialties.filter((value) => typeof value === 'string').map((value) => value.trim()).filter(Boolean).slice(0, 20)
    if (typeof body.fcmToken === 'string') updates.fcmToken = body.fcmToken.trim().slice(0, 500)
    if (Array.isArray(body.fcmTokens)) updates.fcmTokens = body.fcmTokens.filter((value) => typeof value === 'string').map((value) => value.trim()).filter(Boolean).slice(0, 20)
    if (typeof body.profileImageUrl === 'string') updates.profileImageUrl = body.profileImageUrl
    if (typeof body.theme === 'string') {
      const theme = body.theme.trim().toLowerCase()
      if (theme === 'light' || theme === 'dark') updates.theme = theme
    }
    if (typeof body.highContrast === 'boolean') updates.highContrast = body.highContrast
    if (typeof body.textSize === 'string') {
      const textSize = body.textSize.trim()
      if (['Small', 'Medium', 'Large'].includes(textSize)) updates.textSize = textSize
    }
    if (typeof body.alertTone === 'string') {
      const alertTone = body.alertTone.trim()
      if (['Gentle', 'Loud', 'Siren'].includes(alertTone)) updates.alertTone = alertTone
    }
    if (typeof body.showProfile === 'boolean') updates.showProfile = body.showProfile
    if (typeof body.hideActivityStatus === 'boolean') updates.hideActivityStatus = body.hideActivityStatus
    if (typeof body.emergencyAlerts === 'boolean') updates.emergencyAlerts = body.emergencyAlerts
    if (typeof body.nearbyIncidents === 'boolean') updates.nearbyIncidents = body.nearbyIncidents
    if (typeof body.smsNotifications === 'boolean') updates.smsNotifications = body.smsNotifications
    if (typeof body.emailNotifications === 'boolean') updates.emailNotifications = body.emailNotifications
    if (typeof body.pushNotifications === 'boolean') updates.pushNotifications = body.pushNotifications
    if (typeof body.communityUpdates === 'boolean') updates.communityUpdates = body.communityUpdates
    if (typeof body.autoDetect === 'boolean') updates.autoDetect = body.autoDetect
    if (typeof body.shareLiveLocation === 'boolean') updates.shareLiveLocation = body.shareLiveLocation
    if (typeof body.anonymousReporting === 'boolean') updates.anonymousReporting = body.anonymousReporting
    if (typeof body.frequency === 'string') updates.frequency = body.frequency.trim().slice(0, 40)
    if (Number.isFinite(Number(body.radius))) updates.radius = Math.max(0, Math.min(100000, Number(body.radius)))
    if (typeof body.shiftStatus === 'string' && ['Online', 'Busy', 'Offline'].includes(body.shiftStatus)) updates.shiftStatus = body.shiftStatus
    if (typeof body.handoverNote === 'string') updates.handoverNote = body.handoverNote.trim().slice(0, 4000)
    // Role and account status are security-sensitive fields. They can only be
    // changed by dedicated admin endpoints, never by a user's profile update.
    if (!updates.displayName && updates.firstName) {
      updates.displayName = updates.firstName
    }
    if (!updates.fullName && (updates.firstName || updates.lastName || updates.displayName)) {
      updates.fullName = [updates.firstName || updates.displayName || '', updates.lastName || ''].filter(Boolean).join(' ')
    }
    // Do not accept verification or account-state values from the browser.
    // They are derived from Firebase Auth whenever the profile is read.
    updates.updatedAt = serverTimestampValue()

    await db.collection('profiles').doc(userId).set(updates, { merge: true })

    const saved = await db.collection('profiles').doc(userId).get()
    res.json({ ok: true, profile: saved.data() })
  } catch (error) {
    sendError(res, error)
  }
})

async function deleteByQuery(query, batchSize = 200) {
  const snapshot = await query.limit(batchSize).get()
  if (snapshot.empty) return 0

  const batch = db.batch()
  snapshot.docs.forEach((docSnap) => batch.delete(docSnap.ref))
  await batch.commit()

  if (snapshot.size < batchSize) return snapshot.size
  return snapshot.size + (await deleteByQuery(query, batchSize))
}

exports.deactivateUserAccount = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await requireUser(req)
    const now = serverTimestampValue()

    await db.collection('profiles').doc(user.uid).set(
      {
        accountStatus: 'deactivated',
        deactivatedAt: now,
        updatedAt: now,
      },
      { merge: true },
    )

    res.json({ ok: true })
  } catch (error) {
    sendError(res, error)
  }
})

exports.deleteUserAccount = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await requireUser(req)
    const profileRef = db.collection('profiles').doc(user.uid)

    await deleteByQuery(profileRef.collection('contacts'))
    await deleteByQuery(db.collection('notifications').where('recipientId', '==', user.uid))
    await profileRef.delete().catch(() => null)

    try {
      await admin.auth().deleteUser(user.uid)
    } catch (authDeleteError) {
      console.warn('Could not delete auth user:', authDeleteError.message || authDeleteError)
    }

    res.json({ ok: true })
  } catch (error) {
    sendError(res, error)
  }
})

// Contacts
function sanitizeContact(payload) {
  const body = payload || {}
  const contact = {}
  contact.fullName = requiredString(body.fullName, 'fullName')
  contact.phoneNumber = requiredString(body.phoneNumber, 'phoneNumber')

  if (typeof body.email === 'string') contact.email = body.email.trim()
  if (typeof body.category === 'string') contact.category = body.category.trim()
  if (typeof body.location === 'string') contact.location = body.location.trim()
  if (typeof body.emergencyLevel === 'string') contact.emergencyLevel = body.emergencyLevel.trim()
  if (typeof body.notes === 'string') contact.notes = body.notes.trim()
  if (typeof body.profileImageUrl === 'string') contact.profileImageUrl = body.profileImageUrl
  if (typeof body.favorite === 'boolean') contact.favorite = body.favorite

  // defaults
  if (!contact.email) contact.email = ''
  if (!contact.category) contact.category = 'Family'
  if (!contact.location) contact.location = ''
  if (!contact.emergencyLevel) contact.emergencyLevel = 'Normal'
  if (!contact.notes) contact.notes = ''
  if (!contact.profileImageUrl) contact.profileImageUrl = ''
  if (typeof contact.favorite !== 'boolean') contact.favorite = false

  return contact
}

exports.listContacts = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'GET')
    const user = await requireUser(req)
    const snapshot = await db
      .collection('profiles')
      .doc(user.uid)
      .collection('contacts')
      .orderBy('updatedAt', 'desc')
      .limit(200)
      .get()

    res.json({
      contacts: snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
    })
  } catch (error) {
    sendError(res, error)
  }
})

exports.upsertContact = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await requireUser(req)

    const body = req.body || {}
    const contactId = typeof body.contactId === 'string' && body.contactId.trim() !== '' ? body.contactId.trim() : null
    const contact = sanitizeContact(body)

    const now = serverTimestampValue()
    const ref = contactId
      ? db.collection('profiles').doc(user.uid).collection('contacts').doc(contactId)
      : db.collection('profiles').doc(user.uid).collection('contacts').doc()

    const existing = await ref.get()
    const isNew = !existing.exists

    await ref.set(
      {
        ...contact,
        updatedAt: now,
        ...(isNew ? { createdAt: now } : {}),
      },
      { merge: true },
    )

    const saved = await ref.get()
    res.json({ ok: true, contact: { id: ref.id, ...saved.data() } })
  } catch (error) {
    sendError(res, error)
  }
})

exports.deleteContact = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await requireUser(req)
    const contactId = requiredString(req.body && req.body.contactId, 'contactId')
    const ref = db.collection('profiles').doc(user.uid).collection('contacts').doc(contactId)
    await ref.delete()
    res.json({ ok: true })
  } catch (error) {
    sendError(res, error)
  }
})

// Community Feed - Get all posts with interaction counts
exports.getCommunityFeed = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'GET')
    let user = null
    try {
      user = await requireUser(req)
    } catch (e) {
      user = null
    }
    const limit = Math.min(Number(req.query.limit || 50), 100)

    const snapshot = await db
      .collection('communityPosts')
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .get()

    const posts = await Promise.all(
      snapshot.docs.map(async (doc) => {
        const data = doc.data()
        const likesSnap = await db
          .collection('communityPosts')
          .doc(doc.id)
          .collection('likes')
          .get()
        const commentsSnap = await db
          .collection('communityPosts')
          .doc(doc.id)
          .collection('comments')
          .get()
        const userLiked = user
          ? await db
              .collection('communityPosts')
              .doc(doc.id)
              .collection('likes')
              .doc(user.uid)
              .get()
          : { exists: false }

        return {
          id: doc.id,
          ...data,
          likeCount: likesSnap.size,
          commentCount: commentsSnap.size,
          userLiked: userLiked.exists,
          likes: likesSnap.docs.map((d) => ({ userId: d.id, ...d.data() })),
          comments: commentsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
        }
      }),
    )

    res.json({ posts })
  } catch (error) {
    sendError(res, error)
  }
})

// Community Feed - Like/Unlike a post
exports.toggleLikePost = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await requireUser(req)
    const postId = requiredString(req.body && req.body.postId, 'postId')

    const postRef = db.collection('communityPosts').doc(postId)
    const postExists = await postRef.get()

    if (!postExists.exists) {
      const error = new Error('Post not found')
      error.status = 404
      throw error
    }

    const likeRef = postRef.collection('likes').doc(user.uid)
    const likeExists = await likeRef.get()

    if (likeExists.exists) {
      await likeRef.delete()
    } else {
      await likeRef.set({
        userId: user.uid,
        createdAt: serverTimestampValue(),
      })
    }

    const likesSnap = await postRef.collection('likes').get()
    res.json({
      ok: true,
      postId,
      liked: !likeExists.exists,
      likeCount: likesSnap.size,
    })
  } catch (error) {
    sendError(res, error)
  }
})

// Community Feed - Add comment to post
exports.commentOnPost = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await requireUser(req)
    const postId = requiredString(req.body && req.body.postId, 'postId')
    const text = requiredString(req.body && req.body.text, 'text')

    const postRef = db.collection('communityPosts').doc(postId)
    const postExists = await postRef.get()

    if (!postExists.exists) {
      const error = new Error('Post not found')
      error.status = 404
      throw error
    }

    const commentRef = postRef.collection('comments').doc()
    await commentRef.set({
      userId: user.uid,
      text,
      createdAt: serverTimestampValue(),
    })

    const commentsSnap = await postRef.collection('comments').get()
    res.json({
      ok: true,
      postId,
      commentId: commentRef.id,
      commentCount: commentsSnap.size,
    })
  } catch (error) {
    sendError(res, error)
  }
})

// Community Feed - Track shares
exports.sharePost = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return

  try {
    requireMethod(req, 'POST')
    const user = await requireUser(req)
    const postId = requiredString(req.body && req.body.postId, 'postId')

    const postRef = db.collection('communityPosts').doc(postId)
    const postExists = await postRef.get()

    if (!postExists.exists) {
      const error = new Error('Post not found')
      error.status = 404
      throw error
    }

    const shareRef = postRef.collection('shares').doc()
    await shareRef.set({
      userId: user.uid,
      createdAt: serverTimestampValue(),
    })

    const sharesSnap = await postRef.collection('shares').get()
    res.json({
      ok: true,
      postId,
      shareCount: sharesSnap.size,
    })
  } catch (error) {
    sendError(res, error)
  }
})

// Resident messaging. Membership is stored per conversation so preferences and
// leave actions remain private to each resident and survive page refreshes.
const residentConversationSeeds = [
  { id: 'community-safety', name: 'Community Safety Group', participants: 8 },
  { id: 'area-chief', name: 'Area Chief - James M.', participants: 2 },
  { id: 'emergency-response', name: 'Emergency Response Team', participants: 5 },
  { id: 'command-operations', name: 'Command Operations', participants: 4 },
]

function serializeMessagingTimestamp(value) {
  if (!value) return null
  if (typeof value.toDate === 'function') return value.toDate().toISOString()
  if (value instanceof Date) return value.toISOString()
  return value
}

async function requireConversationMember(userId, conversationId) {
  const conversationRef = db.collection('conversations').doc(conversationId)
  const memberRef = conversationRef.collection('members').doc(userId)
  const [conversationSnap, memberSnap] = await Promise.all([conversationRef.get(), memberRef.get()])
  if (!conversationSnap.exists || !memberSnap.exists || memberSnap.data().isMember !== true) {
    const error = new Error('You are no longer a member of this conversation')
    error.status = 403
    throw error
  }
  return { conversationRef, memberRef, conversation: conversationSnap.data(), membership: memberSnap.data() }
}

async function getMessagingUserName(user) {
  const profile = await db.collection('profiles').doc(user.uid).get().catch(() => null)
  return profile?.data?.()?.fullName || profile?.data?.()?.displayName || user.name || user.email || 'Resident'
}

exports.listResidentConversations = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return
  try {
    requireMethod(req, 'GET')
    const user = await requireUser(req)
    await Promise.all(residentConversationSeeds.map(async (seed) => {
      const ref = db.collection('conversations').doc(seed.id)
      const memberRef = ref.collection('members').doc(user.uid)
      await db.runTransaction(async (transaction) => {
        transaction.set(ref, { name: seed.name, participants: seed.participants, updatedAt: serverTimestampValue() }, { merge: true })
        const membership = await transaction.get(memberRef)
        if (!membership.exists) transaction.set(memberRef, { userId: user.uid, isMember: true, muted: false, joinedAt: serverTimestampValue(), updatedAt: serverTimestampValue() })
      })
    }))
    const conversations = []
    for (const seed of residentConversationSeeds) {
      const ref = db.collection('conversations').doc(seed.id)
      const member = await ref.collection('members').doc(user.uid).get()
      if (!member.exists || member.data().isMember !== true) continue
      const messages = await ref.collection('messages').get()
      const latest = messages.docs.map((doc) => ({ id: doc.id, ...doc.data() })).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0]
      conversations.push({ id: seed.id, name: seed.name, participants: seed.participants, muted: Boolean(member.data().muted), lastMessage: latest?.content || '', updatedAt: serializeMessagingTimestamp(latest?.createdAt) })
    }
    res.json({ conversations })
  } catch (error) { sendError(res, error) }
})

exports.listConversationMessages = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return
  try {
    requireMethod(req, 'GET')
    const user = await requireUser(req)
    const conversationId = requiredString(req.query.conversationId, 'conversationId')
    const { conversationRef } = await requireConversationMember(user.uid, conversationId)
    const snap = await conversationRef.collection('messages').get()
    const messages = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() })).sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))).slice(-100).map((message) => ({ ...message, createdAt: serializeMessagingTimestamp(message.createdAt) }))
    res.json({ messages })
  } catch (error) { sendError(res, error) }
})

async function saveConversationMessage({ user, conversationId, content, broadcast = false }) {
  const { conversationRef } = await requireConversationMember(user.uid, conversationId)
  const messageRef = conversationRef.collection('messages').doc()
  await messageRef.set({ senderId: user.uid, senderName: await getMessagingUserName(user), content, sent: true, broadcast, createdAt: serverTimestampValue() })
  await conversationRef.set({ updatedAt: serverTimestampValue() }, { merge: true })
  const saved = await messageRef.get()
  return { id: messageRef.id, ...saved.data(), createdAt: serializeMessagingTimestamp(saved.data().createdAt) }
}

exports.sendConversationMessage = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return
  try {
    requireMethod(req, 'POST')
    const user = await requireUser(req)
    const conversationId = requiredString(req.body?.conversationId, 'conversationId')
    const content = requiredString(req.body?.content, 'content').slice(0, 4000)
    res.status(201).json({ message: await saveConversationMessage({ user, conversationId, content }) })
  } catch (error) { sendError(res, error) }
})

exports.sendEmergencyBroadcast = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return
  try {
    requireMethod(req, 'POST')
    const user = await requireUser(req)
    const conversationId = requiredString(req.body?.conversationId, 'conversationId')
    const content = requiredString(req.body?.content, 'content').slice(0, 4000)
    res.status(201).json({ message: await saveConversationMessage({ user, conversationId, content: `EMERGENCY BROADCAST: ${content}`, broadcast: true }) })
  } catch (error) { sendError(res, error) }
})

exports.recordCommunicationAction = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return
  try {
    requireMethod(req, 'POST')
    const user = await requireUser(req)
    const conversationId = requiredString(req.body?.conversationId, 'conversationId')
    const type = requiredString(req.body?.type, 'type')
    if (!['call', 'video'].includes(type)) { const error = new Error('Unsupported communication action'); error.status = 400; throw error }
    await requireConversationMember(user.uid, conversationId)
    const actionRef = db.collection('communicationActions').doc()
    await actionRef.set({ userId: user.uid, conversationId, type, createdAt: serverTimestampValue() })
    res.status(201).json({ ok: true, actionId: actionRef.id })
  } catch (error) { sendError(res, error) }
})

exports.setConversationMuted = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return
  try {
    requireMethod(req, 'POST')
    const user = await requireUser(req)
    const conversationId = requiredString(req.body?.conversationId, 'conversationId')
    const muted = Boolean(req.body?.muted)
    const { memberRef } = await requireConversationMember(user.uid, conversationId)
    await memberRef.update({ muted, updatedAt: serverTimestampValue() })
    res.json({ ok: true, muted })
  } catch (error) { sendError(res, error) }
})

exports.leaveConversation = onRequest({ region: 'us-central1' }, async (req, res) => {
  setCors(req, res)
  if (handleOptions(req, res)) return
  try {
    requireMethod(req, 'POST')
    const user = await requireUser(req)
    const conversationId = requiredString(req.body?.conversationId, 'conversationId')
    const { memberRef } = await requireConversationMember(user.uid, conversationId)
    await memberRef.update({ isMember: false, muted: true, leftAt: serverTimestampValue(), updatedAt: serverTimestampValue() })
    res.json({ ok: true, conversationId, removed: true })
  } catch (error) { sendError(res, error) }
})
