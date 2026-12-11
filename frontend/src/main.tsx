import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Layout } from './components/Layout'
import { Spinner } from './components/ui'
import { AuthProvider, useAuth } from './lib/auth'
import { ScopeProvider } from './lib/scope'
import { DashboardPage } from './pages/DashboardPage'
import { DataPage } from './pages/DataPage'
import { FilesPage } from './pages/FilesPage'
import { LoginPage } from './pages/LoginPage'
import { ReportPage } from './pages/ReportPage'
import { UsersPage } from './pages/UsersPage'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './index.css'

function App() {
  const { user, loading } = useAuth()
  if (loading) return <div className="p-8"><Spinner /></div>
  if (!user) return <LoginPage />
  return (
    // Remount on user change so one user's filters never leak into another's session.
    <ScopeProvider key={user.id}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<DashboardPage />} />
          <Route path="data" element={<DataPage />} />
          <Route path="report" element={<ReportPage />} />
          <Route path="files" element={<FilesPage />} />
          {user.role === 'admin' && <Route path="users" element={<UsersPage />} />}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </ScopeProvider>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
