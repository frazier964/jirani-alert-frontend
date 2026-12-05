import { useCallback, useEffect, useMemo, useState } from 'react'
import { Building2, Check, RefreshCw, Search, ShieldCheck, Users, X } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { getCurrentUser, logout } from '../../lib/auth'
import { getSuperAdminDashboard, reviewSuperAdminApplication } from '../../lib/adminApi'

function StatCard({ label, value, icon: Icon }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <Icon className="h-5 w-5 text-blue-600" />
      <p className="mt-4 text-sm font-semibold text-slate-500">{label}</p>
      <p className="mt-1 text-3xl font-black text-slate-950">{value ?? 0}</p>
    </div>
  )
}

export default function SuperAdminDashboard() {
  const navigate = useNavigate()
  const [data, setData] = useState(null)
  const [query, setQuery] = useState('')
  const [expandedUserId, setExpandedUserId] = useState('')
  const [workingId, setWorkingId] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setData(await getSuperAdminDashboard())
    } catch (loadError) {
      setError(loadError.message || 'Unable to load superadmin data.')
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])

  const filteredUsers = useMemo(() => {
    const search = query.trim().toLowerCase()
    return (data?.users || []).filter((user) =>
      !search || `${user.fullName || ''} ${user.displayName || ''} ${user.email || ''} ${user.phoneNumber || user.phone || ''} ${user.estateName || user.estateId || ''} ${user.role || user.accountType || ''}`
        .toLowerCase()
        .includes(search))
  }, [data?.users, query])

  const reviewRequest = async (user, decision) => {
    const message = decision === 'approve'
      ? `Approve ${user.fullName || user.email} as a Local Admin?`
      : `Reject ${user.fullName || user.email}'s Local Admin request?`
    if (!window.confirm(message)) return

    setWorkingId(user.id)
    setError('')
    setNotice('')
    try {
      await reviewSuperAdminApplication(user.id, decision)
      setNotice(`Local Admin request ${decision === 'approve' ? 'approved' : 'rejected'}.`)
      await load()
    } catch (reviewError) {
      setError(reviewError.message || 'The Local Admin request could not be reviewed.')
    } finally {
      setWorkingId('')
    }
  }

  const signOut = async () => {
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-5 py-5 sm:px-8">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-600">JiraniAlert</p>
            <h1 className="mt-1 text-2xl font-black">Superadmin dashboard</h1>
            <p className="mt-1 text-sm text-slate-500">{getCurrentUser()?.email || data?.superadmin?.email}</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => void load()} disabled={loading} className="rounded-xl border border-slate-200 p-2.5 text-slate-600 hover:bg-slate-50 disabled:opacity-50" aria-label="Refresh dashboard">
              <RefreshCw className={`h-5 w-5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button type="button" onClick={() => void signOut()} className="rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-700">
              Sign out
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl space-y-8 px-5 py-8 sm:px-8">
        {error ? <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">{error}</div> : null}
        {notice ? <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">{notice}</div> : null}

        {loading && !data ? (
          <p className="rounded-2xl border border-slate-200 bg-white p-8 text-sm text-slate-500">Loading protected superadmin data...</p>
        ) : data ? (
          <>
            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard label="Registered accounts" value={data.stats?.users} icon={Users} />
              <StatCard label="Estates" value={data.stats?.estates} icon={Building2} />
              <StatCard label="Local Admins" value={data.stats?.localAdmins} icon={ShieldCheck} />
              <StatCard label="Pending admin requests" value={data.stats?.pendingLocalAdminRequests} icon={RefreshCw} />
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="text-xl font-black">Estate workspaces</h2>
                  <p className="mt-1 text-sm text-slate-500">Choose an estate to open its existing administration tools.</p>
                </div>
              </div>
              <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {(data.estates || []).map((estate) => (
                  <div key={estate.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-4">
                    <div className="min-w-0">
                      <p className="truncate font-bold">{estate.name || estate.id}</p>
                      <p className="mt-1 text-xs text-slate-500">{estate.userCount} accounts · {estate.id}</p>
                    </div>
                    <Link to={`/admin/users?estateId=${encodeURIComponent(estate.id)}`} className="shrink-0 rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white hover:bg-blue-700">
                      Open
                    </Link>
                  </div>
                ))}
                {!data.estates?.length ? <p className="text-sm text-slate-500">No estate IDs are currently associated with account profiles.</p> : null}
              </div>
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <h2 className="text-xl font-black">Local Admin requests</h2>
              <p className="mt-1 text-sm text-slate-500">Only the configured superadmin can approve these applications.</p>
              <div className="mt-4 divide-y divide-slate-100">
                {(data.localAdminRequests || []).map((user) => {
                  const eligible = user.emailVerified === true && String(user.accountStatus || '').toLowerCase() === 'active' && Boolean(user.estateId || user.assignedEstateId)
                  return (
                    <div key={user.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
                      <div>
                        <p className="font-bold">{user.fullName || user.displayName || 'Unnamed applicant'}</p>
                        <p className="text-sm text-slate-500">{user.email || 'Email unavailable'} · {user.estateName || user.estateId || user.assignedEstateId || 'No estate assigned'}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        {eligible ? (
                          <button type="button" disabled={workingId === user.id} onClick={() => void reviewRequest(user, 'approve')} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">
                            <Check className="h-4 w-4" /> Approve
                          </button>
                        ) : <span className="text-xs text-amber-700">Verified email and estate assignment required</span>}
                        <button type="button" disabled={workingId === user.id} onClick={() => void reviewRequest(user, 'reject')} className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-3 py-2 text-xs font-bold text-red-700 disabled:opacity-50">
                          <X className="h-4 w-4" /> Reject
                        </button>
                      </div>
                    </div>
                  )
                })}
                {!data.localAdminRequests?.length ? <p className="py-4 text-sm text-slate-500">There are no pending Local Admin requests.</p> : null}
              </div>
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-black">Global user directory</h2>
                  <p className="mt-1 text-sm text-slate-500">Profile details are available to the authenticated singleton superadmin.</p>
                </div>
                <label className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
                  <Search className="h-4 w-4 text-slate-400" />
                  <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search users" className="w-48 text-sm outline-none sm:w-64" />
                </label>
              </div>
              <div className="mt-5 overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr><th className="px-3 py-3">User</th><th className="px-3 py-3">Phone</th><th className="px-3 py-3">Estate</th><th className="px-3 py-3">Role</th><th className="px-3 py-3">Details</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredUsers.map((user) => (
                      <tr key={user.id}>
                        <td className="px-3 py-4"><p className="font-bold">{user.fullName || user.displayName || 'Unnamed user'}</p><p className="text-xs text-slate-500">{user.email || 'Email unavailable'}</p></td>
                        <td className="px-3 py-4">{user.phoneNumber || user.phone || '—'}</td>
                        <td className="px-3 py-4">{user.estateName || user.estateId || user.assignedEstateId || '—'}</td>
                        <td className="px-3 py-4 capitalize">{user.role || user.accountType || 'Unknown'}</td>
                        <td className="px-3 py-4">
                          <button type="button" onClick={() => setExpandedUserId(expandedUserId === user.id ? '' : user.id)} className="font-bold text-blue-700">
                            {expandedUserId === user.id ? 'Hide' : 'View'}
                          </button>
                          {expandedUserId === user.id ? <pre className="mt-2 max-h-80 max-w-[32rem] overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-xs">{JSON.stringify(user, null, 2)}</pre> : null}
                        </td>
                      </tr>
                    ))}
                    {!filteredUsers.length ? <tr><td colSpan="5" className="px-3 py-8 text-center text-slate-500">No users match this search.</td></tr> : null}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        ) : null}
      </div>
    </main>
  )
}
