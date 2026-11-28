import { useEffect } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { useVerComoCliente } from '@/context/VerComoClienteContext'
import { AuthScreen } from '@/components/AuthScreen'
import { LogoLoader } from '@/components/LogoLoader'

/**
 * Rota '/auth': login/cadastro (a antiga tela de '/').
 * Usuário já logado é mandado direto para o app (dashboard ou painel admin).
 */
export default function Auth() {
  const { user, loading } = useAuth()
  const { verComoCliente } = useVerComoCliente()

  useEffect(() => {
    document.title = 'Quitafy — Entrar'
  }, [])

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#1A0E2E]">
        <div className="flex flex-col items-center gap-3">
          <LogoLoader size={64} />
          <p className="text-xs font-semibold uppercase tracking-wider text-white/70">
            Carregando Quitafy...
          </p>
        </div>
      </div>
    )
  }

  if (user) {
    // Admin em modo admin cai no painel; cliente e admin em "ver como cliente"
    // vão para o dashboard.
    return <Navigate to={user.is_admin && !verComoCliente ? '/admin' : '/dashboard'} replace />
  }

  return <AuthScreen />
}
