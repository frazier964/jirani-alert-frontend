import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { applyActionCode } from 'firebase/auth'
import { auth, prodAuth } from '../../lib/firebase'

export default function VerifyEmail() {
  const [searchParams] = useSearchParams()
  const mode = searchParams.get('mode')
  const oobCode = searchParams.get('oobCode')
  const accountType = searchParams.get('accountType')
  const accountTypeLabel = {
    resident: 'Resident',
    responder: 'Emergency Responder',
    admin: 'Administrator',
  }[accountType] || ''
  const linkIncomplete = mode !== 'verifyEmail' || !oobCode
  const [message, setMessage] = useState(
    accountTypeLabel ? `Verifying your ${accountTypeLabel} account email...` : 'Verifying your email now...',
  )
  const [verified, setVerified] = useState(false)
  const navigate = useNavigate()
  const verificationStarted = useRef('')

  useEffect(() => {
    if (linkIncomplete) return

    if (verificationStarted.current === oobCode) return
    verificationStarted.current = oobCode

    async function verify() {
      try {
        let lastError = null
        let verified = false
        for (const provider of [...new Set([auth, prodAuth].filter(Boolean))]) {
          try {
            await applyActionCode(provider, oobCode)
            verified = true
            break
          } catch (error) {
            lastError = error
          }
        }

        if (!verified) {
          throw lastError || new Error('No Firebase authentication provider is available.')
        }

        setMessage(
          accountTypeLabel
            ? `${accountTypeLabel} account email verified successfully. Please sign in to continue.`
            : 'Email verified successfully. Please sign in to continue.',
        )
        setVerified(true)
        window.setTimeout(() => navigate('/login?verified=true', { replace: true }), 1200)
      } catch {
        setMessage('We could not verify this link. It may be invalid or expired. Please return to login and request a new verification email.')
      }
    }

    verify()
  }, [accountTypeLabel, linkIncomplete, navigate, oobCode, searchParams])

  return (
    <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center px-4 py-12">
      <motion.div
        className="w-full max-w-xl rounded-3xl border border-white/10 bg-slate-900/95 p-10 shadow-2xl backdrop-blur-xl"
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
      >
        <div className="mb-6 text-center">
          <p className="text-sm uppercase tracking-[0.3em] text-sky-300">Email verification</p>
          <h1 className="mt-4 text-3xl font-bold text-white">Verify your account</h1>
        </div>

        <div className="rounded-3xl border border-slate-700 bg-slate-950/80 p-8">
          <p className="text-slate-300 text-base leading-7">{linkIncomplete ? 'This verification link is incomplete or has expired. Return to login and request a fresh link.' : message}</p>
          <div className="mt-8 flex flex-col gap-3">
            <Link
              to={verified ? '/login?verified=true' : '/login'}
              className="inline-flex items-center justify-center rounded-full bg-sky-500 px-6 py-3 font-semibold text-white transition hover:bg-sky-400"
            >
              Continue to login
            </Link>
          </div>
        </div>
      </motion.div>
    </div>
  )
}
