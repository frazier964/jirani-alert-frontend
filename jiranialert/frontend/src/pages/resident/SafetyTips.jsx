import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  ChevronRight,
  Flame,
  HeartPulse,
  LifeBuoy,
  MapPin,
  Phone,
  Shield,
  ShieldAlert,
  Siren,
} from 'lucide-react'

const tips = [
  {
    title: 'Fire safety',
    description: 'Keep exits clear, avoid elevators, stay low in smoke, and call responders once you are safe.',
    icon: Flame,
  },
  {
    title: 'Medical emergencies',
    description: 'Check for danger first, call for help, and provide only first aid you are trained to give.',
    icon: HeartPulse,
  },
  {
    title: 'Suspicious activity',
    description: 'Observe from a safe place, note useful details, and report activity without confronting anyone.',
    icon: ShieldAlert,
  },
  {
    title: 'Emergency contacts',
    description: 'Keep estate security, local responders, family, and trusted neighbors up to date.',
    icon: Phone,
  },
]

export default function SafetyTips() {
  const navigate = useNavigate()
  const [selectedTip, setSelectedTip] = useState(0)
  const activeTip = tips[selectedTip]
  const ActiveIcon = activeTip.icon

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-950 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl space-y-5">
        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-red-600 text-white">
              <LifeBuoy className="h-6 w-6" />
            </div>
            <div>
              <p className="text-xs font-black uppercase tracking-[0.22em] text-red-600">Resident guidance</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight">Safety Tips</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
                Practical guidance and quick actions for staying safe and reporting emergencies.
              </p>
            </div>
          </div>
        </section>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <section className="grid gap-3 sm:grid-cols-2">
            {tips.map((tip, index) => {
              const Icon = tip.icon
              const active = selectedTip === index
              return (
                <button
                  key={tip.title}
                  type="button"
                  onClick={() => setSelectedTip(index)}
                  className={`rounded-3xl border p-5 text-left transition ${active ? 'border-red-300 bg-red-50 shadow-md' : 'border-slate-200 bg-white hover:border-blue-200 hover:shadow-sm'}`}
                >
                  <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-700">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h2 className="mt-4 text-lg font-black text-slate-950">{tip.title}</h2>
                  <p className="mt-2 text-sm leading-6 text-slate-600">{tip.description}</p>
                </button>
              )
            })}
          </section>

          <aside className="space-y-4">
            <section className="rounded-3xl bg-slate-950 p-5 text-white shadow-sm">
              <p className="text-xs font-black uppercase tracking-[0.18em] text-white/60">Selected tip</p>
              <div className="mt-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10 text-white">
                <ActiveIcon className="h-6 w-6" />
              </div>
              <h2 className="mt-4 text-xl font-black">{activeTip.title}</h2>
              <p className="mt-2 text-sm leading-6 text-white/75">{activeTip.description}</p>
            </section>

            <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-lg font-black">Quick actions</h2>
              <div className="mt-4 space-y-2">
                <button
                  type="button"
                  onClick={() => navigate('/resident/report')}
                  className="flex w-full items-center justify-between rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-black text-red-700 hover:bg-red-100"
                >
                  <span className="flex items-center gap-2"><Siren className="h-4 w-4" /> Report an emergency</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/resident/map')}
                  className="flex w-full items-center justify-between rounded-2xl border border-slate-200 px-4 py-3 text-sm font-black text-slate-700 hover:bg-slate-50"
                >
                  <span className="flex items-center gap-2"><MapPin className="h-4 w-4" /> View nearby alerts</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/resident/contacts')}
                  className="flex w-full items-center justify-between rounded-2xl border border-slate-200 px-4 py-3 text-sm font-black text-slate-700 hover:bg-slate-50"
                >
                  <span className="flex items-center gap-2"><Phone className="h-4 w-4" /> Manage contacts</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
                <a
                  href="tel:999"
                  className="flex w-full items-center justify-between rounded-2xl border border-red-200 bg-red-600 px-4 py-3 text-sm font-black text-white hover:bg-red-700"
                >
                  <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4" /> Call emergency 999</span>
                  <ChevronRight className="h-4 w-4" />
                </a>
              </div>
            </section>

            <section className="rounded-3xl border border-blue-200 bg-blue-50 p-5 text-sm leading-6 text-blue-900">
              <Shield className="h-5 w-5" />
              <p className="mt-2 font-bold">Before acting, check for danger.</p>
              <p className="mt-1">Move to safety when possible, then contact the correct emergency service.</p>
            </section>
          </aside>
        </div>
      </div>
    </main>
  )
}
