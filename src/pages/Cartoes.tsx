import React, { useState, useEffect } from 'react'
import { AppHeader } from '@/components/AppHeader'
import { BottomNav } from '@/components/BottomNav'
import { LogoLoader } from '@/components/LogoLoader'
import { DIAS_MES_MAX, diaFechamentoValido } from '@/lib/faturas'
import { transacoesService, mesDaFatura, rotuloFatura } from '@/services/transacoes'
import { cartoesService } from '@/services/cartoes'
import { ajusteFechamentoDoMes, salvarAjusteFechamento } from '@/services/fechamentoAjuste'
import type { Cartao, Transacao } from '@/types/financial'
import { CreditCard, Plus, X, Trash2, Pencil, CalendarClock, RotateCcw } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { toast } from '@/hooks/use-toast'
import { formatBRLPublic } from '@/lib/format'
import {
  ExcluirDespesaCartaoDialog,
  pedirExclusaoDespesaCartao,
} from '@/components/ExcluirDespesaCartao'

/**
 * Tela de Cartões — lista os cartões do usuário com o resumo das faturas
 * (mês atual e próximo, já considerando a regra do fechamento) e permite
 * adicionar, EDITAR (nome + dia de fechamento) e definir um ajuste pontual
 * de fechamento só para o mês atual.
 */
export const CartoesPage: React.FC = () => {
  const navigate = useNavigate()
  const [cartoes, setCartoes] = useState<Cartao[]>([])
  const [transacoes, setTransacoes] = useState<Transacao[]>([])
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)

  // Formulário de novo cartão
  const [nomeCartao, setNomeCartao] = useState('')
  const [diaFech, setDiaFech] = useState('10')
  const [mesRefNovo, setMesRefNovo] = useState<'fechamento' | 'abertura'>('fechamento')
  const [saving, setSaving] = useState(false)

  // Edição de cartão existente (nome + dia de fechamento + mês de referência)
  const [editandoId, setEditandoId] = useState<string | null>(null)
  const [nomeEdicao, setNomeEdicao] = useState('')
  const [diaFechEdicao, setDiaFechEdicao] = useState('10')
  const [mesRefEdicao, setMesRefEdicao] = useState<'fechamento' | 'abertura'>('fechamento')
  const [savingEdicao, setSavingEdicao] = useState(false)

  // Ajuste pontual do fechamento (só para o mês atual)
  const [cartaoAjuste, setCartaoAjuste] = useState<Cartao | null>(null)
  const [diaAjuste, setDiaAjuste] = useState('10')
  const [savingAjuste, setSavingAjuste] = useState(false)

  // Exclusão de despesa de cartão (dialog de escopo p/ parceladas)
  const [alvoExclusao, setAlvoExclusao] = useState<Transacao | null>(null)
  const [dialogExclusaoAberto, setDialogExclusaoAberto] = useState(false)

  const load = async () => {
    try {
      const [cs, txs] = await Promise.all([cartoesService.list(), transacoesService.list()])
      setCartoes(cs)
      setTransacoes(txs.filter((t) => Boolean(t.cartao_id)))
    } catch (err) {
      console.error(err)
      toast({ variant: 'destructive', title: 'Erro ao carregar cartões' })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const hoje = new Date()
  const mesAtual = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`
  const proximaData = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1)
  const mesProximo = `${proximaData.getFullYear()}-${String(proximaData.getMonth() + 1).padStart(2, '0')}`

  const faturasDoCartao = (cartaoId: string) => transacoes.filter((t) => t.cartao_id === cartaoId)

  const salvarCartao = async () => {
    const dia = Number(diaFech)
    if (!nomeCartao.trim()) {
      toast({ variant: 'destructive', title: 'Informe o nome do cartão' })
      return
    }
    if (!diaFechamentoValido(dia)) {
      toast({ variant: 'destructive', title: 'Dia de fechamento deve ser entre 1 e 31' })
      return
    }
    setSaving(true)
    try {
      await cartoesService.create({
        nome: nomeCartao.trim(),
        dia_vencimento: dia,
        mes_referencia_fatura: mesRefNovo,
      })
      setNomeCartao('')
      setDiaFech('10')
      setMesRefNovo('fechamento')
      setShowAdd(false)
      toast({ title: 'Cartão adicionado' })
      await load()
    } catch {
      toast({ variant: 'destructive', title: 'Erro ao salvar cartão' })
    } finally {
      setSaving(false)
    }
  }

  const abrirEdicao = (id: string) => {
    navigate(`/editar-transacao/${id}`, { state: { from: '/cartoes' } })
  }

  const iniciarEdicaoCartao = (cartao: Cartao) => {
    setEditandoId(cartao.id)
    setNomeEdicao(cartao.nome)
    setDiaFechEdicao(String(cartao.dia_vencimento))
    setMesRefEdicao(cartao.mes_referencia_fatura || 'fechamento')
  }

  const salvarEdicaoCartao = async () => {
    if (!editandoId) return
    const dia = Number(diaFechEdicao)
    if (!nomeEdicao.trim()) {
      toast({ variant: 'destructive', title: 'Informe o nome do cartão' })
      return
    }
    if (!diaFechamentoValido(dia)) {
      toast({ variant: 'destructive', title: 'Dia de fechamento deve ser entre 1 e 31' })
      return
    }
    setSavingEdicao(true)
    try {
      await cartoesService.update(editandoId, {
        nome: nomeEdicao.trim(),
        dia_vencimento: dia,
        mes_referencia_fatura: mesRefEdicao,
      })
      setEditandoId(null)
      toast({ title: 'Cartão atualizado' })
      await load()
    } catch {
      toast({ variant: 'destructive', title: 'Erro ao salvar cartão' })
    } finally {
      setSavingEdicao(false)
    }
  }

  const abrirAjuste = (cartao: Cartao) => {
    setCartaoAjuste(cartao)
    setDiaAjuste(String(cartao.dia_vencimento))
  }

  const salvarAjuste = async () => {
    if (!cartaoAjuste) return
    const dia = Number(diaAjuste)
    if (!diaFechamentoValido(dia)) {
      toast({ variant: 'destructive', title: 'Dia de fechamento deve ser entre 1 e 31' })
      return
    }
    setSavingAjuste(true)
    try {
      await salvarAjusteFechamento(cartaoAjuste, mesAtual, dia)
      toast({ title: 'Fechamento deste mês ajustado' })
      setCartaoAjuste(null)
      await load()
    } catch {
      toast({ variant: 'destructive', title: 'Erro ao ajustar fechamento' })
    } finally {
      setSavingAjuste(false)
    }
  }

  const reverterAjuste = async (cartao: Cartao) => {
    setSavingAjuste(true)
    try {
      await salvarAjusteFechamento(cartao, mesAtual, null)
      toast({ title: 'Fechamento voltou ao dia padrão' })
      await load()
    } catch {
      toast({ variant: 'destructive', title: 'Erro ao reverter ajuste' })
    } finally {
      setSavingAjuste(false)
    }
  }

  const clicouExcluir = async (t: Transacao) => {
    const pedido = await pedirExclusaoDespesaCartao(t)
    if (pedido.tipo === 'dialog') {
      setAlvoExclusao(pedido.transacao)
      setDialogExclusaoAberto(true)
    } else if (pedido.ids.length > 0) {
      removerDaLista(pedido.ids)
    }
  }

  const removerDaLista = (ids: string[]) => {
    setTransacoes((prev) => prev.filter((t) => !ids.includes(t.id)))
  }

  const excluirCartao = async (id: string) => {
    if (!confirm('Excluir este cartão? Os lançamentos dele continuarão no extrato.')) return
    try {
      await cartoesService.delete(id)
      toast({ title: 'Cartão excluído' })
      await load()
    } catch {
      toast({ variant: 'destructive', title: 'Erro ao excluir cartão' })
    }
  }

  return (
    <div className="min-h-screen bg-[#F6F3FB] text-[#1F1438] pb-24">
      <AppHeader />

      <main className="max-w-md mx-auto px-4 pt-4 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-base font-black text-[#1F1438] flex items-center gap-1.5">
              <CreditCard className="w-4 h-4 text-[#6639A6]" />
              Meus Cartões
            </h1>
            <p className="text-xs text-gray-500">
              Faturas com gastos a partir do fechamento caindo no mês seguinte
            </p>
          </div>
          <button
            onClick={() => setShowAdd((v) => !v)}
            className="flex items-center gap-1 bg-[#6639A6] hover:bg-[#4A247A] text-white text-xs font-bold px-3 py-2 rounded-xl transition-colors"
          >
            <Plus className="w-4 h-4" /> Adicionar
          </button>
        </div>

        {showAdd && (
          <section className="bg-white rounded-3xl p-5 shadow-[0_4px_24px_rgba(102,57,166,0.06)] border border-[#EBE4F5]">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-black text-[#1F1438]">Adicionar cartão</h2>
              <button
                onClick={() => setShowAdd(false)}
                className="p-1 rounded-full hover:bg-gray-100"
                aria-label="Fechar formulário"
              >
                <X className="w-4 h-4 text-gray-500" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-gray-600">Nome do cartão *</label>
                <input
                  value={nomeCartao}
                  onChange={(e) => setNomeCartao(e.target.value)}
                  placeholder="Ex.: Nubank, Itaú…"
                  className="w-full mt-1 rounded-xl border border-[#ECE6F2] bg-[#FAF8FC] px-3 py-2.5 text-sm outline-none focus:border-[#6639A6]"
                />
              </div>
              <div>
                <label htmlFor="dia-fech-novo" className="text-xs font-semibold text-gray-600">
                  Dia do fechamento *
                </label>
                <input
                  id="dia-fech-novo"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={DIAS_MES_MAX}
                  value={diaFech}
                  onChange={(e) => setDiaFech(e.target.value)}
                  className="w-full mt-1 rounded-xl border border-[#ECE6F2] bg-[#FAF8FC] px-3 py-2.5 text-sm outline-none focus:border-[#6639A6]"
                />
                <p className="text-[11px] text-gray-400 mt-1">
                  Compras feitas a partir desse dia caem na fatura do mês seguinte. Dias 29, 30 e 31
                  valem como o último dia nos meses menores.
                </p>
              </div>
              <MesReferenciaField
                idPrefixo="mes-ref-novo"
                valor={mesRefNovo}
                onChange={setMesRefNovo}
              />
              <button
                onClick={() => void salvarCartao()}
                disabled={saving}
                className="w-full bg-[#6639A6] hover:bg-[#4A247A] disabled:opacity-60 text-white font-semibold py-3 rounded-xl transition-colors"
              >
                {saving ? 'Salvando…' : 'Salvar cartão'}
              </button>
            </div>
          </section>
        )}

        {loading ? (
          <div className="bg-white rounded-3xl p-8 text-center border border-[#EBE4F5]">
            <LogoLoader size={48} />
          </div>
        ) : cartoes.length === 0 ? (
          <div className="bg-white rounded-3xl p-8 text-center border border-[#EBE4F5]">
            <div className="w-14 h-14 rounded-full bg-purple-100 text-[#6639A6] flex items-center justify-center mx-auto mb-3">
              <CreditCard className="w-7 h-7" />
            </div>
            <p className="text-xs font-bold text-gray-700">Nenhum cartão cadastrado</p>
            <p className="text-[11px] text-gray-500 mt-1 max-w-[240px] mx-auto">
              Toque em "Adicionar" para cadastrar um cartão e lançar gastos no crédito.
            </p>
          </div>
        ) : (
          cartoes.map((cartao) => {
            const doCartao = faturasDoCartao(cartao.id)
            const faturaAtual = doCartao.filter((t) => mesDaFatura(t, [cartao]) === mesAtual)
            const faturaProxima = doCartao.filter((t) => mesDaFatura(t, [cartao]) === mesProximo)
            const soma = (list: Transacao[]) => list.reduce((acc, t) => acc + t.valor, 0)
            const ajuste = ajusteFechamentoDoMes(cartao, mesAtual)
            const editando = editandoId === cartao.id
            return (
              <div key={cartao.id} className="space-y-3">
                {/* Cartão */}
                <div
                  className="rounded-3xl p-5 text-white shadow-md"
                  style={{
                    background: `linear-gradient(135deg, ${cartao.cor || '#6639A6'}, ${cartao.cor || '#6639A6'}CC)`,
                  }}
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-sm font-black">{cartao.nome}</p>
                      <p className="text-[11px] text-white/80 mt-0.5">
                        Fechamento: dia {cartao.dia_vencimento}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => void excluirCartao(cartao.id)}
                        className="p-1 text-white/60 hover:text-white transition"
                        title="Excluir cartão"
                        aria-label={`Excluir cartão ${cartao.nome}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => iniciarEdicaoCartao(cartao)}
                        className="p-1 text-white/60 hover:text-white transition"
                        title="Editar cartão"
                        aria-label={`Editar cartão ${cartao.nome}`}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <CreditCard className="w-6 h-6 text-white/70" aria-hidden="true" />
                    </div>
                  </div>
                  <p className="text-[10px] text-white/70 mt-3 leading-snug">
                    Compras feitas a partir do dia {cartao.dia_vencimento} caem na fatura do mês
                    seguinte.
                  </p>
                </div>

                {/* Edição do cartão (nome + dia de fechamento) */}
                {editando && (
                  <section className="bg-white rounded-3xl p-5 shadow-[0_4px_24px_rgba(102,57,166,0.06)] border border-[#EBE4F5]">
                    <div className="flex items-center justify-between mb-3">
                      <h2 className="text-sm font-black text-[#1F1438]">Editar cartão</h2>
                      <button
                        onClick={() => setEditandoId(null)}
                        className="p-1 rounded-full hover:bg-gray-100"
                        aria-label="Fechar edição"
                      >
                        <X className="w-4 h-4 text-gray-500" />
                      </button>
                    </div>
                    <div className="space-y-3">
                      <div>
                        <label className="text-xs font-semibold text-gray-600">
                          Nome do cartão *
                        </label>
                        <input
                          value={nomeEdicao}
                          onChange={(e) => setNomeEdicao(e.target.value)}
                          className="w-full mt-1 rounded-xl border border-[#ECE6F2] bg-[#FAF8FC] px-3 py-2.5 text-sm outline-none focus:border-[#6639A6]"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="dia-fech-edicao"
                          className="text-xs font-semibold text-gray-600"
                        >
                          Dia do fechamento *
                        </label>
                        <input
                          id="dia-fech-edicao"
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={DIAS_MES_MAX}
                          value={diaFechEdicao}
                          onChange={(e) => setDiaFechEdicao(e.target.value)}
                          className="w-full mt-1 rounded-xl border border-[#ECE6F2] bg-[#FAF8FC] px-3 py-2.5 text-sm outline-none focus:border-[#6639A6]"
                        />
                        <p className="text-[11px] text-gray-400 mt-1">
                          A partir de agora, compras feitas a partir desse dia caem na fatura do mês
                          seguinte. Dias 29, 30 e 31 valem como o último dia nos meses menores.
                          Lançamentos já feitos não mudam de fatura — a nova data vale só para os
                          próximos.
                        </p>
                      </div>
                      <MesReferenciaField
                        idPrefixo="mes-ref-edicao"
                        valor={mesRefEdicao}
                        onChange={setMesRefEdicao}
                      />
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => setEditandoId(null)}
                          className="flex-1 py-3 text-xs font-bold text-[#6639A6] rounded-2xl bg-[#F1EAF9] hover:bg-[#E3D5F5] transition"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={() => void salvarEdicaoCartao()}
                          disabled={savingEdicao}
                          className="flex-1 py-3 text-xs font-bold text-white rounded-2xl bg-[#6639A6] hover:bg-[#522c8a] disabled:opacity-60 transition"
                        >
                          {savingEdicao ? 'Salvando…' : 'Salvar alterações'}
                        </button>
                      </div>
                    </div>
                  </section>
                )}

                {/* Ajuste de fechamento só para o mês atual */}
                {cartaoAjuste?.id === cartao.id ? (
                  <section className="bg-white rounded-3xl p-5 shadow-[0_4px_24px_rgba(102,57,166,0.06)] border border-[#EBE4F5]">
                    <div className="flex items-center justify-between mb-3">
                      <h2 className="text-sm font-black text-[#1F1438]">
                        Fechamento deste mês ({rotuloFatura(mesAtual)})
                      </h2>
                      <button
                        onClick={() => setCartaoAjuste(null)}
                        className="p-1 rounded-full hover:bg-gray-100"
                        aria-label="Fechar ajuste"
                      >
                        <X className="w-4 h-4 text-gray-500" />
                      </button>
                    </div>
                    <div className="space-y-3">
                      <div>
                        <label
                          htmlFor="dia-fech-ajuste"
                          className="text-xs font-semibold text-gray-600"
                        >
                          Dia do fechamento de {rotuloFatura(mesAtual)}
                        </label>
                        <input
                          id="dia-fech-ajuste"
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={DIAS_MES_MAX}
                          value={diaAjuste}
                          onChange={(e) => setDiaAjuste(e.target.value)}
                          className="w-full mt-1 rounded-xl border border-[#ECE6F2] bg-[#FAF8FC] px-3 py-2.5 text-sm outline-none focus:border-[#6639A6]"
                        />
                        <p className="text-[11px] text-gray-400 mt-1">
                          Ajuste pontual para {rotuloFatura(mesAtual)}: quando o banco antecipa ou
                          atrasa o fechamento (fim de semana, feriado). Os meses seguintes voltam ao
                          dia padrão ({cartao.dia_vencimento}).
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => void reverterAjuste(cartao)}
                          disabled={savingAjuste}
                          className="flex items-center justify-center gap-1.5 flex-1 py-3 text-xs font-bold text-[#6639A6] rounded-2xl bg-[#F1EAF9] hover:bg-[#E3D5F5] disabled:opacity-60 transition"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Voltar ao padrão
                        </button>
                        <button
                          type="button"
                          onClick={() => void salvarAjuste()}
                          disabled={savingAjuste}
                          className="flex-1 py-3 text-xs font-bold text-white rounded-2xl bg-[#6639A6] hover:bg-[#522c8a] disabled:opacity-60 transition"
                        >
                          {savingAjuste ? 'Salvando…' : 'Aplicar ajuste'}
                        </button>
                      </div>
                    </div>
                  </section>
                ) : (
                  ajuste && (
                    <div className="flex items-center justify-between gap-2 bg-white rounded-2xl border border-[#EBE4F5] px-4 py-3">
                      <p className="text-[11px] text-gray-600 flex items-center gap-1.5 min-w-0">
                        <CalendarClock className="w-3.5 h-3.5 text-[#6639A6] shrink-0" />
                        <span className="truncate">
                          Fechamento de {rotuloFatura(mesAtual)} ajustado para o dia{' '}
                          {ajuste.getDate()}
                        </span>
                      </p>
                      <button
                        type="button"
                        onClick={() => void reverterAjuste(cartao)}
                        disabled={savingAjuste}
                        className="flex items-center gap-1 text-[11px] font-bold text-[#6639A6] hover:underline shrink-0 disabled:opacity-60"
                      >
                        <RotateCcw className="w-3 h-3" /> Reverter
                      </button>
                    </div>
                  )
                )}

                {/* Botão de abrir o ajuste do mês */}
                {cartaoAjuste?.id !== cartao.id && (
                  <button
                    type="button"
                    onClick={() => abrirAjuste(cartao)}
                    className="w-full flex items-center justify-center gap-1.5 text-[11px] font-bold text-[#6639A6] bg-white border border-[#EBE4F5] rounded-2xl py-2.5 hover:bg-[#F6F3FB] transition"
                  >
                    <CalendarClock className="w-3.5 h-3.5" />
                    Ajustar fechamento deste mês
                  </button>
                )}

                {/* Fatura atual */}
                <FaturaCard
                  titulo={`${cartao.nome} · Fatura ${rotuloFatura(mesAtual)}`}
                  itens={faturaAtual}
                  total={soma(faturaAtual)}
                  onEditar={abrirEdicao}
                  onExcluir={clicouExcluir}
                />

                {/* Fatura do próximo mês */}
                <FaturaCard
                  titulo={`${cartao.nome} · Fatura ${rotuloFatura(mesProximo)}`}
                  itens={faturaProxima}
                  total={soma(faturaProxima)}
                  onEditar={abrirEdicao}
                  onExcluir={clicouExcluir}
                />
              </div>
            )
          })
        )}
      </main>

      <ExcluirDespesaCartaoDialog
        transacao={alvoExclusao}
        open={dialogExclusaoAberto}
        onOpenChange={setDialogExclusaoAberto}
        onExcluidas={removerDaLista}
      />

      <BottomNav />
    </div>
  )
}

/**
 * Seletor "mês de início / mês final" da fatura (campo mes_referencia_fatura
 * do cartão): define em qual mês do extrato a fatura aparece.
 */
const MesReferenciaField: React.FC<{
  idPrefixo: string
  valor: 'fechamento' | 'abertura'
  onChange: (v: 'fechamento' | 'abertura') => void
}> = ({ idPrefixo, valor, onChange }) => {
  const opcoes: Array<{ valor: 'fechamento' | 'abertura'; titulo: string; texto: string }> = [
    {
      valor: 'fechamento',
      titulo: 'Mês final (fechamento)',
      texto: 'A fatura entra no extrato do mês em que ela FECHA.',
    },
    {
      valor: 'abertura',
      titulo: 'Mês de início (abertura)',
      texto:
        'A fatura entra no extrato do mês em que o ciclo se ABRE — vale quando a maioria dos ' +
        'dias do ciclo cai nesse mês.',
    },
  ]
  return (
    <fieldset>
      <legend className="text-xs font-semibold text-gray-600">Fatura entra no extrato *</legend>
      <div className="mt-1 space-y-2">
        {opcoes.map((op) => {
          const id = `${idPrefixo}-${op.valor}`
          return (
            <label
              key={op.valor}
              htmlFor={id}
              className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 cursor-pointer transition ${
                valor === op.valor
                  ? 'border-[#6639A6] bg-[#F6F3FB]'
                  : 'border-[#ECE6F2] bg-[#FAF8FC]'
              }`}
            >
              <input
                id={id}
                type="radio"
                name={idPrefixo}
                value={op.valor}
                checked={valor === op.valor}
                onChange={() => onChange(op.valor)}
                className="mt-0.5 accent-[#6639A6]"
              />
              <span className="min-w-0">
                <span className="block text-xs font-bold text-[#1F1438]">{op.titulo}</span>
                <span className="block text-[11px] text-gray-500">{op.texto}</span>
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

const FaturaCard: React.FC<{
  titulo: string
  itens: Transacao[]
  total: number
  onEditar: (id: string) => void
  onExcluir: (t: Transacao) => void
}> = ({ titulo, itens, total, onEditar, onExcluir }) => (
  <section className="bg-white rounded-3xl p-5 shadow-[0_4px_24px_rgba(102,57,166,0.06)] border border-[#EBE4F5]">
    <div className="flex items-center justify-between mb-2">
      <h3 className="text-sm font-black text-[#6639A6]">{titulo}</h3>
    </div>
    {itens.length === 0 ? (
      <p className="py-4 text-center text-xs text-gray-400">Nenhum gasto nesta fatura.</p>
    ) : (
      <div className="divide-y divide-gray-100">
        {itens.map((t) => (
          <div key={t.id} className="flex items-center justify-between py-2.5 gap-2">
            <span className="text-xs font-semibold text-[#1F1438] truncate min-w-0">
              {t.descricao}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                className="p-1 rounded-full text-gray-400 hover:text-rose-600 hover:bg-rose-50 transition"
                aria-label={`Excluir ${t.descricao}`}
                title="Excluir despesa"
                onClick={() => onExcluir(t)}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                className="p-1 rounded-full text-gray-400 hover:text-[#6639A6] hover:bg-[#F1EAF9] transition"
                aria-label={`Editar ${t.descricao}`}
                title="Editar despesa"
                onClick={() => onEditar(t.id)}
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <span className="text-xs font-black text-rose-600 tabular-nums">
                − {formatBRLPublic(t.valor)}
              </span>
            </div>
          </div>
        ))}
      </div>
    )}
    <div className="pt-3 mt-1 border-t border-gray-100">
      <span className="text-[11px] text-gray-500 font-semibold">Total</span>
      <p className="text-sm font-black text-[#1D4ED8]">{formatBRLPublic(total)}</p>
    </div>
  </section>
)
