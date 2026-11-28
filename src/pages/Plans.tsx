import React, { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  Check,
  X,
  Crown,
  Users,
  MessageCircle,
  Building2,
  Sparkles,
  CreditCard,
  Loader2,
  PartyPopper,
  Clock,
} from 'lucide-react'
import { PLANOS } from '@/lib/planos'
import type { UserPlan } from '@/types/financial'
import { useAuth } from '@/context/AuthContext'
import { AppHeader } from '@/components/AppHeader'
import { BottomNav } from '@/components/BottomNav'
import { useToast } from '@/hooks/use-toast'
import {
  consultarAssinatura,
  iniciarCheckout,
  confirmarRetorno,
  cancelarAssinatura,
  type EstadoAssinatura,
} from '@/services/assinatura'

const PLANO_ICONE: Record<string, React.ReactNode> = {
  basico: <Users className="w-4 h-4 text-[#6639A6]" />,
  bronze: <Sparkles className="w-4 h-4 text-[#6639A6]" />,
  prata: <MessageCircle className="w-4 h-4 text-[#6639A6]" />,
  ouro: <Building2 className="w-4 h-4 text-[#6639A6]" />,
}

const ORDEM: UserPlan[] = ['basico', 'bronze', 'prata', 'ouro']

const NOME_EXIBICAO: Record<string, string> = {
  basico: 'Básico',
  bronze: 'Bronze',
  prata: 'Prata',
  ouro: 'Ouro',
}

const formatoData = (iso: string | null): string => {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })
}

export const PlansPage: React.FC = () => {
  const navigate = useNavigate()
  const { toast } = useToast()
  const { user, refresh } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const planoAtual = user?.plan || 'basico'

  const [assinatura, setAssinatura] = useState<EstadoAssinatura | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [planoEmAcao, setPlanoEmAcao] = useState<UserPlan | null>(null)

  const carregar = useCallback(async () => {
    try {
      setAssinatura(await consultarAssinatura())
    } catch {
      setAssinatura(null)
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    carregar()
  }, [carregar])

  // Volta do Stripe: ?checkout=ok&session_id=... → ativa o plano.
  const checkoutOk = searchParams.get('checkout') === 'ok'
  const sessionId = searchParams.get('session_id')
  useEffect(() => {
    if (!checkoutOk || !sessionId) return
    let ativo = true
    setPlanoEmAcao('__checkout__' as UserPlan)
    confirmarRetorno(sessionId)
      .then(async (plano) => {
        if (!ativo) return
        await refresh()
        setPlanoEmAcao(null)
        setSearchParams({}, { replace: true })
        toast({
          title: 'Assinatura ativada!',
          description: `Bem-vindo ao plano ${plano.charAt(0).toUpperCase()}${plano.slice(1)}.`,
        })
      })
      .catch((err: Error) => {
        if (!ativo) return
        setPlanoEmAcao(null)
        toast({
          title: 'Assinatura não confirmada',
          description:
            err.message ||
            'Se o pagamento foi concluído, aguarde alguns minutos — o plano é ativado automaticamente.',
          variant: 'destructive',
        })
      })
    return () => {
      ativo = false
    }
  }, [checkoutOk, sessionId, refresh, setSearchParams, toast])

  const assinar = async (plano: UserPlan) => {
    setPlanoEmAcao(plano)
    try {
      const resultado = await iniciarCheckout(plano)
      if (resultado.modo === 'nova' && resultado.url) {
        window.location.assign(resultado.url)
        return
      }
      // upgrade/downgrade não passam pelo Stripe Checkout: a resposta já é o
      // estado novo — só atualizar a tela
      await refresh()
      setAssinatura(await consultarAssinatura())
      setPlanoEmAcao(null)
      if (resultado.modo === 'upgrade') {
        toast({
          title: `Upgrade para o ${NOME_EXIBICAO[resultado.planoNovo] || resultado.planoNovo} concluído!`,
          description:
            'A diferença proporcional aos dias restantes do ciclo foi cobrada na sua assinatura — nada além disso.',
        })
      } else if (resultado.modo === 'igual') {
        toast({ title: 'Você já está nesse plano.' })
      } else if (resultado.modo === 'downgrade') {
        toast({
          title: 'Mudança no fim do ciclo',
          description: `Seu plano ${NOME_EXIBICAO[resultado.planoAtual] || resultado.planoAtual} segue ativo até ${formatoData(resultado.entraEm) || 'o fim do período pago'}; a partir daí você passa a pagar o ${NOME_EXIBICAO[resultado.planoNovo] || resultado.planoNovo}.`,
        })
      } else {
        toast({ title: 'Você já está nesse plano.' })
      }
    } catch (err) {
      setPlanoEmAcao(null)
      toast({
        title: 'Não foi possível mudar o plano',
        description:
          err instanceof Error
            ? err.message
            : 'Não foi possível abrir o checkout. Tente novamente.',
        variant: 'destructive',
      })
    }
  }

  const cancelar = async () => {
    const trocaDentro = assinatura?.mudanca?.arrependimento?.dentro === true
    const dentro = assinatura?.arrependimento?.dentro === true
    const dias = assinatura?.arrependimento?.diasRestantes ?? 0
    let msg: string
    if (trocaDentro) {
      const de = NOME_EXIBICAO[assinatura!.mudanca!.de] || assinatura!.mudanca!.de
      const diasTroca = assinatura!.mudanca!.arrependimento.diasRestantes
      msg = `Você mudou de plano há menos de 7 dias (${diasTroca} ${diasTroca === 1 ? 'dia' : 'dias'} restantes). Ao confirmar, a diferença cobrada no upgrade será estornada e você VOLTA para o plano ${de} imediatamente — sua assinatura continua válida. Confirmar?`
    } else if (dentro) {
      msg = `Você está dentro do prazo de arrependimento (${dias} ${dias === 1 ? 'dia' : 'dias'} restantes). A assinatura será cancelada IMEDIATAMENTE, o valor pago será reembolsado integralmente e o plano volta para o Básico agora. Confirmar?`
    } else {
      msg =
        'Cancelar a assinatura? O plano continua ativo até o fim do período já pago; depois, a conta volta para o Básico.'
    }
    if (!confirm(msg)) {
      return
    }
    setPlanoEmAcao(planoAtual)
    try {
      const resultado = await cancelarAssinatura()
      setAssinatura(resultado.estado)
      if (resultado.upgradeRevertido) {
        toast({
          title: 'Arrependimento da troca confirmado',
          description:
            resultado.reembolsoPendente || resultado.aviso
              ? resultado.aviso ||
                'A diferença do upgrade será estornada em até 5–10 dias úteis e seu plano já voltou ao anterior.'
              : 'A diferença do upgrade foi estornada e seu plano voltou ao anterior — sua assinatura continua ativa.',
        })
        await refresh()
      } else if (resultado.arrependimento) {
        toast({
          title: 'Assinatura cancelada e reembolso solicitado',
          description:
            resultado.reembolsoPendente || resultado.aviso
              ? resultado.aviso ||
                'Seu plano já voltou para o Básico. O reembolso integral será processado em até 5–10 dias úteis.'
              : 'Seu plano voltou para o Básico. O reembolso integral será processado em até 5–10 dias úteis.',
        })
        await refresh()
      } else {
        toast({
          title: 'Cancelamento agendado',
          description: `O plano vale até ${formatoData(resultado.estado.periodoFim) || 'o fim do período pago'}; depois, volta ao Básico.`,
        })
      }
    } catch (err) {
      toast({
        title: 'Não foi possível cancelar',
        description: err instanceof Error ? err.message : 'Tente novamente.',
        variant: 'destructive',
      })
    } finally {
      setPlanoEmAcao(null)
    }
  }

  const planoAssinado =
    assinatura?.ativa && assinatura.plano ? (assinatura.plano as UserPlan) : null
  const acimaDoAtual = (id: UserPlan) => ORDEM.indexOf(id) > ORDEM.indexOf(planoAtual)
  const emConfirmacao = checkoutOk && !!sessionId
  const podeAssinar = (id: UserPlan) => {
    const config = PLANOS.find((p) => p.id === id)
    // Plano desativado ("Em breve") nunca mostra botão de assinar.
    if (config && config.disponivel === false) return false
    return (
      id !== 'basico' && acimaDoAtual(id) && planoAssinado !== id && !emConfirmacao && !planoEmAcao
    )
  }
  // Downgrade agendado pelo usuário (aplicado no fim do ciclo pelo cron).
  const planoDesejado = assinatura?.planoDesejado || ''
  const downgradePendente = !!planoDesejado && planoDesejado !== planoAtual

  return (
    <div className="min-h-screen bg-[#F5F3F7] pb-24">
      <AppHeader />

      <div className="max-w-md mx-auto px-4 pt-4">
        <button
          type="button"
          onClick={() => navigate(-1)}
          aria-label="Voltar para a tela anterior"
          className="flex items-center gap-1.5 text-sm font-semibold text-[#6639A6] mb-4 hover:underline"
        >
          <ArrowLeft className="w-4 h-4" /> Voltar
        </button>

        <h1 className="text-2xl font-black text-[#1F1438]">Planos Quitafy</h1>
        <p className="text-sm text-gray-500 mt-1 mb-5">
          Escolha o plano ideal para o seu momento. Cada plano inclui tudo do anterior.
        </p>

        {checkoutOk && !sessionId && (
          <div className="mb-4 flex items-start gap-2 rounded-2xl bg-amber-50 border border-amber-200 p-4">
            <Loader2 className="w-4 h-4 text-amber-600 shrink-0 mt-0.5 animate-spin" />
            <p className="text-xs text-amber-800 leading-relaxed">
              Pagamento em confirmação — o plano é ativado automaticamente em instantes.
            </p>
          </div>
        )}

        {assinatura?.cancelando && assinatura.ativa && (
          <div className="mb-4 rounded-2xl bg-amber-50 border border-amber-200 p-4">
            <p className="text-xs text-amber-800 leading-relaxed">
              <strong>Cancelamento agendado.</strong> O plano {planoAssinado || planoAtual} vale até{' '}
              {formatoData(assinatura.periodoFim) || 'o fim do período pago'}; depois, a conta volta
              para o Básico.
            </p>
          </div>
        )}

        <div className="space-y-4">
          {PLANOS.map((plano) => {
            const atual = plano.id === planoAtual
            const assinado = planoAssinado === plano.id
            const emAcao = planoEmAcao === plano.id || emConfirmacao
            const emBreve = plano.disponivel === false
            return (
              <div
                key={plano.id}
                className={`rounded-3xl border p-5 ${plano.color} relative overflow-hidden ${
                  emBreve ? 'opacity-60 saturate-50 pointer-events-none' : ''
                }`}
                aria-disabled={emBreve}
              >
                {emBreve && (
                  <span className="absolute top-0 right-0 z-10 flex items-center gap-1 rounded-bl-2xl bg-slate-500 px-3 py-1 text-[10px] font-bold text-white">
                    <Clock className="w-3 h-3" /> Em breve
                  </span>
                )}
                {plano.popular && !assinado && (
                  <span className="absolute top-0 right-0 rounded-bl-2xl bg-[#6639A6] px-3 py-1 text-[10px] font-bold text-white">
                    Mais popular
                  </span>
                )}
                {atual && (
                  <span className="absolute top-0 right-0 rounded-bl-2xl bg-emerald-600 px-3 py-1 text-[10px] font-bold text-white">
                    Seu plano
                  </span>
                )}
                {assinado && !atual && (
                  <span className="absolute top-0 right-0 rounded-bl-2xl bg-sky-600 px-3 py-1 text-[10px] font-bold text-white">
                    Assinado
                  </span>
                )}

                <div className="flex items-center gap-2">
                  {PLANO_ICONE[plano.id]}
                  <h2 className="text-lg font-black text-[#1F1438]">{plano.name}</h2>
                </div>
                <p className="text-xs text-gray-500 mt-0.5">
                  {plano.tagline}
                  {emBreve && (
                    <span className="block mt-1 text-[11px] font-semibold text-slate-500">
                      Disponível em breve — este plano ainda não pode ser assinado.
                    </span>
                  )}
                </p>

                <div className="mt-3 flex items-baseline gap-1">
                  <span className="text-2xl font-black text-[#4A247A]">{plano.price}</span>
                  {plano.period && (
                    <span className="text-xs font-semibold text-gray-500">{plano.period}</span>
                  )}
                </div>

                <ul className="mt-4 space-y-2">
                  {plano.features.map((f, i) => (
                    <li key={i} className="flex items-start gap-2">
                      {f.included ? (
                        <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <X className="w-4 h-4 text-gray-300 shrink-0 mt-0.5" />
                      )}
                      <span
                        className={`text-xs leading-relaxed ${
                          f.included ? 'text-[#1F1438]' : 'text-gray-400'
                        }`}
                      >
                        {f.included ? f.title : `${f.title} — ${f.reason}`}
                      </span>
                    </li>
                  ))}
                </ul>

                {atual && plano.id !== 'basico' && assinado && (
                  <div className="mt-4 flex items-start gap-2 rounded-xl bg-white/70 p-3">
                    <PartyPopper className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <div className="text-xs leading-relaxed text-[#1F1438]">
                      <p className="font-semibold">
                        Assinatura ativa
                        {assinatura?.cancelando ? ' — cancelamento agendado' : ''}
                      </p>
                      {assinatura?.periodoFim && (
                        <p className="text-gray-500">
                          Próxima renovação: {formatoData(assinatura.periodoFim)}
                        </p>
                      )}
                      {!assinatura?.cancelando && assinatura?.arrependimento?.dentro && (
                        <p className="mt-1 text-[11px] text-gray-500 leading-relaxed">
                          Cancelando agora, o valor pago é{' '}
                          <strong>reembolsado integralmente</strong> e o plano volta para o Básico
                          imediatamente.
                        </p>
                      )}
                      {!assinatura?.cancelando && !assinatura?.arrependimento?.dentro && (
                        <p className="mt-1 text-[11px] text-gray-500 leading-relaxed">
                          O cancelamento interrompe a renovação: o plano mantém os benefícios até o
                          fim do período pago, depois volta para o Básico.
                        </p>
                      )}
                      {!assinatura?.cancelando &&
                        (assinatura?.arrependimento?.dentro ? (
                          <div className="mt-1">
                            <p className="text-[11px] font-semibold text-amber-700">
                              Direito de arrependimento: {assinatura.arrependimento.diasRestantes}{' '}
                              {assinatura.arrependimento.diasRestantes === 1 ? 'dia' : 'dias'}
                              {assinatura.arrependimento.fim
                                ? ` (até ${formatoData(assinatura.arrependimento.fim)})`
                                : ''}
                            </p>
                            <button
                              type="button"
                              onClick={cancelar}
                              disabled={emAcao}
                              className="mt-1 text-[11px] font-semibold text-red-600 hover:underline disabled:opacity-50"
                            >
                              {emAcao
                                ? 'Cancelando…'
                                : 'Cancelar e reembolsar (direito de arrependimento — 7 dias)'}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={cancelar}
                            disabled={emAcao}
                            className="mt-1 text-[11px] font-semibold text-red-600 hover:underline disabled:opacity-50"
                          >
                            {emAcao ? 'Cancelando…' : 'Cancelar assinatura (renovação)'}
                          </button>
                        ))}
                    </div>
                  </div>
                )}

                {atual && plano.id !== 'basico' && !assinado && (
                  <div className="mt-4 rounded-xl bg-white/70 p-3">
                    <p className="text-xs font-semibold text-[#1F1438]">Plano ativo</p>
                    <p className="text-[11px] text-gray-500 leading-relaxed mt-0.5">
                      Ativado manualmente pelo administrador. Para assinar com cobrança automática,
                      entre em contato pelo menu Contato.
                    </p>
                  </div>
                )}

                {podeAssinar(plano.id) && (
                  <button
                    type="button"
                    onClick={() => assinar(plano.id)}
                    disabled={!!planoEmAcao}
                    className="mt-4 w-full flex items-center justify-center gap-2 rounded-xl bg-[#6639A6] py-2.5 text-sm font-bold text-white hover:bg-[#55298a] disabled:opacity-60"
                  >
                    {emAcao ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" /> Abrindo checkout…
                      </>
                    ) : acimaDoAtual(plano.id) ? (
                      <>
                        <CreditCard className="w-4 h-4" /> Fazer upgrade
                      </>
                    ) : (
                      <>
                        <CreditCard className="w-4 h-4" /> Assinar {plano.name}
                      </>
                    )}
                  </button>
                )}

                {downgradePendente && planoDesejado === plano.id && (
                  <div className="mt-4 flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 p-3">
                    <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div className="text-xs leading-relaxed text-amber-800">
                      <p className="font-semibold">Mudança no fim do ciclo</p>
                      <p>
                        Seu plano{' '}
                        {NOME_EXIBICAO[planoAssinado || planoAtual] || planoAssinado || planoAtual}{' '}
                        segue ativo até{' '}
                        {formatoData(assinatura?.periodoFim) || 'o fim do período pago'}; a partir
                        daí, este plano passa a valer.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>

        <div className="mt-6 flex items-start gap-2 rounded-2xl bg-[#F1EAF9] p-4">
          <Crown className="w-4 h-4 text-[#6639A6] shrink-0 mt-0.5" />
          <p className="text-xs text-[#4A247A] leading-relaxed">
            Assine com cartão de crédito pelo checkout seguro do Stripe, em cobrança mensal. Para
            alterar um plano à mão, fale com o administrador pelo menu Contato. O plano Prata
            (lançamentos pelo WhatsApp) chega em breve — por ora, só Básico, Bronze e Ouro.
          </p>
        </div>
      </div>

      <BottomNav />
    </div>
  )
}
