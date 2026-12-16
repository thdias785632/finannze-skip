import type { Imovel, ParcelaFluxo, FluxoImovel } from '@/types/financial'

/**
 * Cálculo de correção INCC para os fluxos de um imóvel.
 *
 * REGRA DE NEGÓCIO (fonte da verdade — definida pelo usuário, MÉTODO COMPOSTO
 * igual ao da construtora):
 *
 * 1. CARREGO = número de meses entre a assinatura do contrato do imóvel
 *    (mês-base) e o mês de vencimento da parcela.
 *    Ex.: contrato nov/2026, parcela jan/2027 → 2 meses de carrego.
 *
 * 2. CADA MÊS DO CICLO usa o INCC de DOIS MESES ANTES dele (INCC-2) e a
 *    correção é CUMULATIVA mês a mês (juros sobre juros), como no extrato da
 *    construtora. Parcela jan/2027 (contrato nov/2026):
 *      dez/2026 aplica INCC out/2026 (0,37%)  → 8000 × 1,0037
 *      jan/2027 aplica INCC nov/2026 (0,19%)  → × 1,0019 = R$ 8.044,86
 *    Ou seja: valor_corrigido = base × Π(1 + i_m) para cada mês m do ciclo.
 *    Não há pró-rata nem taxa única multiplicada pelos meses de carrego.
 *
 * 3. FALLBACK: se o INCC de um mês da cadeia ainda NÃO foi divulgado, usa a
 *    MÉDIA do INCC do ano corrente como estimativa para aquele mês e marca a
 *    parcela como ESTIMADA (fica definitiva quando os índices reais saem).
 *
 * 4. SEM PRÓ-RATA: a primeira parcela do ciclo pode sair com valor maior —
 *    aceito explicitamente pelo usuário (método da construtora).
 *
 * 5. Os índices vêm da API pública do Banco Central (série SGS 192, INCC) e
 *    ficam gravados na coleção `indices_incc` do PocketBase.
 */

export interface IndiceINCC {
  [mes: string]: number // "YYYY-MM" → variação % mensal
}

/** Um mês do ciclo de correção composto (juros sobre juros, INCC-2). */
export interface MesCorrecao {
  /** mês do ciclo que recebe a correção, "YYYY-MM" */
  mes: string
  /** mês do INCC aplicado nesse mês (mês do ciclo − defasagem), "YYYY-MM" */
  mesIndice: string
  /** variação % aplicada (índice real ou média estimada) */
  variacao: number
  /** true quando o índice foi estimado pela média (ainda não divulgado) */
  estimado: boolean
  /** fator do mês (1 + variacao/100) */
  fatorMes: number
  /** fator acumulado até este mês (produto dos fatores do ciclo) */
  fatorAcumulado: number
}

export interface ParcelaCalculada {
  parcela: ParcelaFluxo
  /** Cadeia mês a mês da correção composta (um item por mês do ciclo). */
  cadeia: MesCorrecao[]
  /** fator de correção total aplicado (1.0 = sem correção) */
  fator: number
  /** valor base da parcela (sem correção) */
  valorBase: number
  /** correção monetária em R$ (valorCorrigido − valorBase) */
  correcao: number
  /** valor corrigido (real quando todos os índices existem; estimado caso contrário) */
  valorCorrigido: number
  /** true quando algum índice da cadeia ainda não foi divulgado (valor é estimativa) */
  estimado: boolean
  /** mês de vencimento da parcela, "YYYY-MM" */
  mesVenc: string
  /** meses de carrego: meses entre a assinatura do contrato e o vencimento */
  mesesCarrego: number
  /** mês-base do contrato usado na cadeia, "YYYY-MM" */
  mesBase: string
}

export interface FluxoCalculado {
  fluxo: FluxoImovel
  parcelas: ParcelaCalculada[]
  totalBase: number
  totalCorrigido: number
  totalPago: number
  totalRestante: number
  qtdePaga: number
  estimado: boolean
}

export interface ImovelCalculado {
  imovel: Imovel
  fluxos: FluxoCalculado[]
  totalPago: number
  totalRestante: number
  /** Soma corrigida de tudo que falta pagar (saldo a pagar) */
  saldoCorrigido: number
  /** "Saldo a pagar" da tela — usado no cartão roxo */
  totalContrato: number
  totalParcelas: number
  parcelasPagas: number
  /** Próxima parcela não paga (a mais próxima no tempo) */
  proxima?: ParcelaCalculada
  estimado: boolean
}

/** trava de previsibilidade: padrão de meses antes do vencimento (editável por imóvel) */
export const TRAVA_INCC_MESES_PADRAO = 2

/** mês atual no formato "YYYY-MM" */
export const mesAtual = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export const mesAnterior = (mes: string, n = 1): string => {
  const [y, m] = mes.split('-').map(Number)
  const d = new Date(y, m - 1 - n, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** diferença em meses entre dois meses "YYYY-MM" (ate − de) */
export const diferencaMeses = (de: string, ate: string): number => {
  const [y1, m1] = de.split('-').map(Number)
  const [y2, m2] = ate.split('-').map(Number)
  return y2 * 12 + m2 - (y1 * 12 + m1)
}

/**
 * Mês-base do contrato (assinatura) em "YYYY-MM": prioriza `mes_base_incc`
 * e cai para a data do contrato quando o campo não foi preenchido.
 */
export const mesBaseContrato = (imovel: Imovel): string => {
  if (imovel.mes_base_incc) return imovel.mes_base_incc.slice(0, 7)
  if (imovel.data_contrato) {
    const d = new Date(imovel.data_contrato)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  }
  return ''
}

/**
 * Média do INCC do ANO CORRENTE — usada como estimativa para índices que o
 * Banco Central ainda não divulgou. Calculada dinamicamente dos índices reais
 * já gravados no banco; quando o ano corrente ainda não tem nenhum índice,
 * usa a média dos últimos 12 índices disponíveis (nunca valor fixo).
 */
export const mediaInccAnoCorrente = (indices: IndiceINCC): number => {
  const ano = new Date().getFullYear()
  const vars: number[] = []
  for (let m = 1; m <= 12; m++) {
    const chave = `${ano}-${String(m).padStart(2, '0')}`
    if (indices[chave] != null) vars.push(indices[chave])
  }
  if (vars.length > 0) return vars.reduce((a, b) => a + b, 0) / vars.length

  // Fallback: últimos 12 índices reais disponíveis (mais recentes primeiro)
  const maisRecentes = Object.keys(indices)
    .filter((k) => indices[k] != null)
    .sort()
    .slice(-12)
  if (maisRecentes.length === 0) return 0
  return maisRecentes.reduce((s, k) => s + indices[k], 0) / maisRecentes.length
}

/**
 * Corrige uma parcela pelo MÉTODO COMPOSTO (igual ao da construtora):
 *
 *   mesesCarrego = meses entre a assinatura do contrato e o vencimento
 *   para cada mês m do ciclo (mês-base+1 … vencimento):
 *     índice usado = INCC de (m − defasagem) [padrão 2], ou a média do ano
 *     corrente quando esse índice ainda não foi divulgado (estimado)
 *   correção = valor_base × Π(1 + i_m)   (juros sobre juros, sem pró-rata)
 */
export const calcularParcela = (
  parcela: ParcelaFluxo,
  imovel: Imovel,
  indices: IndiceINCC,
  mediaAnoCorrente: number,
  mesesReferencia: number = TRAVA_INCC_MESES_PADRAO,
): ParcelaCalculada => {
  const venc = new Date(parcela.vencimento)
  const mesVenc = `${venc.getFullYear()}-${String(venc.getMonth() + 1).padStart(2, '0')}`

  // CARREGO: meses entre a assinatura do contrato e o vencimento
  const mesBase = mesBaseContrato(imovel)
  const mesesCarrego = mesBase && mesBase < mesVenc ? diferencaMeses(mesBase, mesVenc) : 0

  // Cadeia composta: um fator por mês do ciclo, cada um com seu INCC-2
  const cadeia: MesCorrecao[] = []
  for (let i = 1; i <= mesesCarrego; i++) {
    const mes = mesAnterior(mesVenc, mesesCarrego - i)
    const mesIndice = mesAnterior(mes, mesesReferencia)
    const real = indices[mesIndice]
    const estimado = real == null
    const variacao = estimado ? mediaAnoCorrente : real
    cadeia.push({
      mes,
      mesIndice,
      variacao,
      estimado,
      fatorMes: 1 + variacao / 100,
      fatorAcumulado: 1, // preenchido abaixo
    })
  }
  let acum = 1
  for (const c of cadeia) {
    acum *= c.fatorMes
    c.fatorAcumulado = acum
  }

  const fator = acum
  const valorCorrigido = parcela.valor_base * fator

  return {
    parcela,
    cadeia,
    fator,
    valorBase: parcela.valor_base,
    correcao: valorCorrigido - parcela.valor_base,
    valorCorrigido,
    estimado: cadeia.some((c) => c.estimado),
    mesVenc,
    mesesCarrego,
    mesBase,
  }
}

export const calcularFluxo = (
  fluxo: FluxoImovel,
  parcelas: ParcelaFluxo[],
  imovel: Imovel,
  indices: IndiceINCC,
  mediaAnoCorrente: number,
  mesesReferencia: number = TRAVA_INCC_MESES_PADRAO,
): FluxoCalculado => {
  const calculadas = parcelas
    .filter((p) => p.fluxo_id === fluxo.id)
    .sort((a, b) => a.vencimento.localeCompare(b.vencimento))
    .map((p) => calcularParcela(p, imovel, indices, mediaAnoCorrente, mesesReferencia))

  const totalBase = calculadas.reduce((s, p) => s + p.valorBase, 0)
  const totalCorrigido = calculadas.reduce((s, p) => s + p.valorCorrigido, 0)
  const totalPago = calculadas
    .filter((p) => p.parcela.pago)
    .reduce((s, p) => s + p.valorCorrigido, 0)
  const totalRestante = calculadas
    .filter((p) => !p.parcela.pago)
    .reduce((s, p) => s + p.valorCorrigido, 0)

  return {
    fluxo,
    parcelas: calculadas,
    totalBase,
    totalCorrigido,
    totalPago,
    totalRestante,
    qtdePaga: calculadas.filter((p) => p.parcela.pago).length,
    estimado: calculadas.some((p) => p.estimado),
  }
}

export const calcularImovel = (
  imovel: Imovel,
  fluxos: FluxoImovel[],
  parcelas: ParcelaFluxo[],
  indices: IndiceINCC,
): ImovelCalculado => {
  const media = mediaInccAnoCorrente(indices)
  const mesesRef = imovel.incc_meses_referencia ?? TRAVA_INCC_MESES_PADRAO
  const fluxosCalc = fluxos
    .slice()
    .sort((a, b) => (a.ordem ?? 99) - (b.ordem ?? 99))
    .map((f) => calcularFluxo(f, parcelas, imovel, indices, media, mesesRef))

  const todas = fluxosCalc.flatMap((f) => f.parcelas)
  const totalPago = todas.filter((p) => p.parcela.pago).reduce((s, p) => s + p.valorCorrigido, 0)
  const totalRestante = todas
    .filter((p) => !p.parcela.pago)
    .reduce((s, p) => s + p.valorCorrigido, 0)
  const totalParcelas = todas.length
  const parcelasPagas = todas.filter((p) => p.parcela.pago).length
  const proxima = todas
    .filter((p) => !p.parcela.pago)
    .sort((a, b) => a.parcela.vencimento.localeCompare(b.parcela.vencimento))[0]

  return {
    imovel,
    fluxos: fluxosCalc,
    totalPago,
    totalRestante,
    saldoCorrigido: totalRestante,
    totalContrato: totalPago + totalRestante,
    totalParcelas,
    parcelasPagas,
    proxima,
    estimado: fluxosCalc.some((f) => f.estimado),
  }
}

/** Formata "2027-01" como "jan/2027" */
export const rotuloMes = (mes: string): string => {
  const [y, m] = mes.split('-').map(Number)
  const nomes = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
  return `${nomes[(m || 1) - 1]}/${y}`
}

/** Formata "2027-01" como "jan" (sem ano) — para a cadeia mês a mês */
export const rotuloMesCurto = (mes: string): string => {
  const m = Number(mes.split('-')[1])
  const nomes = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
  return nomes[(m || 1) - 1] ?? ''
}

/** Formata 0.19 como "0,19%" (padrão pt-BR, para exibição do índice) */
export const rotuloVariacao = (variacao: number): string =>
  `${variacao.toFixed(2).replace('.', ',')}%`
