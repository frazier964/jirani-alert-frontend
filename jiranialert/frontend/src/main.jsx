import { StrictMode, lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Routes, Route } from 'react-router-dom'
import './index.css'
import AnnouncementBar from './components/AnnouncementBar'
import EmergencyButton from './components/EmergencyButton'
import LogoutToast from './components/LogoutToast'
import ConnectionStatus from './components/ConnectionStatus'
import Layout from './components/Layout'
import { initAuthListener } from './lib/auth'
import { waitForFirebaseReady } from './lib/firebase'

const Home = lazy(() => import('./pages/shared/Home'))
const About = lazy(() => import('./pages/shared/About'))
const Features = lazy(() => import('./pages/shared/Features'))
const Contact = lazy(() => import('./pages/shared/Contact'))
const Privacy = lazy(() => import('./pages/shared/Privacy'))
const Support = lazy(() => import('./pages/shared/Support'))
const Terms = lazy(() => import('./pages/shared/Terms'))
const Login = lazy(() => import('./pages/shared/Login'))
const SignUp = lazy(() => import('./pages/shared/SignUp'))
const VerifyEmail = lazy(() => import('./pages/shared/VerifyEmail'))
const ResidentDashboard = lazy(() => import('./pages/resident/ResidentDashboard'))
const ReportEmergency = lazy(() => import('./pages/resident/ReportEmergency'))
const GuestReportEmergency = lazy(() => import('./pages/shared/GuestReportEmergency'))
const EmergencyActivation = lazy(() => import('./pages/shared/EmergencyActivation'))
const GuestReportTracking = lazy(() => import('./pages/shared/GuestReportTracking'))
const LiveMap = lazy(() => import('./pages/resident/LiveMap'))
const Notifications = lazy(() => import('./pages/resident/Notifications'))
const Reports = lazy(() => import('./pages/resident/Reports'))
const Messages = lazy(() => import('./pages/resident/Messages'))
const EmergencyContacts = lazy(() => import('./pages/resident/EmergencyContacts'))
const SafetyTips = lazy(() => import('./pages/resident/SafetyTips'))
const Profile = lazy(() => import('./pages/resident/Profile'))
const ResponderDashboard = lazy(() => import('./pages/responder/ResponderDashboard'))
const ResponderWorkspacePage = lazy(() => import('./pages/responder/ResponderWorkspacePage'))
const AssignmentsPage = lazy(() => import('./pages/responder/AssignmentsPage'))
const ResponderMapPage = lazy(() => import('./pages/responder/ResponderMapPage'))
const TeamWorkspacePage = lazy(() => import('./pages/responder/TeamWorkspacePage'))
const CommunicationsWorkspacePage = lazy(() => import('./pages/responder/CommunicationsWorkspacePage'))
const ResourcesWorkspacePage = lazy(() => import('./pages/responder/ResourcesWorkspacePage'))
const ShiftWorkspacePage = lazy(() => import('./pages/responder/ShiftWorkspacePage'))
const SettingsWorkspacePage = lazy(() => import('./pages/responder/SettingsWorkspacePage'))
const WorkspaceOperations = lazy(() => import('./pages/responder/WorkspaceOperations'))
const ResponderReportEmergency = lazy(() => import('./pages/responder/ResponderReportEmergency'))
const ResponderIncidentDetails = lazy(() => import('./pages/responder/IncidentDetails'))
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard'))
const AdminWorkspace = lazy(() => import('./pages/admin/AdminWorkspace'))
const SuperAdminDashboard = lazy(() => import('./pages/superadmin/SuperAdminDashboard'))
const AlertDetails = lazy(() => import('./pages/alerts/AlertDetails'))
const Broadcast = lazy(() => import('./pages/shared/Broadcast'))

function PageLoader() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-slate-700">
      <div className="rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
        Loading page...
      </div>
    </div>
  )
}

function AppRoutes() {
  const [firebaseReady, setFirebaseReady] = useState(false)

  useEffect(() => {
    let active = true
    waitForFirebaseReady().then(() => {
      if (active) setFirebaseReady(true)
    })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (firebaseReady) initAuthListener()
  }, [firebaseReady])

  if (!firebaseReady) return <PageLoader />

  return (
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AnnouncementBar />
      <EmergencyButton />
      <LogoutToast />
      <ConnectionStatus />
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/home" element={<Home />} />
          <Route path="/about" element={<About />} />
          <Route path="/features" element={<Features />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/support" element={<Support />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<SignUp />} />
          <Route path="/register" element={<SignUp />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/report" element={<Navigate to="/emergency-activation" replace />} />
          <Route path="/emergency-activation" element={<EmergencyActivation />} />
          <Route path="/report-emergency" element={<GuestReportEmergency />} />
          <Route path="/report-emergency/:id" element={<GuestReportTracking />} />
          <Route path="/alerts" element={<Reports />} />
          <Route path="/alerts/:id" element={<AlertDetails />} />
          <Route path="/broadcast/:id" element={<Broadcast />} />

          <Route element={<Layout />}>
            <Route path="/resident/dashboard" element={<ResidentDashboard />} />
            <Route path="/resident/report" element={<ReportEmergency />} />
            <Route path="/resident/report/:id" element={<GuestReportTracking />} />
            <Route path="/resident/map" element={<LiveMap />} />
            <Route path="/resident/notifications" element={<Notifications />} />
            <Route path="/resident/reports" element={<Reports />} />
            <Route path="/resident/reports/:id" element={<AlertDetails />} />
            <Route path="/resident/messages" element={<Messages />} />
            <Route path="/resident/contacts" element={<EmergencyContacts />} />
            <Route path="/resident/safety-tips" element={<SafetyTips />} />
            <Route path="/resident/profile" element={<Profile />} />

            <Route path="/responder/dashboard" element={<ResponderDashboard />} />
            <Route path="/responder/report-emergency" element={<Navigate to="/emergency-activation" replace />} />
            <Route path="/responder/workspace/assignments" element={<AssignmentsPage />} />
            <Route path="/responder/workspace/map" element={<ResponderMapPage />} />
            <Route path="/responder/workspace/team" element={<TeamWorkspacePage />} />
            <Route path="/responder/workspace/communications" element={<CommunicationsWorkspacePage />} />
            <Route path="/responder/workspace/resources" element={<ResourcesWorkspacePage />} />
            <Route path="/responder/workspace/shift" element={<ShiftWorkspacePage />} />
            <Route path="/responder/incidents" element={<ResponderWorkspacePage page="incidents" />} />
            <Route path="/responder/incidents/:id" element={<ResponderIncidentDetails />} />
            <Route path="/responder/assigned" element={<ResponderWorkspacePage page="assigned" />} />
            <Route path="/responder/map" element={<ResponderWorkspacePage page="map" />} />
            <Route path="/responder/dispatch" element={<ResponderWorkspacePage page="dispatch" />} />
            <Route path="/responder/communications" element={<ResponderWorkspacePage page="communications" />} />
            <Route path="/responder/residents" element={<ResponderWorkspacePage page="residents" />} />
            <Route path="/responder/team" element={<ResponderWorkspacePage page="team" />} />
            <Route path="/responder/equipment" element={<ResponderWorkspacePage page="equipment" />} />
            <Route path="/responder/reports" element={<ResponderWorkspacePage page="reports" />} />
            <Route path="/responder/analytics" element={<ResponderWorkspacePage page="analytics" />} />
            <Route path="/responder/resources" element={<ResourcesWorkspacePage />} />
            <Route path="/responder/announcements" element={<ResponderWorkspacePage page="announcements" />} />
            <Route path="/responder/profile" element={<ResponderWorkspacePage page="profile" />} />
            <Route path="/responder/settings" element={<SettingsWorkspacePage />} />
            <Route path="/responder/notifications" element={<ResponderWorkspacePage page="notifications" />} />
            <Route path="/responder/help" element={<ResponderWorkspacePage page="help" />} />
            <Route path="/responder" element={<Navigate to="/responder/dashboard" replace />} />
            <Route path="/responder/team-members" element={<Navigate to="/responder/team" replace />} />
            <Route path="/responder/help-support" element={<Navigate to="/responder/help" replace />} />

            <Route path="/admin" element={<Navigate to="/admin/dashboard" replace />} />
            <Route path="/admin/dashboard" element={<AdminDashboard />} />
            <Route path="/admin/member-verification" element={<AdminWorkspace section="member-verification" />} />
            <Route path="/admin/alert-moderation" element={<AdminWorkspace section="alert-moderation" />} />
            <Route path="/admin/users" element={<AdminWorkspace section="users" />} />
            <Route path="/admin/responders" element={<AdminWorkspace section="responders" />} />
            <Route path="/admin/incidents" element={<AdminWorkspace section="incidents" />} />
            <Route path="/admin/announcements" element={<AdminWorkspace section="announcements" />} />
            <Route path="/admin/map" element={<AdminWorkspace section="map" />} />
            <Route path="/admin/analytics" element={<AdminWorkspace section="analytics" />} />
            <Route path="/admin/audit-logs" element={<AdminWorkspace section="audit-logs" />} />
            <Route path="/admin/support" element={<AdminWorkspace section="support" />} />
            <Route path="/admin/settings" element={<AdminWorkspace section="settings" />} />
            <Route path="/superadmin/dashboard" element={<SuperAdminDashboard />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <AppRoutes />
  </StrictMode>,
)
