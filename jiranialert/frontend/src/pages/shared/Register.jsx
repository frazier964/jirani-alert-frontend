import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Mail, Lock, Shield, User, MapPin, AlertCircle, CheckCircle2 } from 'lucide-react'
import { registerUser } from '../../lib/auth'

const VALID_ROLES = ['resident', 'responder']

function formatError(error) {
  const message = String(error?.message || error || 'Unable to create account. Please try again.')
  const lower = message.toLowerCase()
  if (lower.includes('email-already-in-use') || lower.includes('already registered')) {
    return 'This email is already registered. Please sign in instead.'
  }
  if (lower.includes('weak-password')) {
    return 'Password is too weak. Please choose a stronger password.'
  }
  if (lower.includes('estate id is required')) {
    return 'An Estate ID is required to link your account to a community.'
  }
  return message
}

export default function Register() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [role, setRole] = useState('resident')
  const [estateId, setEstateId] = useState('')
  const [houseNumber, setHouseNumber] = useState('')
  const [responderCategory, setResponderCategory] = useState('')
  const [error, setError] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const navigate = useNavigate()

  const isResponder = role === 'responder'

  async function handleSubmit(e) {
    e.preventDefault()
    setError(null)

    if (!email.trim() || !password.trim() || !firstName.trim() || !lastName.trim() || !estateId.trim()) {
      setError('Please fill in all required fields.')
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Please enter a valid email address.')
      return
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters long.')
      return
    }
    if (!VALID_ROLES.includes(role)) {
      setError('Please select a valid account type.')
      return
    }

    setSubmitting(true)
    try {
      const user = await registerUser({
        email: email.trim(),
        password,
        role,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        estateId: estateId.trim(),
        ...(houseNumber.trim() ? { houseNumber: houseNumber.trim() } : {}),
        ...(isResponder && responderCategory.trim()
          ? { responderCategory: responderCategory.trim() }
          : {}),
      })

      if (user.role === 'resident') navigate('/resident/dashboard')
      else if (user.role === 'responder') navigate('/responder/dashboard')
      else navigate('/admin/dashboard')
    } catch (err) {
      setError(formatError(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#f6f8fb] text-slate-900">
      <nav className="fixed inset-x-0 top-0 z-40 bg-[#ffffff]/80 backdrop-blur border-b border-white/80">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <Link to="/" className="flex items-center gap-2">
              <img src="/jirani-alert-logo.svg" alt="Jirani Alert logo" className="h-8 w-8 rounded-full" />
              <span className="font-bold tracking-wide text-[#2563EB]">JIRANI ALERT</span>
            </Link>
            <Link to="/login" className="text-sm font-semibold text-[#2563EB] hover:text-[#1e40af] transition-colors">
              Already have an account? Sign in
            </Link>
          </div>
        </div>
      </nav>

      <main className="pt-20 pb-12">
        <div className="mx-auto max-w-2xl px-4 sm:px-6 lg:px-8">
          <div className="rounded-3xl border border-white/80 bg-white/70 backdrop-blur-xl p-7 sm:p-10 shadow-[0_24px_60px_rgba(15,23,42,0.14)]">
            <div className="flex items-center gap-3 mb-6">
              <div className="h-10 w-10 rounded-xl bg-[#2563EB] text-white flex items-center justify-center">
                <User className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Create your account</h1>
                <p className="text-sm text-slate-500">Join your community safety network</p>
              </div>
            </div>

            {error && (
              <div className="mb-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 flex items-center gap-2">
                <AlertCircle className="h-5 w-5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form className="space-y-5" onSubmit={handleSubmit}>
              <div className="grid sm:grid-cols-2 gap-5">
                <div className="space-y-2">
                  <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                    <Mail className="h-4 w-4 shrink-0 text-[#2563EB]" />
                    Email Address
                  </label>
                  <div className="relative mt-1">
                    <Mail className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-11 py-3 outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB] transition-all" placeholder="you@example.com" />
                  </div>
                </div>
                <div className="space-y-2">
                  <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                    <Lock className="h-4 w-4 shrink-0 text-[#2563EB]" />
                    Password
                  </label>
                  <div className="relative mt-1">
                    <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input id="password" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-11 py-3 outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB] transition-all" placeholder="\u2022\u2022\u2022\u2022\u2022\u2022\u2022" />
                  </div>
                  <p className="text-xs text-slate-500">At least 6 characters</p>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-5">
                <div className="space-y-2">
                  <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                    <User className="h-4 w-4 shrink-0 text-[#2563EB]" />
                    First Name
                  </label>
                  <input id="first-name" type="text" autoComplete="given-name" required value={firstName} onChange={(e) => setFirstName(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB] transition-all" placeholder="Amina" />
                </div>
                <div className="space-y-2">
                  <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                    <User className="h-4 w-4 shrink-0 text-[#2563EB]" />
                    Last Name
                  </label>
                  <input id="last-name" type="text" autoComplete="family-name" required value={lastName} onChange={(e) => setLastName(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB] transition-all" placeholder="Wanjiku" />
                </div>
              </div>

              <div className="space-y-2">
                <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                  <MapPin className="h-4 w-4 shrink-0 text-[#2563EB]" />
                  Estate / Community ID
                </label>
                <div className="relative mt-1">
                  <MapPin className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input id="estate-id" type="text" autoComplete="off" required value={estateId} onChange={(e) => setEstateId(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-11 py-3 outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB] transition-all" placeholder="e.g. estate-westlands" />
                </div>
                <p className="text-xs text-slate-500">
                  Ask your estate administrator for your community's Estate ID.
                </p>
              </div>

              {isResponder ? (
                <div className="space-y-2">
                  <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                    <Shield className="h-4 w-4 shrink-0 text-[#2563EB]" />
                    Responder Category
                  </label>
                  <select id="responder-category" value={responderCategory} onChange={(e) => setResponderCategory(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB] transition-all">
                    <option value="">Select your emergency service</option>
                    <option value="Police">Police</option>
                    <option value="Firefighters">Firefighters</option>
                    <option value="Ambulance and Medical Response">Ambulance &amp; Medical</option>
                    <option value="Paramedics">Paramedics</option>
                    <option value="Search and Rescue">Search &amp; Rescue</option>
                    <option value="Disaster Response">Disaster Response</option>
                    <option value="Security Services">Security Services</option>
                    <option value="Other Emergency Responders">Other</option>
                  </select>
                </div>
              ) : null}

              <div className="grid sm:grid-cols-2 gap-5">
                <div className="space-y-2">
                  <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                    <MapPin className="h-4 w-4 shrink-0 text-[#2563EB]" />
                    House / Unit Number
                  </label>
                  <input id="house-number" type="text" autoComplete="off" value={houseNumber} onChange={(e) => setHouseNumber(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB] transition-all" placeholder="A-14" />
                </div>
                <div className="space-y-2">
                  <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                    <Shield className="h-4 w-4 shrink-0 text-[#2563EB]" />
                    Account Type
                  </label>
                  <select id="account-type" value={role} onChange={(e) => setRole(e.target.value)} className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 outline-none focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB] transition-all">
                    <option value="resident">Resident / Community Member</option>
                    <option value="responder">Emergency Responder</option>
                  </select>
                </div>
              </div>

              <button type="submit" disabled={submitting} className="w-full rounded-xl bg-[#2563EB] text-white font-bold py-4 hover:shadow-[0_0_24px_rgba(37,99,235,0.55)] transition-all disabled:opacity-75 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                {submitting ? (
                  <span className="inline-flex items-center gap-2">
                    <span className="h-5 w-5 rounded-full border-2 border-white/40 border-t-white animate-spin" />
                    Creating account...
                  </span>
                ) : (
                  <>
                    <CheckCircle2 className="h-5 w-5" />
                    Create Account
                  </>
                )}
              </button>

              <p className="text-sm text-slate-600 text-center">
                Already have an account?{' '}
                <Link to="/login" className="font-bold text-[#2563EB] hover:text-[#1e40af]">
                  Sign in
                </Link>
              </p>
            </form>
          </div>
        </div>
      </main>
    </div>
  )
}
