import React, { useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { rotuloMes, rotuloMesCurto, rotuloVariacao, type MesCorrecao } from '@/lib/incc'

/** Média das variações estimadas da cadeia (para o resumo dos meses estimados). */
export const mediaEstimativa = (cadeia: MesCorrecao[]): number => {
  const est = cadeia.filter((c) => c.estimado)
  if (est.length === 0) return 0
  return est.reduce((s, c) => s + c.variacao, 0) / est.length
}

/** Mês-índice do primeiro mês estimado da cadeia (ex.: "dez/2026"). */
export const primeiroMesEstimado = (cadeia: MesCorrecao[]): string => {
  const primeiro = cadeia.find((c) => c.estimado)
  return primeiro ? rotuloMes(primeiro.mesIndice) : ''
}

const classesChip = (estimado: boolean) =>
  `inline-flex items-center gap-1 text-[10px] font-medium rounded-full px-2 py-0.5 border ${
    estimado
      ? 'text-amber-700 bg-amber-50 border-amber-200'
      : 'text-[#4A247A] bg-[#F1EAF9] border-[#E1D5F0]'
  }`

/**
 * Decomposição mês a mês da correção composta de uma parcela.
 * Por padrão mostra apenas os chips de índices REAIS e um único chip-resumo
 * âmbar com a contagem dos meses estimados ("+ 26 meses · INCC estimado
 * (média 0,57%/mês)"). Tocar no resumo expande a cadeia completa; tocar de
 * novo recolhe. Sem meses estimados, mostra a cadeia direto, sem botão.
 */
export const CadeiaINCC: React.FC<{ cadeia: MesCorrecao[] }> = ({ cadeia }) => {
  const [expandida, setExpandida] = useState(false)
  const temEstimados = cadeia.some((c) => c.estimado)

  const chip = (c: MesCorrecao) => (
    <span
      key={c.mes}
      title={`${rotuloMes(c.mes)} aplica o INCC de ${rotuloMes(c.mesIndice)}${c.estimado ? ' (estimado — ainda não divulgado, média do ano)' : ''}`}
      className={classesChip(c.estimado)}
    >
      {rotuloMesCurto(c.mes)} · INCC {rotuloMes(c.mesIndice)} {rotuloVariacao(c.variacao)}
      {c.estimado && ' · est.'}
    </span>
  )

  // Sem estimados (ou cadeia vazia): todos os chips direto, sem botão.
  if (!temEstimados) {
    return <div className="flex flex-wrap gap-1.5 mt-1.5">{cadeia.map((c) => chip(c))}</div>
  }

  const qtdeEstimados = cadeia.filter((c) => c.estimado).length

  if (expandida) {
    return (
      <div className="flex flex-wrap gap-1.5 mt-1.5">
        {cadeia.map((c) => chip(c))}
        <button
          type="button"
          onClick={() => setExpandida(false)}
          aria-expanded
          className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#6639A6] px-2 py-1 rounded-full hover:bg-[#F1EAF9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6639A6]"
        >
          <ChevronUp className="w-3 h-3" aria-hidden="true" />
          ver menos
        </button>
      </div>
    )
  }

  return (
    <div className="flex flex-wrap gap-1.5 mt-1.5">
      {cadeia.filter((c) => !c.estimado).map((c) => chip(c))}
      <button
        type="button"
        onClick={() => setExpandida(true)}
        aria-expanded={false}
        title={`${qtdeEstimados} ${qtdeEstimados === 1 ? 'mês' : 'meses'} com índice ainda não divulgado, estimado pela média do ano — toque para ver a cadeia completa`}
        className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2.5 py-1 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
      >
        + {qtdeEstimados} {qtdeEstimados === 1 ? 'mês' : 'meses'} · INCC estimado (média{' '}
        {rotuloVariacao(mediaEstimativa(cadeia))}/mês)
        <ChevronDown className="w-3 h-3" aria-hidden="true" />
      </button>
    </div>
  )
}
