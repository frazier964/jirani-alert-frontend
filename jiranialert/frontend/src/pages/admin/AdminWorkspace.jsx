import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Building2,
  Check,
  ClipboardList,
  FileClock,
  LayoutDashboard,
  Map,
  Megaphone,
  ClipboardCheck,
  Download,
  Gavel,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  UserCog,
  Users,
  X,
} from 'lucide-react'
import { getCurrentUser, logout, normalizeAccountRole } from '../../lib/auth'
import { createBroadcast, getAdminDashboard, manageIncident, manageUser, moderateAlertWithReason, reviewResponder, reviewResident, removeBroadcast, reviewSuperAdminApplication, updateBroadcast } from '../../lib/adminApi'
import AdminSettings from './AdminSettings'
import LogoutConfirmModal from '../../components/LogoutConfirmModal'

const navigation = [
  ['dashboard', 'Overview', LayoutDashboard, '/admin/dashboard'],
  ['member-verification', 'Member Verification', ClipboardCheck, '/admin/member-verification'],
  ['alert-moderation', 'Alert Moderation', Gavel, '/admin/alert-moderation'],
  ['users', 'User management', Users, '/admin/users'],
  ['responders', 'Responder management', ShieldCheck, '/admin/responders'],
  ['incidents', 'Incident management', AlertTriangle, '/admin/incidents'],
  ['announcements', 'Announcements', Megaphone, '/admin/announcements'],
  ['map', 'Incident map', Map, '/admin/map'],
  ['analytics', 'Analytics', BarChart3, '/admin/analytics'],
  ['audit-logs', 'Audit logs', FileClock, '/admin/audit-logs'],
  ['support', 'Support', Bell, '/admin/support'],
  ['settings', 'Settings', Settings, '/admin/settings'],
]

const titleByPage = Object.fromEntries(navigation.map(([id, label]) => [id, label]))

function adminRoute(path, estateId) {
  if (!estateId) return path
  const [pathname, search = ''] = path.split('?')
  const params = new URLSearchParams(search)
  params.set('estateId', estateId)
  return `${pathname}?${params.toString()}`
}

const demoAdminData = {
  jurisdictionName: 'JiraniAlert Demo Estate',
  stats: {
    totalResidents: 128,
    totalResponders: 14,
    activeIncidents: 6,
    resolvedIncidents: 42,
    pendingResidents: 8,
    verifiedResidents: 120,
    pendingAlerts: 5,
    publishedAlerts: 31,
  },
  residents: [
    { id: 'demo-resident-1', fullName: 'Amina Wanjiku', email: 'amina@example.com', role: 'resident', accountStatus: 'active', createdAt: '2026-10-08T08:30:00Z', houseNumber: 'A-14' },
    { id: 'demo-resident-2', fullName: 'David Otieno', email: 'david@example.com', role: 'resident', accountStatus: 'pending_verification', createdAt: '2026-10-09T10:15:00Z', houseNumber: 'B-07' },
  ],
  responders: [
    { id: 'demo-responder-1', fullName: 'Grace Mwangi', email: 'grace@example.com', role: 'responder', accountStatus: 'active', createdAt: '2026-09-22T07:00:00Z' },
  ],
  pendingResponders: [],
  pendingResidents: [
    { id: 'demo-resident-2', fullName: 'David Otieno', email: 'david@example.com', houseNumber: 'B-07', createdAt: '2026-10-09T10:15:00Z' },
  ],
  incidents: [
    { id: 'demo-incident-1', title: 'Water interruption near gate B', location: 'Gate B', severity: 'Medium', status: 'In Progress', createdAt: '2026-10-11T06:45:00Z' },
    { id: 'demo-incident-2', title: 'Streetlight outage', location: 'Mango Lane', severity: 'Low', status: 'Resolved', createdAt: '2026-10-10T18:20:00Z' },
  ],
  alerts: [
    { id: 'demo-alert-1', title: 'Suspicious activity reported', location: 'North entrance', severity: 'High', status: 'Pending', createdAt: '2026-10-11T09:20:00Z' },
  ],
  broadcasts: [
    { id: 'demo-broadcast-1', title: 'Community safety meeting', message: 'Meeting at the residents hall on Saturday.', severity: 'Info', createdAt: '2026-10-10T12:00:00Z' },
  ],
  auditLogs: [
    { id: 'demo-audit-1', action: 'alert_reviewed', actorEmail: 'admin@example.com', createdAt: '2026-10-11T09:30:00Z' },
  ],
  verificationRequests: [
    { id: 'demo-resident-2', fullName: 'David Otieno', email: 'david@example.com', role: 'resident', accountStatus: 'pending_verification', createdAt: '2026-10-09T10:15:00Z', submittedAt: '2026-10-09T10:20:00Z', houseNumber: 'B-07' },
    { id: 'demo-resident-1', fullName: 'Amina Wanjiku', email: 'amina@example.com', role: 'resident', accountStatus: 'active', createdAt: '2026-10-08T08:30:00Z', submittedAt: '2026-10-08T08:35:00Z', houseNumber: 'A-14' },
  ],
}

function valueDate(value) {
  if (!value) return 'Not available'
  const date = value?.toDate ? value.toDate() : new Date(value)
  return Number.isNaN(date.getTime()) ? 'Not available' : date.toLocaleString()
}

function exportAnalytics(data) {
  const rows = [
    ['Metric', 'Value'],
    ['Total reports', (data?.incidents || []).length],
    ['Pending responders', data?.stats?.pendingResponders ?? 0],
    ['Active alerts', data?.stats?.activeAlerts ?? 0],
    ['Verified residents', data?.stats?.verifiedResidents ?? 0],
    ['Exported at', new Date().toISOString()],
  ]
  const csv = rows.map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'jiranialert-local-analytics.csv'
  link.click()
  URL.revokeObjectURL(url)
}

function statusClass(status) {
  const value = String(status || '').toLowerCase()
  if (['active', 'approved', 'verified', 'available', 'online', 'resolved', 'completed'].includes(value)) return 'bg-emerald-100 text-emerald-700'
  if (['suspended', 'rejected', 'critical', 'urgent'].includes(value)) return 'bg-red-100 text-red-700'
  if (['pending', 'under review', 'assigned', 'in progress', 'additional documents requested'].includes(value)) return 'bg-amber-100 text-amber-700'
  return 'bg-slate-100 text-slate-600'
}

function Badge({ value }) {
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold capitalize ${statusClass(value)}`}>{value || 'Unknown'}</span>
}

function Card({ title, value, detail, icon: Icon, tone = 'text-blue-600' }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className={`flex h-10 w-10 items-center justify-center rounded-xl bg-slate-50 ${tone}`}><Icon className="h-5 w-5" /></div>
      <p className="mt-5 text-sm font-semibold text-slate-500">{title}</p>
      <p className="mt-1 text-3xl font-black tracking-tight text-slate-950">{value}</p>
      {detail ? <p className="mt-1 text-xs text-slate-400">{detail}</p> : null}
    </div>
  )
}

export default function AdminWorkspace({ section: sectionProp }) {
  const params = useParams()
  const section = sectionProp || params.section || 'dashboard'
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const estateId = searchParams.get('estateId')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [workingId, setWorkingId] = useState('')
  const [notice, setNotice] = useState('')
  const [broadcastOpen, setBroadcastOpen] = useState(false)
  const [broadcastError, setBroadcastError] = useState('')
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [logoutOpen, setLogoutOpen] = useState(false)
  const [logoutBusy, setLogoutBusy] = useState(false)
  const [broadcast, setBroadcast] = useState({ id: '', title: '', message: '', severity: 'Info' })
  const currentUser = getCurrentUser()
  const isSuperAdmin = normalizeAccountRole(currentUser?.role || currentUser?.accountType) === 'superadmin'

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      setData(await getAdminDashboard())
    } catch (err) {
      setError(err.message || 'Unable to load administrator data.')
      setData(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    const refreshTimer = window.setInterval(() => { void load() }, 15000)
    return () => {
      window.clearTimeout(timer)
      window.clearInterval(refreshTimer)
    }
  }, [])

  const run = async (id, callback) => {
    setWorkingId(id)
    setError('')
    setNotice('')
    try {
      await callback()
      setNotice('Action recorded successfully.')
      await load()
    } catch (err) {
      const message = err.message || 'The action could not be completed.'
      setError(message)
      return message
    } finally {
      setWorkingId('')
    }
  }

  const requestSignOut = () => {
    setMobileNavOpen(false)
    setLogoutOpen(true)
  }

  const openNewBroadcast = () => {
    setBroadcast({ id: '', title: '', message: '', severity: 'Info' })
    setBroadcastError('')
    setBroadcastOpen(true)
  }

  const openEditBroadcast = (item) => {
    setBroadcast({ id: item.id, title: item.title || '', message: item.message || '', severity: item.severity || 'Info' })
    setBroadcastError('')
    setBroadcastOpen(true)
  }

  const saveBroadcast = async (event) => {
    event.preventDefault()
    const title = broadcast.title.trim()
    const message = broadcast.message.trim()
    if (!title || !message) {
      setBroadcastError('Enter both a title and a message before publishing.')
      return
    }
    setBroadcastError('')
    try {
      const runError = await run('broadcast', async () => {
        if (broadcast.id) await updateBroadcast(broadcast.id, title, message, broadcast.severity)
        else await createBroadcast(title, message, broadcast.severity)
        setBroadcastOpen(false)
        setBroadcast({ id: '', title: '', message: '', severity: 'Info' })
      })
      if (runError) setBroadcastError(runError)
    } catch (error) {
      setBroadcastError(error.message || 'The announcement could not be published.')
    }
  }

  const deleteBroadcast = async (item) => {
    if (!window.confirm(`Remove "${item.title}" from the announcement bar?`)) return
    await run(`remove-${item.id}`, () => removeBroadcast(item.id))
  }

  const signOut = async () => {
    setLogoutBusy(true)
    try {
      await logout()
      setLogoutOpen(false)
      navigate('/login', { replace: true })
    } finally {
      setLogoutBusy(false)
    }
  }

  const filteredUsers = useMemo(() => {
    const needle = query.toLowerCase().trim()
    return (data?.users || (data?.residents || []).concat(data?.responders || [])).filter((user) =>
      !needle || `${user.fullName} ${user.displayName} ${user.email} ${user.role}`.toLowerCase().includes(needle))
  }, [data, query])

  return (
    <main className="admin-account min-h-screen bg-[#f6f8fb] text-slate-900">
      <div className="flex min-h-screen">
        <aside className="hidden w-64 shrink-0 flex-col bg-[#111827] text-slate-300 lg:flex">
          <div className="flex items-center gap-3 border-b border-white/10 px-7 py-6">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white p-2"><img src="/jirani-alert-logo.svg" alt="JiraniAlert logo" /></div>
            <p className="text-lg font-black text-white">JIRANI<span className="text-red-400">ALERT</span></p>
          </div>
          <nav className="space-y-1 px-4 py-7">
            {navigation.map(([id, label, Icon, to]) => (
              <Link key={id} to={adminRoute(to, isSuperAdmin ? estateId : '')} onClick={() => setMobileNavOpen(false)} className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold transition hover:-translate-y-0.5 hover:bg-white/10 hover:text-white ${section === id ? 'bg-white text-slate-900 shadow-sm' : ''}`}>
                <Icon className={`h-[18px] w-[18px] ${section === id ? 'text-blue-600' : 'text-slate-500'}`} />{label}
              </Link>
            ))}
          </nav>
          <div className="mt-auto border-t border-white/10 p-4">
            <button type="button" onClick={requestSignOut} className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold text-slate-400 hover:bg-white/10 hover:text-white">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-red-500/15 text-xs font-black text-red-300">AD</span>
              <span className="min-w-0 flex-1 truncate">{currentUser?.email || 'Administrator'}</span><X className="h-4 w-4" />
            </button>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <header className="border-b border-slate-200 bg-white">
            <div className="flex min-h-[76px] items-center justify-between gap-4 px-5 py-4 sm:px-8">
              <div className="flex items-center gap-3 lg:hidden">
                <button type="button" onClick={() => setMobileNavOpen(true)} aria-label="Open admin navigation" className="rounded-xl border border-slate-200 p-2 text-slate-700 transition hover:bg-slate-100">
                  <Activity className="h-5 w-5" />
                </button>
                <img src="/jirani-alert-logo.svg" alt="JiraniAlert logo" className="h-9 w-9 rounded-xl bg-white p-1 shadow-sm ring-1 ring-slate-200" />
                <p className="font-black">JIRANI<span className="text-red-600">ALERT</span></p>
              </div>
              <div className="hidden sm:block"><p className="text-xs font-bold uppercase tracking-[0.18em] text-slate-400">Admin workspace</p><p className="mt-1 text-sm font-bold text-slate-700">{data?.jurisdictionName || 'Assigned estate'}</p></div>
              <div className="ml-auto flex items-center gap-3">{isSuperAdmin ? <Link to="/superadmin/dashboard" className="rounded-xl border border-blue-200 px-4 py-2 text-sm font-bold text-blue-700 hover:bg-blue-50">Superadmin</Link> : null}<button type="button" onClick={load} aria-label="Refresh" className="rounded-xl border border-slate-200 p-2.5 text-slate-500 hover:bg-slate-50"><RefreshCw className={`h-5 w-5 ${loading ? 'animate-spin' : ''}`} /></button><button type="button" onClick={requestSignOut} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50">Sign out</button></div>
            </div>
          </header>

          <div className="mx-auto max-w-[1400px] px-5 py-7 sm:px-8 lg:px-10 lg:py-9">
            <div className="mb-7 flex flex-col justify-between gap-4 md:flex-row md:items-end"><div><p className="text-sm font-bold text-blue-600">JiraniAlert administration</p><h1 className="mt-2 text-3xl font-black tracking-tight text-slate-950">{titleByPage[section] || 'Admin workspace'}</h1><p className="mt-2 text-sm text-slate-500">Manage verified community operations with actions recorded in the audit log.</p></div>{['dashboard', 'announcements'].includes(section) ? <button type="button" onClick={openNewBroadcast} className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-5 py-3 text-sm font-bold text-white hover:bg-red-700"><Megaphone className="h-4 w-4" /> New announcement</button> : null}</div>
            {error ? <div className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">{error}</div> : null}
            {notice ? <div className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{notice}</div> : null}
            {loading && !data ? <div className="rounded-2xl border border-slate-200 bg-white p-8 text-sm text-slate-500">Loading verified administrator data...</div> : <PageContent section={section} data={data} query={query} setQuery={setQuery} filteredUsers={filteredUsers} workingId={workingId} run={run} openEditBroadcast={openEditBroadcast} deleteBroadcast={deleteBroadcast} estateId={isSuperAdmin ? estateId : ''} isSuperAdmin={isSuperAdmin} />}
          </div>
        </div>
      </div>

      {mobileNavOpen ? <div className="fixed inset-0 z-40 lg:hidden">
        <button type="button" aria-label="Close admin navigation" onClick={() => setMobileNavOpen(false)} className="absolute inset-0 bg-slate-950/60" />
        <aside className="relative flex h-full w-[min(86vw,20rem)] flex-col bg-[#111827] text-slate-300 shadow-2xl">
          <div className="flex items-center justify-between border-b border-white/10 px-5 py-6">
            <div className="flex items-center gap-3"><img src="/jirani-alert-logo.svg" alt="JiraniAlert logo" className="h-10 w-10 rounded-xl bg-white p-2" /><p className="font-black text-white">JIRANI<span className="text-red-400">ALERT</span></p></div>
            <button type="button" onClick={() => setMobileNavOpen(false)} aria-label="Close admin navigation" className="rounded-lg p-2 hover:bg-white/10"><X className="h-5 w-5" /></button>
          </div>
          <nav className="space-y-1 overflow-y-auto px-4 py-6">
            {navigation.map(([id, label, Icon, to]) => <Link key={id} to={adminRoute(to, isSuperAdmin ? estateId : '')} onClick={() => setMobileNavOpen(false)} className={`flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-semibold transition hover:-translate-y-0.5 hover:bg-white/10 hover:text-white ${section === id ? 'bg-white text-slate-900 shadow-sm' : ''}`}><Icon className={`h-[18px] w-[18px] ${section === id ? 'text-blue-600' : 'text-slate-500'}`} />{label}</Link>)}
          </nav>
        </aside>
      </div> : null}

      {broadcastOpen ? <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"><form onSubmit={saveBroadcast} className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl"><div className="flex justify-between"><div><h2 className="text-xl font-black">{broadcast.id ? 'Edit announcement' : 'New community announcement'}</h2><p className="mt-1 text-sm text-slate-500">Published announcements appear in the system-wide announcement bar.</p></div><button type="button" disabled={workingId === 'broadcast'} onClick={() => setBroadcastOpen(false)} aria-label="Close"><X /></button></div>{broadcastError ? <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{broadcastError}</div> : null}<label className="mt-6 block text-sm font-bold text-slate-700">Title<input required maxLength="160" value={broadcast.title} onChange={(event) => setBroadcast({ ...broadcast, title: event.target.value })} placeholder="Announcement title" className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-3 font-normal" /></label><label className="mt-3 block text-sm font-bold text-slate-700">Severity<select value={broadcast.severity} onChange={(event) => setBroadcast({ ...broadcast, severity: event.target.value })} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-3 font-normal"><option>Info</option><option>Warning</option><option>Urgent</option></select></label><label className="mt-3 block text-sm font-bold text-slate-700">Message<textarea required maxLength="4000" value={broadcast.message} onChange={(event) => setBroadcast({ ...broadcast, message: event.target.value })} placeholder="Message" rows="5" className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-3 font-normal" /></label><button disabled={workingId === 'broadcast'} className="mt-4 w-full rounded-xl bg-slate-900 px-4 py-3 font-bold text-white disabled:opacity-50">{workingId === 'broadcast' ? 'Saving...' : broadcast.id ? 'Save changes' : 'Publish announcement'}</button></form></div> : null}
      <LogoutConfirmModal open={logoutOpen} onCancel={() => setLogoutOpen(false)} onConfirm={signOut} busy={logoutBusy} />
    </main>
  )
}

function PageContent({ section, data, query, setQuery, filteredUsers, workingId, run, openEditBroadcast, deleteBroadcast, estateId, isSuperAdmin }) {
  const navigate = useNavigate()
  const stats = data?.stats || {}
  if (section === 'dashboard') return <><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><Card title="Registered residents" value={stats.totalResidents ?? 0} icon={Users} /><Card title="Responders" value={stats.totalResponders ?? 0} icon={ShieldCheck} tone="text-emerald-600" /><Card title="Active incidents" value={stats.activeIncidents ?? 0} icon={AlertTriangle} tone="text-red-600" /><Card title="Resolved incidents" value={stats.resolvedIncidents ?? 0} icon={Check} tone="text-emerald-600" /></div><section className="mt-6 grid gap-5 xl:grid-cols-2"><Panel title="Recent incidents" icon={ClipboardList}>{(data?.incidents || []).slice(0, 6).map((incident) => <Row key={incident.id} title={incident.title || incident.type || 'Incident'} detail={`${incident.location || 'Location unavailable'} · ${valueDate(incident.createdAt)}`} right={<Badge value={incident.status} />} />)}{!(data?.incidents || []).length ? <Empty text="No incidents are available for this estate." /> : null}</Panel><Panel title="Responder verification" icon={ShieldCheck}>{(data?.pendingResponders || []).map((responder) => <Row key={responder.id} title={responder.fullName || responder.email} detail={responder.email || 'Email unavailable'} right={<button type="button" disabled={workingId === responder.id} onClick={() => run(responder.id, () => reviewResponder(responder.id, 'approve'))} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Approve</button>} />)}{!(data?.pendingResponders || []).length ? <Empty text="No pending responder requests." /> : null}</Panel></section></>
  if (section === 'member-verification') return <MemberVerification data={data} query={query} setQuery={setQuery} workingId={workingId} run={run} estateId={estateId} />
  if (section === 'alert-moderation') return <AlertModeration data={data} query={query} setQuery={setQuery} workingId={workingId} run={run} />
  if (section === 'users') return <UsersPanel query={query} setQuery={setQuery} filteredUsers={filteredUsers} workingId={workingId} run={run} isSuperAdmin={isSuperAdmin} />
  if (section === 'responders') return <ResponderManagement data={data} query={query} setQuery={setQuery} workingId={workingId} run={run} />
  if (section === 'incidents' || section === 'map') return <Panel title={section === 'map' ? 'Incident locations and accessible list' : 'Incident reports'} icon={section === 'map' ? Map : AlertTriangle}><SearchInput value={query} onChange={setQuery} placeholder="Search incident, location, severity, or status" />{(data?.incidents || []).filter((item) => `${item.id} ${item.title} ${item.location} ${item.severity} ${item.status}`.toLowerCase().includes(query.toLowerCase())).map((incident) => <Row key={incident.id} title={incident.title || incident.type || incident.id} detail={`${incident.location || 'Location unavailable'} · ${valueDate(incident.createdAt)} · ${incident.assignedResponderEmail || 'Unassigned'}`} right={<div className="flex flex-wrap items-center justify-end gap-2"><Badge value={incident.status} /><select disabled={workingId === incident.id} value={incident.status || 'Pending'} onChange={(event) => run(incident.id, () => manageIncident(incident.id, 'status', { status: event.target.value }))} className="rounded-lg border border-slate-200 px-2 py-2 text-xs"><option>Pending</option><option>Under Review</option><option>Assigned</option><option>In Progress</option><option>Resolved</option><option>Cancelled</option></select><select disabled={workingId === incident.id} value={incident.assignedResponderId || ''} onChange={(event) => { if (event.target.value) void run(incident.id, () => manageIncident(incident.id, 'assign', { responderId: event.target.value })) }} className="rounded-lg border border-slate-200 px-2 py-2 text-xs"><option value="">Assign responder</option>{(data?.responders || []).filter((responder) => String(responder.accountStatus || '').toLowerCase() === 'active').map((responder) => <option key={responder.id} value={responder.id}>{responder.fullName || responder.email}</option>)}</select></div>} />)}{!(data?.incidents || []).length ? <Empty text="No real incident reports are available for this estate." /> : null}</Panel>
  if (section === 'announcements') return <Panel title="Published community announcements" icon={Megaphone}>{(data?.broadcasts || []).map((item) => <div key={item.id} className="flex items-start justify-between gap-4 border-b border-slate-100 py-4 last:border-b-0"><div className="min-w-0"><p className="font-bold text-slate-900">{item.title}</p><p className="mt-1 text-sm text-slate-500">{item.message}</p><p className="mt-2 text-xs text-slate-400">Published {valueDate(item.createdAt)}</p></div><div className="flex shrink-0 items-center gap-2"><Badge value={item.severity} /><button type="button" onClick={() => openEditBroadcast(item)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-50">Edit</button><button type="button" disabled={workingId === `remove-${item.id}`} onClick={() => deleteBroadcast(item)} className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-50 disabled:opacity-50">Remove</button></div></div>)}{!(data?.broadcasts || []).length ? <Empty text="No announcements have been published." /> : null}</Panel>
  if (section === 'analytics') return <><div className="flex flex-wrap justify-end gap-3"><button type="button" onClick={() => exportAnalytics(data)} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm hover:bg-slate-50"><Download className="h-4 w-4" />Export CSV</button></div><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><Card title="Total reports" value={(data?.incidents || []).length} icon={BarChart3} /><Card title="Pending responders" value={stats.pendingResponders ?? 0} icon={ShieldCheck} /><Card title="Active alerts" value={stats.activeAlerts ?? 0} icon={AlertTriangle} tone="text-red-600" /><Card title="Verified residents" value={stats.verifiedResidents ?? 0} icon={Users} /></div><Panel title="Data availability" icon={Activity}><p className="text-sm leading-6 text-slate-600">These figures are calculated from the estate-scoped records returned by the trusted backend. Export and refresh use the latest estate-scoped response; no fabricated trend data is shown.</p></Panel></>
  if (section === 'audit-logs') return <Panel title="Administrator audit trail" icon={FileClock}><SearchInput value={query} onChange={setQuery} placeholder="Search actions or record IDs" />{(data?.auditLogs || []).filter((item) => `${item.action} ${item.targetId} ${item.adminEmail}`.toLowerCase().includes(query.toLowerCase())).map((item) => <Row key={item.id} title={item.action} detail={`${item.adminEmail || item.adminId} · ${item.targetId || 'No target'} · ${valueDate(item.createdAt)}`} right={<Badge value="Recorded" />} />)}{!(data?.auditLogs || []).length ? <Empty text="No audit entries are available yet." /> : null}</Panel>
  if (section === 'settings') return <AdminSettings />
  if (section === 'support') return <SupportRequests data={data} query={query} setQuery={setQuery} />
  return <Panel title="Workspace" icon={Building2}><button type="button" onClick={() => navigate(adminRoute('/admin/dashboard', estateId))} className="font-bold text-blue-600">Return to overview</button></Panel>
}

function UsersPanel({ query, setQuery, filteredUsers, workingId, run, isSuperAdmin }) {
  const [confirmOpenId, setConfirmOpenId] = useState('')
  const [confirmCloseId, setConfirmCloseId] = useState('')
  const [confirmRoleId, setConfirmRoleId] = useState('')
  const [pendingRole, setPendingRole] = useState('')

  const accountStatusLabel = (status) => {
    const value = String(status || '').toLowerCase()
    if (value === 'active') return 'Open'
    if (value === 'suspended') return 'Closed'
    if (value === 'deactivated') return 'Deactivated'
    if (['pending', 'pending_admin_approval', 'pending_verification'].includes(value)) return 'Pending'
    if (value === 'rejected') return 'Rejected'
    return 'Unknown'
  }

  const accountStatusClass = (status) => {
    const value = String(status || '').toLowerCase()
    if (value === 'active') return 'bg-emerald-100 text-emerald-700'
    if (['suspended', 'deactivated', 'rejected'].includes(value)) return 'bg-red-100 text-red-700'
    if (['pending', 'pending_admin_approval', 'pending_verification'].includes(value)) return 'bg-amber-100 text-amber-700'
    return 'bg-slate-100 text-slate-600'
  }

  const closeAccount = async (user) => {
    setConfirmCloseId('')
    const reason = window.prompt('Reason for closing this account (optional):', '')
    await run(user.id, () => manageUser(user.id, 'suspend', { reason: reason || 'Closed by administrator' }))
  }

  const openAccount = async (user) => {
    setConfirmOpenId('')
    await run(user.id, () => manageUser(user.id, 'reactivate', {}))
  }

  const changeRole = async (user, nextRole) => {
    setConfirmRoleId('')
    setPendingRole('')
    await run(user.id, () => manageUser(user.id, 'role', { role: nextRole }))
  }

  const reviewLocalAdminRequest = async (user, decision) => {
    const message = decision === 'approve'
      ? `Approve ${user.fullName || user.email} as a Local Admin for this estate?`
      : `Reject ${user.fullName || user.email}'s Local Admin request?`
    if (!window.confirm(message)) return

    await run(user.id, () => reviewSuperAdminApplication(user.id, decision))
  }

  return (
    <Panel title="Users in assigned estate" icon={UserCog}>
      <SearchInput value={query} onChange={setQuery} placeholder="Search name, email, or role" />
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">User</th>
              <th className="px-4 py-3">Role</th>
              <th className="px-4 py-3">Registered</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Account controls</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredUsers.map((user) => {
              const deactivated = String(user.accountStatus || '').toLowerCase() === 'deactivated'
              const suspended = String(user.accountStatus || '').toLowerCase() === 'suspended'
              const role = user.role || user.accountType || 'resident'
              const isSelf = user.id === getCurrentUser()?.uid
              const busy = workingId === user.id
              const pendingLocalAdminRequest = user.localAdminRequestStatus === 'pending' && user.requestedRole === 'admin'
              const cannotManageAdmin = !isSuperAdmin && normalizeAccountRole(role) === 'admin'
              return (
                <tr key={user.id} className="group">
                  <td className="px-4 py-4">
                    <p className="font-bold text-slate-900">{user.fullName || user.displayName || 'Unnamed user'}</p>
                    <p className="text-xs text-slate-500">{user.email || 'Email unavailable'}</p>
                  </td>
                  <td className="px-4 py-4">
                    <select
                      aria-label={`Role for ${user.fullName || user.email || user.id}`}
                      value={role}
                      disabled={busy || isSelf || cannotManageAdmin || pendingLocalAdminRequest || confirmRoleId === user.id}
                      onChange={(event) => {
                        setConfirmRoleId(user.id)
                        setPendingRole(event.target.value)
                      }}
                      className="max-w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm capitalize disabled:opacity-50"
                    >
                      <option value="resident">Resident</option>
                      <option value="responder">Responder</option>
                      <option value="admin" disabled={!isSuperAdmin}>Admin</option>
                    </select>
                    {pendingLocalAdminRequest ? (
                      <div className="mt-2 max-w-64 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
                        <p className="font-bold">Local Admin request pending</p>
                        {isSuperAdmin ? <div className="mt-2 flex flex-wrap gap-2">
                          {user.emailVerified === true && String(user.accountStatus || '').toLowerCase() === 'active' ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => reviewLocalAdminRequest(user, 'approve')}
                              className="rounded-md bg-emerald-600 px-2.5 py-1.5 font-bold text-white disabled:opacity-50"
                            >
                              Approve
                            </button>
                          ) : <p className="self-center">Email verification is required before approval.</p>}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => reviewLocalAdminRequest(user, 'reject')}
                            className="rounded-md border border-red-200 bg-white px-2.5 py-1.5 font-bold text-red-700 disabled:opacity-50"
                          >
                            Reject
                          </button>
                        </div> : <p className="mt-2">Awaiting superadmin review.</p>}
                      </div>
                    ) : null}
                    {confirmRoleId === user.id && (
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          onClick={() => changeRole({ ...user, id: user.id }, pendingRole || role)}
                          disabled={busy}
                          className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50 hover:bg-emerald-700"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => { setConfirmRoleId(''); setPendingRole('') }}
                          className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-4 text-slate-500">{valueDate(user.createdAt)}</td>
                  <td className="px-4 py-4">
                    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold capitalize ${accountStatusClass(user.accountStatus)}`}>
                      {accountStatusLabel(user.accountStatus)}
                    </span>
                  </td>
                  <td className="px-4 py-4">
                    {deactivated ? (
                      <button
                        type="button"
                        disabled={busy || isSelf || cannotManageAdmin || confirmOpenId === user.id}
                        onClick={() => setConfirmOpenId(user.id)}
                        className={`font-bold disabled:opacity-50 text-emerald-700 ${busy ? 'cursor-not-allowed' : ''}`}
                      >
                        {busy ? 'Opening...' : 'Open account'}
                      </button>
                    ) : suspended ? (
                      <button
                        type="button"
                        disabled={busy || isSelf || cannotManageAdmin || confirmOpenId === user.id}
                        onClick={() => setConfirmOpenId(user.id)}
                        className={`font-bold disabled:opacity-50 text-emerald-700 ${busy ? 'cursor-not-allowed' : ''}`}
                      >
                        {busy ? 'Opening...' : 'Open account'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy || isSelf || cannotManageAdmin || confirmCloseId === user.id}
                        onClick={() => setConfirmCloseId(user.id)}
                        className={`font-bold disabled:opacity-50 text-red-600 ${busy ? 'cursor-not-allowed' : ''}`}
                      >
                        {busy ? 'Closing...' : 'Close account'}
                      </button>
                    )}
                    {confirmOpenId === user.id && (
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          onClick={() => openAccount({ ...user, id: user.id })}
                          disabled={busy || isSelf || cannotManageAdmin}
                          className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50 hover:bg-emerald-700"
                        >
                          Confirm open
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmOpenId('')}
                          className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                    {confirmCloseId === user.id && (
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          onClick={() => closeAccount({ ...user, id: user.id })}
                          disabled={busy || isSelf || cannotManageAdmin}
                          className="flex-1 rounded-lg bg-red-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50 hover:bg-red-700"
                        >
                          Confirm close
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmCloseId('')}
                          className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!filteredUsers.length ? <Empty text="No users match this search." /> : null}
      </div>
    </Panel>
  )
}

function SupportRequests({ data, query, setQuery }) {
  const requests = data?.supportRequests || []
  const normalizedQuery = query.trim().toLowerCase()
  const visible = requests.filter((request) =>
    !normalizedQuery || `${request.id} ${request.fullName} ${request.email} ${request.category} ${request.issue}`.toLowerCase().includes(normalizedQuery))

  return (
    <Panel title="Support requests" icon={Bell}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="w-full sm:max-w-md"><SearchInput value={query} onChange={setQuery} placeholder="Search ticket, guest, category, or message" /></div>
        <p className="text-sm text-slate-500">{visible.length} of {requests.length} request{requests.length === 1 ? '' : 's'}</p>
      </div>
      <div className="mt-5 overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[980px] text-left text-sm">
          <thead className="bg-slate-900 text-xs uppercase tracking-wide text-slate-300">
            <tr>{['Ticket / guest', 'Category / priority', 'Request details', 'Received', 'Email status', 'Contact'].map((label) => <th key={label} className="px-4 py-3">{label}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {visible.map((request) => {
              const ticketCode = `SUP-${String(request.id).slice(0, 8).toUpperCase()}`
              const delivery = request.emailDelivery || {}
              const mailSubject = encodeURIComponent(`Re: ${ticketCode} - JiraniAlert Support`)
              const guestEmail = String(request.email || '').trim()
              return (
                <tr key={request.id} className="align-top hover:bg-slate-50">
                  <td className="px-4 py-4">
                    <p className="font-mono text-xs font-bold text-slate-700">{ticketCode}</p>
                    <p className="mt-2 font-bold text-slate-900">{request.fullName || 'Guest'}</p>
                    <p className="text-xs text-slate-500">{guestEmail || 'Email unavailable'}</p>
                  </td>
                  <td className="px-4 py-4">
                    <p className="font-semibold text-slate-700">{request.category || 'Other'}</p>
                    <div className="mt-2"><Badge value={request.priority || 'Normal'} /></div>
                  </td>
                  <td className="max-w-[360px] px-4 py-4">
                    <details>
                      <summary className="cursor-pointer font-semibold text-blue-700">Read request</summary>
                      <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-slate-600">{request.issue || 'No description provided.'}</p>
                    </details>
                  </td>
                  <td className="whitespace-nowrap px-4 py-4 text-xs text-slate-500">{valueDate(request.createdAt)}</td>
                  <td className="px-4 py-4 text-xs text-slate-600">
                    <p>Guest: {delivery.requesterConfirmation?.status || 'pending'}</p>
                    <p className="mt-1">Admin: {delivery.adminNotification?.status || 'pending'}</p>
                  </td>
                  <td className="px-4 py-4">
                    {guestEmail ? <a href={`mailto:${encodeURIComponent(guestEmail)}?subject=${mailSubject}`} className="inline-flex whitespace-nowrap rounded-lg bg-red-600 px-3 py-2 text-xs font-bold text-white hover:bg-red-700">Email guest</a> : <span className="text-xs text-slate-400">No email address</span>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!visible.length ? <Empty text={requests.length ? 'No support requests match your search.' : 'No guest support requests have been submitted yet.'} /> : null}
      </div>
      <p className="mt-3 text-xs leading-5 text-slate-500">Showing the latest 200 support requests from the trusted backend. Use “Email guest” to reply from your configured email application.</p>
    </Panel>
  )
}

const responderCategoryOptions = [
  'Police',
  'Firefighters',
  'Ambulance and Medical Response',
  'Paramedics',
  'Search and Rescue',
  'Disaster Response',
  'Security Services',
  'Other Emergency Responders',
]

function responderVerificationStatus(responder) {
  const status = String(responder.verificationStatus || '').trim().toLowerCase()
  if (status === 'approved') return 'Verified'
  if (status === 'verified') return 'Verified'
  if (status === 'rejected') return 'Rejected'
  if (status === 'additional_documents_requested') return 'Additional documents requested'
  if (['pending', 'pending_admin_approval', 'pending_verification'].includes(status)) return 'Pending'
  const accountStatus = String(responder.accountStatus || '').toLowerCase()
  if (['pending', 'pending_admin_approval', 'pending_verification'].includes(accountStatus)) return 'Pending'
  if (accountStatus === 'rejected') return 'Rejected'
  if (accountStatus === 'active') return 'Verified'
  return 'Not submitted'
}

function responderDocuments(responder) {
  const raw = responder.verificationDocuments || responder.credentialDocuments || responder.documents || responder.credentials || responder.evidenceReferences
  const items = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : raw && typeof raw === 'object' ? Object.entries(raw).map(([name, value]) => typeof value === 'string' ? { name, url: value } : { name, ...(value || {}) }) : []
  return items.map((item, index) => {
    if (typeof item === 'string') return { name: `Document ${index + 1}`, url: item }
    return {
      name: item.name || item.label || item.fileName || item.title || `Document ${index + 1}`,
      url: item.url || item.downloadURL || item.downloadUrl || item.fileUrl || '',
      type: item.type || item.mimeType || '',
      createdAt: item.createdAt || item.uploadedAt || '',
    }
  })
}

function responderIncidents(responder, incidents) {
  return incidents.filter((incident) => incident.assignedResponderId === responder.id
    || (Array.isArray(incident.rejectedBy) && incident.rejectedBy.includes(responder.id))
    || (Array.isArray(incident.timeline) && incident.timeline.some((event) => event.responderId === responder.id)))
}

function responderActivityCounts(responderId, incidents) {
  return incidents.reduce((counts, incident) => {
    const status = String(incident.status || incident.assignmentStatus || '').toLowerCase()
    const timeline = Array.isArray(incident.timeline) ? incident.timeline : []
    const responderTimeline = timeline.filter((event) => event.responderId === responderId)
    if ((incident.assignedResponderId === responderId && incident.acceptedAt)
      || responderTimeline.some((event) => String(event.type || '').toLowerCase() === 'accepted')) counts.accepted += 1
    if (incident.assignedResponderId === responderId && (incident.completedAt || ['completed', 'resolved', 'closed'].includes(status))) counts.completed += 1
    if ((Array.isArray(incident.rejectedBy) && incident.rejectedBy.includes(responderId))
      || responderTimeline.some((event) => ['rejected', 'declined'].includes(String(event.type || '').toLowerCase()))) counts.declined += 1
    if (incident.assignedResponderId === responderId && !['completed', 'resolved', 'closed', 'cancelled', 'dismissed'].includes(status)) counts.current += 1
    return counts
  }, { assigned: incidents.filter((incident) => incident.assignedResponderId === responderId).length, accepted: 0, completed: 0, declined: 0, current: 0 })
}

function responderFieldValue(value) {
  if (value == null || value === '') return '—'
  if (value?.toDate) return valueDate(value)
  if (Array.isArray(value)) return value.map((item) => typeof item === 'string' ? item : JSON.stringify(item)).join(', ')
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function ResponderManagement({ data, query, setQuery, workingId, run }) {
  const responders = data?.responders || []
  const incidents = data?.incidents || []
  const responderAuditLogs = data?.auditLogs || []
  const [category, setCategory] = useState('All')
  const [county, setCounty] = useState('All')
  const [verification, setVerification] = useState('All')
  const [account, setAccount] = useState('All')
  const [availability, setAvailability] = useState('All')
  const [page, setPage] = useState(1)
  const [selectedId, setSelectedId] = useState('')
  const [decision, setDecision] = useState(null)
  const [reason, setReason] = useState('')
  const [editing, setEditing] = useState(false)
  const [editValues, setEditValues] = useState({})
  const [toast, setToast] = useState(null)
  const pageSize = 10
  const selected = responders.find((responder) => responder.id === selectedId)
  const categories = [...new Set(responders.flatMap((item) => [
    item.responderCategory,
    item.specialization,
    ...(Array.isArray(item.responderCategories) ? item.responderCategories : []),
  ]).filter(Boolean))]
  const counties = [...new Set(responders.map((item) => item.county).filter(Boolean))]
  const accountStatuses = [...new Set(responders.map((item) => item.accountStatus).filter(Boolean))]
  const organizations = responders.reduce((result, responder) => {
    const name = responder.organizationName || responder.organization || responder.agency || responder.station
    if (name) result[name] = (result[name] || 0) + 1
    return result
  }, {})

  const verifiedCount = responders.filter((item) => responderVerificationStatus(item) === 'Verified').length
  const pendingCount = responders.filter((item) => ['Pending', 'Additional documents requested'].includes(responderVerificationStatus(item))).length
  const activeCount = responders.filter((item) => String(item.accountStatus || '').toLowerCase() === 'active').length
  const suspendedCount = responders.filter((item) => String(item.accountStatus || '').toLowerCase() === 'suspended').length
  const availableCount = responders.filter((item) => ['online', 'available'].includes(String(item.availability || '').toLowerCase())
    && !item.activeAssignmentId && !item.currentAssignment).length

  const visible = responders.filter((responder) => {
    const searchText = [
      responder.id, responder.fullName, responder.displayName, responder.email, responder.phoneNumber, responder.phone,
      responder.organizationName, responder.organization, responder.agency, responder.station,
      responder.responderCategory, responder.specialization, ...(Array.isArray(responder.responderCategories) ? responder.responderCategories : []), responder.county, responder.operationalLocation,
    ].join(' ').toLowerCase()
    const accountStatus = String(responder.accountStatus || 'unknown').toLowerCase()
    const responderAvailability = ['online', 'available'].includes(String(responder.availability || '').toLowerCase())
      && !responder.activeAssignmentId && !responder.currentAssignment ? 'available' : 'unavailable'
    return (!query.trim() || searchText.includes(query.trim().toLowerCase()))
      && (category === 'All' || (responder.responderCategory || responder.specialization || responder.responderCategories?.[0]) === category)
      && (county === 'All' || responder.county === county)
      && (verification === 'All' || responderVerificationStatus(responder) === verification)
      && (account === 'All' || accountStatus === account.toLowerCase())
      && (availability === 'All' || responderAvailability === availability.toLowerCase())
  })
  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize))
  const currentPage = Math.min(page, pageCount)
  const pageItems = visible.slice((currentPage - 1) * pageSize, currentPage * pageSize)
  const updateFilter = (setter, value) => {
    setPage(1)
    setter(value)
  }

  useEffect(() => {
    if (!toast) return undefined
    const timer = window.setTimeout(() => setToast(null), 4200)
    return () => window.clearTimeout(timer)
  }, [toast])

  const openEdit = () => {
    setEditValues({
      firstName: selected.firstName || '',
      lastName: selected.lastName || '',
      fullName: selected.fullName || selected.displayName || '',
      phoneNumber: selected.phoneNumber || selected.phone || '',
      organizationName: selected.organizationName || selected.organization || '',
      station: selected.station || '',
      county: selected.county || '',
      operationalLocation: selected.operationalLocation || '',
      responderCategory: selected.responderCategory || selected.specialization || '',
      badgeNumber: selected.badgeNumber || '',
      licenseNumber: selected.licenseNumber || '',
    })
    setEditing(true)
    setDecision(null)
  }

  const requestAction = (action) => {
    setReason('')
    setDecision(action)
    setEditing(false)
  }

  const confirmAction = async (event) => {
    event.preventDefault()
    if (!selected || (['reject', 'request_documents'].includes(decision) && reason.trim().length < 5)) return
    const actionReason = decision === 'suspend' ? reason.trim() || 'Suspended by administrator' : reason.trim()
    const errorMessage = await run(selected.id, () => reviewResponder(selected.id, decision, actionReason))
    if (errorMessage) {
      setToast({ tone: 'error', message: errorMessage })
      return
    }
    setToast({ tone: 'success', message: 'Responder record updated successfully.' })
    setDecision(null)
    setReason('')
  }

  const saveProfile = async (event) => {
    event.preventDefault()
    if (!selected) return
    if (editValues.phoneNumber && !/^[+()\d\s-]{7,24}$/.test(editValues.phoneNumber.trim())) {
      setToast({ tone: 'error', message: 'Enter a valid phone number.' })
      return
    }
    const profile = {
      firstName: editValues.firstName.trim(),
      lastName: editValues.lastName.trim(),
      fullName: editValues.fullName.trim(),
      displayName: editValues.fullName.trim(),
      phoneNumber: editValues.phoneNumber.trim(),
      organizationName: editValues.organizationName.trim(),
      station: editValues.station.trim(),
      county: editValues.county.trim(),
      operationalLocation: editValues.operationalLocation.trim(),
      responderCategory: editValues.responderCategory.trim(),
      badgeNumber: editValues.badgeNumber.trim(),
      licenseNumber: editValues.licenseNumber.trim(),
    }
    const errorMessage = await run(selected.id, () => reviewResponder(selected.id, 'update_profile', '', profile))
    if (errorMessage) {
      setToast({ tone: 'error', message: errorMessage })
      return
    }
    setEditing(false)
    setToast({ tone: 'success', message: 'Responder information saved.' })
  }

  const filterClass = 'min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-red-500'
  if (!data) return <Panel title="Responder directory" icon={ShieldCheck}><Empty text="Responder data is unavailable. Check the load error above and retry." /></Panel>

  return (
    <div className="space-y-6">
      {toast ? <div role="status" className={`fixed bottom-5 right-5 z-[110] max-w-sm rounded-xl border px-4 py-3 text-sm font-bold shadow-xl ${toast.tone === 'error' ? 'border-red-200 bg-white text-red-700' : 'border-emerald-200 bg-white text-emerald-700'}`}>{toast.message}</div> : null}
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {[
          ['Total Responders', responders.length, Users],
          ['Verified Responders', verifiedCount, ShieldCheck],
          ['Pending Verification', pendingCount, FileClock],
          ['Active Responders', activeCount, Activity],
          ['Suspended Responders', suspendedCount, X],
          ['Available Responders', availableCount, Check],
        ].map(([label, value, Icon]) => (
          <div key={label} className="rounded-2xl border border-slate-800 bg-slate-900 p-4 text-white shadow-sm sm:p-5">
            <div className="flex items-center justify-between"><p className="text-sm font-semibold text-slate-300">{label}</p><span className="rounded-xl bg-red-500/15 p-2 text-red-300"><Icon className="h-5 w-5" /></span></div>
            <p className="mt-4 text-3xl font-black tracking-tight">{value}</p>
          </div>
        ))}
      </section>

      <Panel title="Responder directory" icon={ShieldCheck}>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-6">
          <div className="md:col-span-2"><SearchInput value={query} onChange={(value) => updateFilter(setQuery, value)} placeholder="Search name, email, phone, ID, organization..." /></div>
          <select aria-label="Filter by category" value={category} onChange={(event) => updateFilter(setCategory, event.target.value)} className={filterClass}><option>All</option>{[...new Set([...responderCategoryOptions, ...categories])].map((item) => <option key={item}>{item}</option>)}</select>
          <select aria-label="Filter by county" value={county} onChange={(event) => updateFilter(setCounty, event.target.value)} className={filterClass}><option>All</option>{counties.map((item) => <option key={item}>{item}</option>)}</select>
          <select aria-label="Filter by verification status" value={verification} onChange={(event) => updateFilter(setVerification, event.target.value)} className={filterClass}><option>All</option><option>Verified</option><option>Pending</option><option>Rejected</option><option>Additional documents requested</option><option>Not submitted</option></select>
          <select aria-label="Filter by account status" value={account} onChange={(event) => updateFilter(setAccount, event.target.value)} className={filterClass}><option>All</option>{accountStatuses.map((item) => <option key={item}>{item}</option>)}</select>
          <select aria-label="Filter by availability" value={availability} onChange={(event) => updateFilter(setAvailability, event.target.value)} className={filterClass}><option>All</option><option>Available</option><option>Unavailable</option></select>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500"><span>{visible.length} responder{visible.length === 1 ? '' : 's'} found</span><span>Page {currentPage} of {pageCount}</span></div>
        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[1580px] text-left text-sm">
            <thead className="bg-slate-900 text-xs uppercase tracking-wide text-slate-300"><tr>{['Responder', 'Email', 'Phone', 'Responder ID', 'Organization / station', 'Category', 'County', 'Verification', 'Account', 'Availability', 'Registered', 'Actions'].map((label) => <th key={label} className="px-3 py-3">{label}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {pageItems.map((responder) => {
                const name = responder.fullName || responder.displayName || 'Unnamed responder'
                const isAvailable = ['online', 'available'].includes(String(responder.availability || '').toLowerCase()) && !responder.activeAssignmentId && !responder.currentAssignment
                return <tr key={responder.id} className="hover:bg-slate-50">
                  <td className="px-3 py-3"><button type="button" onClick={() => { setSelectedId(responder.id); setEditing(false); setDecision(null) }} className="flex min-w-[185px] items-center gap-3 text-left"><span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-slate-100 text-sm font-black text-slate-600">{responder.profileImageUrl ? <img src={responder.profileImageUrl} alt="" className="h-full w-full object-cover" /> : name.slice(0, 1).toUpperCase()}</span><span className="min-w-0 truncate font-bold text-slate-900">{name}</span></button></td>
                  <td className="px-3 py-3 text-slate-600">{responder.email || '—'}</td>
                  <td className="px-3 py-3 text-slate-600">{responder.phoneNumber || responder.phone || '—'}</td>
                  <td className="px-3 py-3 font-mono text-xs text-slate-600">{responder.id}</td>
                  <td className="px-3 py-3 text-slate-600">{responder.organizationName || responder.organization || responder.agency || '—'}{responder.station ? <span className="block text-xs text-slate-400">{responder.station}</span> : null}</td>
                  <td className="px-3 py-3 text-slate-600">{responder.responderCategory || responder.specialization || responder.responderCategories?.join(', ') || '—'}</td>
                  <td className="px-3 py-3 text-slate-600">{responder.county || '—'}</td>
                  <td className="px-3 py-3"><Badge value={responderVerificationStatus(responder)} /></td>
                  <td className="px-3 py-3"><Badge value={responder.accountStatus || 'Unknown'} /></td>
                  <td className="px-3 py-3"><Badge value={isAvailable ? 'Available' : responder.availability || 'Unavailable'} /></td>
                  <td className="px-3 py-3 whitespace-nowrap text-xs text-slate-500">{valueDate(responder.createdAt)}</td>
                  <td className="px-3 py-3"><button type="button" onClick={() => { setSelectedId(responder.id); setEditing(false); setDecision(null) }} className="rounded-lg border border-red-200 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-50">View profile</button></td>
                </tr>
              })}
            </tbody>
          </table>
          {!pageItems.length ? <Empty text={responders.length ? 'No responders match these search and filter criteria.' : 'No responders are registered in this estate.'} /> : null}
        </div>
        <div className="mt-4 flex items-center justify-end gap-2">
          <button type="button" disabled={currentPage <= 1} onClick={() => setPage(Math.max(1, currentPage - 1))} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold text-slate-700 disabled:opacity-40">Previous</button>
          <button type="button" disabled={currentPage >= pageCount} onClick={() => setPage(Math.min(pageCount, currentPage + 1))} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold text-slate-700 disabled:opacity-40">Next</button>
        </div>
      </Panel>

      <Panel title="Organizations and operational locations" icon={Building2}>
        {Object.keys(organizations).length ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{Object.entries(organizations).sort(([a], [b]) => a.localeCompare(b)).map(([name, count]) => {
          const members = responders.filter((item) => (item.organizationName || item.organization || item.agency || item.station) === name)
          const locations = [...new Set(members.flatMap((item) => [item.station, item.operationalLocation, item.county].filter(Boolean)))]
          return <div key={name} className="rounded-xl border border-slate-200 p-4"><div className="flex items-start justify-between gap-3"><div><p className="font-bold text-slate-900">{name}</p><p className="mt-1 text-xs text-slate-500">{locations.join(' · ') || 'No location details provided'}</p></div><span className="rounded-full bg-red-50 px-2.5 py-1 text-xs font-black text-red-700">{count} responder{count === 1 ? '' : 's'}</span></div></div>
        })}</div> : <Empty text="Organization information has not been provided for registered responders." />}
      </Panel>

      {selected ? <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/70 p-3 sm:p-5" role="dialog" aria-modal="true" aria-label="Responder profile">
        <div className="max-h-[94vh] w-full max-w-5xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 text-white shadow-2xl">
          <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-white/10 bg-slate-900 px-5 py-4 sm:px-7">
            <div className="flex min-w-0 items-center gap-3"><span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-slate-800 font-black text-slate-300">{selected.profileImageUrl ? <img src={selected.profileImageUrl} alt="" className="h-full w-full object-cover" /> : (selected.fullName || selected.displayName || 'R').slice(0, 1).toUpperCase()}</span><div className="min-w-0"><p className="text-xs font-bold uppercase tracking-[.18em] text-red-300">Responder profile</p><h2 className="truncate text-xl font-black">{selected.fullName || selected.displayName || selected.email || 'Responder'}</h2><p className="truncate text-sm text-slate-400">{selected.email || 'Email unavailable'} · ID {selected.id}</p></div></div>
            <button type="button" onClick={() => { setSelectedId(''); setEditing(false); setDecision(null) }} aria-label="Close responder profile" className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white"><X className="h-5 w-5" /></button>
          </div>
          {editing ? <form onSubmit={saveProfile} className="p-5 sm:p-7">
            <h3 className="text-lg font-black">Edit responder information</h3>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[
                ['firstName', 'First name'], ['lastName', 'Last name'], ['fullName', 'Full name'],
                ['phoneNumber', 'Phone number'], ['organizationName', 'Organization'], ['station', 'Station'],
                ['county', 'County'], ['operationalLocation', 'Operational location'], ['responderCategory', 'Responder category'],
                ['badgeNumber', 'Badge number'], ['licenseNumber', 'License number'],
              ].map(([key, label]) => <label key={key} className="text-xs font-bold text-slate-300">{label}<input value={editValues[key] || ''} onChange={(event) => setEditValues((value) => ({ ...value, [key]: event.target.value }))} maxLength={key === 'operationalLocation' ? 240 : 200} className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm font-normal text-white outline-none focus:border-red-400" /></label>)}
            </div>
            <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setEditing(false)} className="rounded-lg border border-slate-600 px-4 py-2 text-sm font-bold text-slate-200">Cancel</button><button type="submit" disabled={workingId === selected.id} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{workingId === selected.id ? 'Saving...' : 'Save information'}</button></div>
          </form> : decision ? <form onSubmit={confirmAction} className="p-5 sm:p-7">
            <h3 className="text-lg font-black">{({ approve: 'Approve responder verification?', reject: 'Reject verification?', request_documents: 'Request additional documents?', activate: 'Activate this account?', suspend: 'Suspend this account?', reactivate: 'Restore this account?' })[decision]}</h3>
            <p className="mt-2 text-sm text-slate-400">Verification status and account status are managed separately. This action will be recorded in the administrator audit log.</p>
            {['reject', 'request_documents', 'suspend'].includes(decision) ? <label className="mt-4 block text-sm font-bold text-slate-200">{decision === 'reject' ? 'Rejection reason' : decision === 'request_documents' ? 'Documents needed' : 'Suspension reason'}<textarea value={reason} onChange={(event) => setReason(event.target.value)} required={decision !== 'suspend'} minLength={decision === 'suspend' ? undefined : 5} maxLength={500} rows="4" className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-3 text-sm font-normal text-white outline-none focus:border-red-400" placeholder="Provide a clear reason" /></label> : null}
            <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setDecision(null)} className="rounded-lg border border-slate-600 px-4 py-2 text-sm font-bold text-slate-200">Cancel</button><button type="submit" disabled={workingId === selected.id || (['reject', 'request_documents'].includes(decision) && reason.trim().length < 5)} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{workingId === selected.id ? 'Saving...' : 'Confirm action'}</button></div>
          </form> : <div className="space-y-6 p-5 sm:p-7">
            <div className="flex flex-wrap gap-2"><Badge value={responderVerificationStatus(selected)} /><Badge value={selected.accountStatus || 'Unknown'} /><Badge value={selected.availability || 'Unavailable'} /></div>
            <div className="grid gap-5 lg:grid-cols-2">
              <section className="rounded-xl border border-white/10 bg-slate-950/50 p-4"><h3 className="font-black">Contact and organization</h3><div className="mt-3 grid gap-3 sm:grid-cols-2"><DarkDetail label="Email" value={selected.email} /><DarkDetail label="Phone" value={selected.phoneNumber || selected.phone} /><DarkDetail label="Organization" value={selected.organizationName || selected.organization || selected.agency} /><DarkDetail label="Station" value={selected.station} /><DarkDetail label="Category" value={selected.responderCategory || selected.specialization || selected.responderCategories?.join(', ')} /><DarkDetail label="County" value={selected.county} /><DarkDetail label="Operational location" value={selected.operationalLocation} /><DarkDetail label="Registration date" value={valueDate(selected.createdAt)} /><DarkDetail label="Account status" value={selected.accountStatus} /><DarkDetail label="Verification status" value={responderVerificationStatus(selected)} /></div></section>
              <section className="rounded-xl border border-white/10 bg-slate-950/50 p-4"><h3 className="font-black">Verification documents</h3>{responderDocuments(selected).length ? <ul className="mt-3 space-y-2">{responderDocuments(selected).map((item, index) => {
                let safeUrl = ''
                try { const parsed = new URL(item.url); if (['http:', 'https:'].includes(parsed.protocol)) safeUrl = parsed.href } catch { safeUrl = '' }
                return <li key={`${item.name}-${index}`} className="rounded-lg border border-white/10 px-3 py-2.5"><p className="font-semibold">{safeUrl ? <a href={safeUrl} target="_blank" rel="noreferrer" className="text-red-300 underline">{item.name}</a> : item.name}</p><p className="mt-1 text-xs text-slate-400">{item.type || 'Submitted credential'}{item.createdAt ? ` · ${valueDate(item.createdAt)}` : ''}</p>{!safeUrl && item.url ? <p className="mt-1 break-all text-xs text-slate-500">Private reference: {item.url}</p> : null}</li>
              })}</ul> : <p className="mt-3 text-sm text-slate-400">No verification documents are stored on this responder profile.</p>}{selected.rejectionReason ? <p className="mt-3 rounded-lg border border-red-900/70 bg-red-950/40 p-3 text-sm text-red-200"><strong>Rejection reason:</strong> {selected.rejectionReason}</p> : null}{selected.additionalDocumentsRequest ? <p className="mt-3 rounded-lg border border-amber-900/70 bg-amber-950/30 p-3 text-sm text-amber-200"><strong>Documents requested:</strong> {selected.additionalDocumentsRequest}</p> : null}</section>
            </div>
            <section className="rounded-xl border border-white/10 bg-slate-950/50 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-black">Responder activity</h3><p className="mt-1 text-xs text-slate-400">Calculated from estate incident records and their recorded timelines.</p></div><div className="flex flex-wrap gap-3 text-xs text-slate-300">            {Object.entries(responderActivityCounts(selected.id, responderIncidents(selected, incidents))).map(([label, count]) => <span key={label}><strong className="text-white">{count}</strong> {label}</span>)}</div></div>
              {responderIncidents(selected, incidents).length ? <div className="mt-4 space-y-3">{responderIncidents(selected, incidents).slice(0, 12).map((incident) => <div key={incident.id} className="rounded-lg border border-white/10 px-3 py-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-bold">{incident.title || incident.type || 'Incident'}</p><p className="mt-1 text-xs text-slate-400">{incident.location || 'Location unavailable'} · {valueDate(incident.createdAt)}</p></div><Badge value={incident.status || incident.assignmentStatus} /></div>{Array.isArray(incident.timeline) && incident.timeline.filter((event) => event.responderId === selected.id).length ? <ul className="mt-3 space-y-1 border-l border-slate-700 pl-3">{incident.timeline.filter((event) => event.responderId === selected.id).map((event, index) => <li key={`${event.createdAt}-${index}`} className="text-xs text-slate-400">{event.label || event.type || 'Activity'} · {valueDate(event.createdAt)}</li>)}</ul> : null}</div>)}</div> : <p className="mt-4 text-sm text-slate-400">No incident activity is recorded for this responder.</p>}
            </section>
            <section className="rounded-xl border border-white/10 bg-slate-950/50 p-4"><h3 className="font-black">Administrative history</h3>{responderAuditLogs.filter((item) => item.targetId === selected.id && String(item.action || '').startsWith('responder_')).length ? <ul className="mt-3 space-y-2">{responderAuditLogs.filter((item) => item.targetId === selected.id && String(item.action || '').startsWith('responder_')).map((item) => <li key={item.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-white/10 px-3 py-2.5"><div><p className="font-semibold">{String(item.action).replace('responder_', '').replace(/_/g, ' ')}</p><p className="mt-1 text-xs text-slate-400">{item.adminEmail || item.adminId}{item.metadata?.reason ? ` · ${item.metadata.reason}` : ''}</p></div><span className="text-xs text-slate-500">{valueDate(item.createdAt)}</span></li>)}</ul> : <p className="mt-3 text-sm text-slate-400">No administrator review history is recorded for this responder.</p>}</section>
            <section><h3 className="font-black">Additional profile information</h3><div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(selected).filter(([key, value]) => !['id', 'verificationDocuments', 'credentialDocuments', 'documents', 'credentials', 'evidenceReferences', 'timeline'].includes(key) && value != null).map(([key, value]) => <DarkDetail key={key} label={key.replace(/([A-Z])/g, ' $1').replace(/^./, (letter) => letter.toUpperCase())} value={responderFieldValue(value)} />)}</div></section>
            <div className="flex flex-wrap gap-2 border-t border-white/10 pt-5">
              <button type="button" onClick={openEdit} className="rounded-lg border border-slate-600 px-3 py-2 text-sm font-bold text-slate-100 hover:bg-white/5">Edit information</button>
              {!['Verified', 'Rejected'].includes(responderVerificationStatus(selected)) ? <button type="button" onClick={() => requestAction('approve')} className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white">Approve verification</button> : null}
              {responderVerificationStatus(selected) !== 'Rejected' ? <button type="button" onClick={() => requestAction('reject')} className="rounded-lg border border-red-800 px-3 py-2 text-sm font-bold text-red-300">Reject verification</button> : null}
              <button type="button" onClick={() => requestAction('request_documents')} className="rounded-lg border border-amber-700 px-3 py-2 text-sm font-bold text-amber-200">Request documents</button>
              {String(selected.accountStatus || '').toLowerCase() === 'suspended'
                ? <button type="button" onClick={() => requestAction('reactivate')} className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white">Restore account</button>
                : String(selected.accountStatus || '').toLowerCase() === 'active'
                  ? <button type="button" onClick={() => requestAction('suspend')} className="rounded-lg bg-red-700 px-3 py-2 text-sm font-bold text-white">Suspend account</button>
                  : <button type="button" onClick={() => requestAction('activate')} disabled={responderVerificationStatus(selected) !== 'Verified'} className="rounded-lg bg-red-600 px-3 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40">Activate account</button>}
            </div>
          </div>}
        </div>
      </div> : null}
    </div>
  )
}

function MemberVerification({ data, query, setQuery, workingId, run, estateId }) {
  const [searchParams] = useSearchParams()
  const requestedStatus = searchParams.get('status')
  const initialStatus = ['Pending', 'Approved', 'Rejected'].includes(requestedStatus) ? requestedStatus : 'All'
  const [status, setStatus] = useState(initialStatus)
  const [memberType, setMemberType] = useState('All')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState(null)
  const [decision, setDecision] = useState('')
  const [reason, setReason] = useState('')
  const pageSize = 8
  const requests = data?.verificationRequests || []
  const normalizedStatus = (request) => {
    const value = String(request.verificationStatus || request.accountStatus || '').toLowerCase()
    if (['active', 'approved'].includes(value)) return 'Approved'
    if (value === 'rejected') return 'Rejected'
    return 'Pending'
  }
  const filtered = requests.filter((request) => {
    const text = `${request.fullName || ''} ${request.displayName || ''} ${request.email || ''}`.toLowerCase()
    return (!query.trim() || text.includes(query.trim().toLowerCase()))
      && (status === 'All' || normalizedStatus(request) === status)
      && (memberType === 'All' || String(request.role || request.accountType || '').toLowerCase() === memberType.toLowerCase())
  })
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize)
  const counts = {
    total: requests.length,
    pending: requests.filter((request) => normalizedStatus(request) === 'Pending').length,
    approved: requests.filter((request) => normalizedStatus(request) === 'Approved').length,
    rejected: requests.filter((request) => normalizedStatus(request) === 'Rejected').length,
  }

  useEffect(() => {
    setStatus(initialStatus)
    setPage(1)
  }, [initialStatus])

  const chooseFilter = (setter, value) => {
    setter(value)
    setPage(1)
  }
  const openDecision = (request, nextDecision) => {
    setSelected(request)
    setDecision(nextDecision)
    setReason('')
  }
  const submitDecision = async (event) => {
    event.preventDefault()
    if (!selected) return
    if (decision === 'reject' && reason.trim().length < 5) return
    await run(selected.id, async () => {
      await reviewResident(selected.id, decision, reason.trim())
      setSelected(null)
      setDecision('')
    })
  }

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Link to={adminRoute('/admin/member-verification', estateId)} className="block rounded-2xl transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
          <Card title="Total requests" value={counts.total} detail="View all resident verification records" icon={ClipboardCheck} />
        </Link>
        <Link to={adminRoute('/admin/member-verification?status=Pending', estateId)} className="block rounded-2xl transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
          <Card title="Pending review" value={counts.pending} detail="View requests awaiting approval" icon={FileClock} tone="text-amber-600" />
        </Link>
        <Link to={adminRoute('/admin/member-verification?status=Approved', estateId)} className="block rounded-2xl transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
          <Card title="Approved members" value={counts.approved} detail="View approved member records" icon={Check} tone="text-emerald-600" />
        </Link>
        <Link to={adminRoute('/admin/member-verification?status=Rejected', estateId)} className="block rounded-2xl transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
          <Card title="Rejected requests" value={counts.rejected} detail="View rejected requests" icon={AlertTriangle} tone="text-red-600" />
        </Link>
      </div>

      <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div>
            <h2 className="text-lg font-black">Verification requests</h2>
            <p className="mt-1 text-sm text-slate-500">Review member registration records for your assigned estate. Decisions are validated and audited by the backend.</p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="flex min-w-[240px] items-center rounded-xl border border-slate-200 px-3 py-2">
              <Search className="h-4 w-4 text-slate-400" />
              <input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1) }} placeholder="Search name or email" className="ml-2 w-full bg-transparent text-sm outline-none" />
            </label>
            <select value={status} onChange={(event) => chooseFilter(setStatus, event.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold">
              <option>All</option><option>Pending</option><option>Approved</option><option>Rejected</option>
            </select>
            <select value={memberType} onChange={(event) => chooseFilter(setMemberType, event.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold">
              <option>All</option><option value="resident">Resident</option>
            </select>
          </div>
        </div>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3">Member</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Registered</th><th className="px-4 py-3">Submitted</th><th className="px-4 py-3">Evidence</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Action</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visible.map((request) => {
                const requestStatus = normalizedStatus(request)
                const evidenceCount = Array.isArray(request.evidenceReferences) ? request.evidenceReferences.length : request.evidenceUrl ? 1 : 0
                return (
                  <tr key={request.id}>
                    <td className="px-4 py-4"><p className="font-bold text-slate-900">{request.fullName || request.displayName || 'Unnamed member'}</p><p className="text-xs text-slate-500">{request.email || 'Email unavailable'}</p></td>
                    <td className="px-4 py-4 capitalize text-slate-600">{request.role || request.accountType || 'Resident'}</td>
                    <td className="px-4 py-4 text-slate-500">{valueDate(request.createdAt)}</td>
                    <td className="px-4 py-4 text-slate-500">{valueDate(request.submittedAt || request.createdAt)}</td>
                    <td className="px-4 py-4 text-slate-500">{evidenceCount ? `${evidenceCount} reference${evidenceCount === 1 ? '' : 's'}` : 'None submitted'}</td>
                    <td className="px-4 py-4"><Badge value={requestStatus} /></td>
                    <td className="px-4 py-4"><div className="flex items-center gap-2"><button type="button" onClick={() => setSelected(request)} className="font-bold text-blue-600">View</button>{requestStatus === 'Pending' ? <><button type="button" disabled={workingId === request.id} onClick={() => openDecision(request, 'approve')} className="font-bold text-emerald-700 disabled:opacity-50">Approve</button><button type="button" disabled={workingId === request.id} onClick={() => openDecision(request, 'reject')} className="font-bold text-red-600 disabled:opacity-50">Reject</button></> : null}</div></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {!visible.length ? <Empty text="No verification requests match the selected filters." /> : null}
        </div>
        <div className="mt-5 flex flex-col gap-3 border-t border-slate-100 pt-4 text-sm text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <span>Showing {visible.length ? (page - 1) * pageSize + 1 : 0}-{Math.min(page * pageSize, filtered.length)} of {filtered.length}</span>
          <div className="flex items-center gap-2"><button type="button" disabled={page === 1} onClick={() => setPage((current) => current - 1)} className="rounded-lg border border-slate-200 px-3 py-2 font-bold disabled:opacity-40">Previous</button><span className="font-bold text-slate-700">Page {page} of {pages}</span><button type="button" disabled={page === pages} onClick={() => setPage((current) => current + 1)} className="rounded-lg border border-slate-200 px-3 py-2 font-bold disabled:opacity-40">Next</button></div>
        </div>
      </section>

      {selected ? <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true"><div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"><div className="flex items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-600">Member verification</p><h2 className="mt-2 text-xl font-black">{selected.fullName || selected.displayName || selected.email || 'Member details'}</h2></div><button type="button" onClick={() => { setSelected(null); setDecision('') }} aria-label="Close details"><X /></button></div>{decision ? <form onSubmit={submitDecision} className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4"><h3 className="font-black">{decision === 'approve' ? 'Approve this member?' : 'Reject this request?'}</h3><p className="mt-1 text-sm text-slate-500">{decision === 'approve' ? 'Confirm that the submitted registration details meet your review requirements.' : 'A rejection reason is required so the member can correct their details.'}</p>{decision === 'reject' ? <textarea required minLength={5} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Explain what needs to be corrected" rows="4" className="mt-3 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm outline-none focus:border-blue-500" /> : null}<div className="mt-4 flex justify-end gap-2"><button type="button" onClick={() => setDecision('')} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold">Cancel</button><button type="submit" disabled={workingId === selected.id || (decision === 'reject' && reason.trim().length < 5)} className={`rounded-lg px-3 py-2 text-sm font-bold text-white disabled:opacity-50 ${decision === 'approve' ? 'bg-emerald-600' : 'bg-red-600'}`}>{decision === 'approve' ? 'Confirm approval' : 'Confirm rejection'}</button></div></form> : <><div className="mt-6 grid gap-4 sm:grid-cols-2"><Detail label="Email" value={selected.email} /><Detail label="Member type" value={selected.role || selected.accountType || 'Resident'} /><Detail label="Registration date" value={valueDate(selected.createdAt)} /><Detail label="Submission date" value={valueDate(selected.submittedAt || selected.createdAt)} /><Detail label="Status" value={normalizedStatus(selected)} /><Detail label="Evidence" value={Array.isArray(selected.evidenceReferences) && selected.evidenceReferences.length ? `${selected.evidenceReferences.length} private reference(s)` : 'No evidence available'} /></div>{selected.rejectionReason ? <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"><strong>Rejection reason:</strong> {selected.rejectionReason}</div> : null}<div className="mt-5 rounded-xl border border-slate-200 p-4 text-sm text-slate-500">No verification evidence is exposed here unless it is stored in the protected evidence system. An attachment alone is never treated as approval.</div><div className="mt-5 flex justify-end"><button type="button" onClick={() => setSelected(null)} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white">Close</button></div></>}</div></div> : null}
    </>
  )
}

function AlertModeration({ data, query, setQuery, workingId, run }) {
  const [filter, setFilter] = useState('All')
  const [severity, setSeverity] = useState('All')
  const [category, setCategory] = useState('All')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState(null)
  const [decision, setDecision] = useState('')
  const [reason, setReason] = useState('')
  const pageSize = 8
  const alerts = data?.allAlerts || data?.alerts || []
  const moderationStatus = (alert) => {
    const value = String(alert.moderationStatus || '').toLowerCase()
    if (value === 'published') return 'Published'
    if (value === 'flagged') return 'Flagged'
    if (value === 'restricted' || value === 'changes_requested') return value === 'changes_requested' ? 'Changes Requested' : 'Restricted'
    if (value === 'archived') return 'Archived'
    return 'Pending Review'
  }
  const categories = [...new Set(alerts.map((alert) => alert.type).filter(Boolean))]
  const filtered = alerts.filter((alert) => {
    const text = `${alert.id} ${alert.title} ${alert.description} ${alert.location}`.toLowerCase()
    return (!query.trim() || text.includes(query.trim().toLowerCase()))
      && (filter === 'All' || moderationStatus(alert) === filter)
      && (severity === 'All' || alert.severity === severity)
      && (category === 'All' || alert.type === category)
  })
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize)
  const counts = {
    pending: alerts.filter((alert) => moderationStatus(alert) === 'Pending Review').length,
    published: alerts.filter((alert) => moderationStatus(alert) === 'Published').length,
    flagged: alerts.filter((alert) => moderationStatus(alert) === 'Flagged').length,
    restricted: alerts.filter((alert) => ['Restricted', 'Changes Requested'].includes(moderationStatus(alert))).length,
    archived: alerts.filter((alert) => moderationStatus(alert) === 'Archived').length,
  }
  const openDecision = (alert, nextDecision) => {
    setSelected(alert)
    setDecision(nextDecision)
    setReason('')
  }
  const submitDecision = async (event) => {
    event.preventDefault()
    if (!selected) return
    const needsReason = ['flag', 'restrict', 'archive', 'restore', 'request_corrections'].includes(decision)
    if (needsReason && reason.trim().length < 5) return
    await run(selected.id, async () => {
      await moderateAlertWithReason(selected.id, decision, reason.trim())
      setSelected(null)
      setDecision('')
    })
  }
  const setFilterValue = (setter, value) => {
    setter(value)
    setPage(1)
  }

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Card title="Awaiting moderation" value={counts.pending} icon={FileClock} tone="text-amber-600" />
        <Card title="Published" value={counts.published} icon={Check} tone="text-emerald-600" />
        <Card title="Flagged" value={counts.flagged} icon={Gavel} tone="text-red-600" />
        <Card title="Restricted" value={counts.restricted} icon={AlertTriangle} tone="text-orange-600" />
        <Card title="Archived" value={counts.archived} icon={ClipboardList} tone="text-slate-600" />
      </div>
      <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div><h2 className="text-lg font-black">Alert moderation queue</h2><p className="mt-1 text-sm text-slate-500">Alerts submitted by residents and responders. Moderation visibility is separate from emergency response status.</p></div>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <label className="flex min-w-[220px] items-center rounded-xl border border-slate-200 px-3 py-2"><Search className="h-4 w-4 text-slate-400" /><input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1) }} placeholder="Search alerts" className="ml-2 w-full bg-transparent text-sm outline-none" /></label>
            <select value={filter} onChange={(event) => setFilterValue(setFilter, event.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold"><option>All</option><option>Pending Review</option><option>Published</option><option>Flagged</option><option>Restricted</option><option>Changes Requested</option><option>Archived</option></select>
            <select value={severity} onChange={(event) => setFilterValue(setSeverity, event.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold"><option>All</option><option>Critical</option><option>High</option><option>Medium</option><option>Low</option></select>
            <select value={category} onChange={(event) => setFilterValue(setCategory, event.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold"><option>All</option>{categories.map((item) => <option key={item}>{item}</option>)}</select>
          </div>
        </div>
        <div className="mt-5 overflow-x-auto"><table className="w-full min-w-[980px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Alert</th><th className="px-4 py-3">Submitted by</th><th className="px-4 py-3">Date / location</th><th className="px-4 py-3">Severity</th><th className="px-4 py-3">Response status</th><th className="px-4 py-3">Moderation</th><th className="px-4 py-3">Actions</th></tr></thead><tbody className="divide-y divide-slate-100">{visible.map((alert) => { const current = moderationStatus(alert); return <tr key={alert.id} className={alert.severity === 'Critical' ? 'bg-red-50/40' : ''}><td className="px-4 py-4"><p className="font-bold">{alert.title || alert.type || 'Community alert'}</p><p className="mt-1 max-w-[230px] truncate text-xs text-slate-500">{alert.description || 'No description supplied'}</p></td><td className="px-4 py-4"><p className="font-semibold">{alert.submitterName || 'Unknown submitter'}</p><p className="text-xs capitalize text-slate-500">{alert.submitterRole || 'Resident or responder'}</p></td><td className="px-4 py-4 text-slate-500">{valueDate(alert.createdAt)}<br />{alert.location || 'Location unavailable'}</td><td className="px-4 py-4"><Badge value={alert.severity || 'Unknown'} /></td><td className="px-4 py-4"><Badge value={alert.emergencyResponseStatus || alert.status || 'Pending'} /></td><td className="px-4 py-4"><Badge value={current} /></td><td className="px-4 py-4"><div className="flex items-center gap-2"><button type="button" onClick={() => setSelected(alert)} className="font-bold text-blue-600">Review</button>{current === 'Pending Review' || current === 'Changes Requested' ? <button type="button" disabled={workingId === alert.id} onClick={() => openDecision(alert, 'publish')} className="font-bold text-emerald-700 disabled:opacity-50">Publish</button> : null}<button type="button" disabled={workingId === alert.id} onClick={() => openDecision(alert, current === 'Archived' ? 'restore' : 'archive')} className="font-bold text-slate-700 disabled:opacity-50">{current === 'Archived' ? 'Restore' : 'Archive'}</button></div></td></tr> })}</tbody></table>{!visible.length ? <Empty text="No alerts match the selected filters." /> : null}</div>
        <div className="mt-5 flex flex-col gap-3 border-t border-slate-100 pt-4 text-sm text-slate-500 sm:flex-row sm:items-center sm:justify-between"><span>Showing {visible.length ? (page - 1) * pageSize + 1 : 0}-{Math.min(page * pageSize, filtered.length)} of {filtered.length}</span><div className="flex items-center gap-2"><button type="button" disabled={page === 1} onClick={() => setPage((current) => current - 1)} className="rounded-lg border border-slate-200 px-3 py-2 font-bold disabled:opacity-40">Previous</button><span className="font-bold text-slate-700">Page {page} of {pages}</span><button type="button" disabled={page === pages} onClick={() => setPage((current) => current + 1)} className="rounded-lg border border-slate-200 px-3 py-2 font-bold disabled:opacity-40">Next</button></div></div>
      </section>
      {selected ? <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true"><div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"><div className="flex items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-600">Alert review</p><h2 className="mt-2 text-xl font-black">{selected.title || selected.type || 'Community alert'}</h2></div><button type="button" onClick={() => { setSelected(null); setDecision('') }} aria-label="Close review"><X /></button></div>{decision ? <form onSubmit={submitDecision} className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4"><h3 className="font-black capitalize">{decision.replace('_', ' ')} this alert?</h3><p className="mt-1 text-sm text-slate-500">This action changes public moderation visibility only; emergency response status and responder assignments remain unchanged.</p>{['flag', 'restrict', 'archive', 'restore', 'request_corrections'].includes(decision) ? <textarea required minLength={5} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Record the moderation reason" rows="4" className="mt-3 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm outline-none focus:border-blue-500" /> : null}<div className="mt-4 flex justify-end gap-2"><button type="button" onClick={() => setDecision('')} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold">Cancel</button><button type="submit" disabled={workingId === selected.id} className="rounded-lg bg-slate-900 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">Confirm</button></div></form> : <><div className="mt-6 grid gap-4 sm:grid-cols-2"><Detail label="Description" value={selected.description} /><Detail label="Category" value={selected.type} /><Detail label="Submitted" value={valueDate(selected.createdAt)} /><Detail label="Submitter" value={`${selected.submitterName || 'Unknown'}${selected.submitterRole ? ` (${selected.submitterRole})` : ''}`} /><Detail label="Location" value={selected.location} /><Detail label="Emergency response" value={selected.emergencyResponseStatus || selected.status} /><Detail label="Moderation status" value={moderationStatus(selected)} /><Detail label="Flags" value={Array.isArray(selected.flags) && selected.flags.length ? `${selected.flags.length} flag(s)` : 'No flags recorded'} /></div><div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">Submitted claims are not independently verified by this view. A flag does not automatically mean the alert is false.</div><div className="mt-5 flex flex-wrap justify-end gap-2"><button type="button" onClick={() => openDecision(selected, 'flag')} className="rounded-lg border border-red-200 px-3 py-2 text-sm font-bold text-red-700">Flag</button><button type="button" onClick={() => openDecision(selected, 'restrict')} className="rounded-lg border border-orange-200 px-3 py-2 text-sm font-bold text-orange-700">Restrict</button><button type="button" onClick={() => openDecision(selected, 'publish')} className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white">Publish</button></div></>}</div></div> : null}
    </>
  )
}

function Detail({ label, value }) {
  return <div><p className="text-xs font-bold uppercase tracking-wide text-slate-400">{label}</p><p className="mt-1 break-words text-sm font-semibold text-slate-800">{value || 'Not available'}</p></div>
}

function DarkDetail({ label, value }) {
  return <div><p className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</p><p className="mt-1 break-words text-sm font-semibold text-slate-200">{value || 'Not available'}</p></div>
}

function Panel({ title, icon: Icon, children }) { return <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="mb-5 flex items-center gap-3"><div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-50 text-blue-600"><Icon className="h-5 w-5" /></div><h2 className="text-lg font-black">{title}</h2></div>{children}</section> }
function Row({ title, detail, right }) { return <div className="flex flex-col gap-3 border-t border-slate-100 py-4 first:border-t-0 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="font-bold text-slate-900">{title}</p><p className="mt-1 text-sm text-slate-500">{detail}</p></div>{right}</div> }
function Empty({ text }) { return <div className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-sm text-slate-500">{text}</div> }
function SearchInput({ value, onChange, placeholder }) { return <label className="flex items-center rounded-xl border border-slate-200 px-3 py-2"><Search className="h-4 w-4 text-slate-400" /><input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} className="ml-2 w-full bg-transparent text-sm outline-none" /></label> }
