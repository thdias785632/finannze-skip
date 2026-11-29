/// <reference lib="dom" />
/**
 * Faturas de cartão — utilitários centrais (compartilhados por Extrato,
 * Cartões, Dashboard, edição de transação e PDF).
 *
 * Vocabulário (o mesmo que o usuário vê na tela de Cartões):
 *  - DIA DE FECHAMENTO: o dia do mês em que a fatura fecha (cartao.dia_vencimento,
 *    agora 1-31; quando o dia não existe no mês — 29/30/31 em fevereiro etc. —
 *    vale o último dia do mês).
 *  - CICLO da fatura do mês de fechamento M: vai do dia seguinte ao fechamento
 *    de M-1 até o fechamento de M (ex.: fechamento dia 3 → ciclo de 04/11 a 03/12).
 *  - MÊS DE ABERTURA do ciclo: o mês em que o ciclo começa (M-1, no exemplo).
 *
 * Inteligência de contagem de dias (regra do dono, 0.0.117): com a opção
 * "mês de abertura", a fatura só entra no extrato do mês em que o ciclo ABRE
 * quando a maioria dos dias do ciclo cai nele. Fechamento dia 3 → ciclo
 * 04/11–03/12 tem 27 dias em novembro e 3 em dezembro → fatura de novembro.
 * Fechamento dia 28 → ciclo 29/11–28/12 tem 2 dias em novembro e 28 em
 * dezembro → fatura de dezembro (não faz sentido aparecer no mês 1 com 2 dias).
 *
 * Configurações por cartão gravadas no banco:
 *  - dia_vencimento: dia do fechamento (1-31).
 *  - mes_referencia_fatura: quando a fatura entra no extrato:
 *      'fechamento' (padrão) → a fatura entra no mês em que ela FECHA
 *      'abertura'            → a fatura entra no mês em que o ciclo se ABRE
 *                              (com a contagem de dias acima decidindo)
 */

export const DIAS_MES_MAX = 31

/** Dias que o mês "YYYY-MM" tem de fato (28, 29, 30 ou 31). */
export const diasNoMes = (mes: string): number => {
  const [ano, m] = mes.split('-').map(Number)
  return new Date(ano, m, 0).getDate()
}

/** Validação de dia de fechamento: 1 a 31 (o dia 29/30/31 inexiste em alguns meses). */
export const diaFechamentoValido = (dia: number): boolean =>
  Number.isInteger(dia) && dia >= 1 && dia <= DIAS_MES_MAX

/**
 * Dia de fechamento EFETIVO do cartão no mês informado:
 * `diasNoMes(mes)` quando o dia escolhido (28/29/30/31) não existe naquele mês
 * (ex.: fechamento dia 31 em fevereiro = dia 28).
 */
export const diaFechamentoNoMes = (diaEscolhido: number, mes: string): number =>
  Math.min(Math.max(1, Math.round(diaEscolhido)), diasNoMes(mes))

/** Soma n meses a "YYYY-MM" (sem clamp de dia — trabalha só com ano/mês). */
export const somaMes = (mes: string, n: number): string => {
  const [ano, m] = mes.split('-').map(Number)
  const d = new Date(ano, m - 1 + n, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export interface CartaoConfig {
  id: string
  /** Dia do fechamento escolhido (1-31). */
  dia_vencimento: number
  /** Ajuste pontual do fechamento — data completa "YYYY-MM-DD" (um mês só). */
  fechamento_ajustado?: string
  /** Quando a fatura entra no extrato: no mês em que fecha ('fechamento') ou no mês em que abre ('abertura'). */
  mes_referencia_fatura?: 'fechamento' | 'abertura'
}

/**
 * Data de fechamento (YYYY-MM-DD) do cartão que delimita o fim do ciclo da
 * fatura do mês informado. O ciclo começa no fechamento do mês anterior.
 * Com ajuste pontual vigente para o mês, é ele que vale.
 */
export const dataFechamentoDoMes = (
  cartao: CartaoConfig,
  mes: string,
): { data: string; dia: number } => {
  const ajuste = dataAjusteVigente(cartao, mes)
  if (ajuste) return { data: ajuste, dia: Number(ajuste.slice(8, 10)) }
  const dia = diaFechamentoNoMes(cartao.dia_vencimento, mes)
  return { data: `${mes}-${String(dia).padStart(2, '0')}`, dia }
}

/** Data "YYYY-MM-DD" do ajuste pontual vigente para o mês (ou null). */
export const dataAjusteVigente = (cartao: CartaoConfig, mes: string): string | null => {
  if (!cartao.fechamento_ajustado) return null
  return cartao.fechamento_ajustado.slice(0, 10) === mes
    ? cartao.fechamento_ajustado.slice(0, 10)
    : null
}

/**
 * Mês (YYYY-MM) do EXTRATO em que a fatura de um cartão aparece, dado o mês
 * em que ela fecha. Com 'fechamento' é o próprio mês. Com 'abertura' é o mês
 * em que o ciclo se abre — CONTANDO OS DIAS do ciclo em cada mês e ficando
 * com o mês que contém a maioria (ver comentário do cabeçalho).
 */
export const mesExtratoDaFatura = (cartao: CartaoConfig, mesFechamento: string): string => {
  if (cartao.mes_referencia_fatura !== 'abertura') return mesFechamento
  const mesAbertura = somaMes(mesFechamento, -1)
  // Dias do ciclo no mês de abertura: do dia seguinte ao fechamento de
  // M-1 até o fim daquele mês.
  const fechAbertura = dataFechamentoDoMes(cartao, mesAbertura)
  const diasNoMesAbertura = diasNoMes(mesAbertura) - fechAbertura.dia
  // Dias do ciclo no mês de fechamento: do dia 1 até o dia do fechamento.
  const fechFechamento = dataFechamentoDoMes(cartao, mesFechamento)
  const diasNoMesFechamento = fechFechamento.dia
  // Empate → mês de abertura (preferência escolhida pelo usuário).
  return diasNoMesAbertura >= diasNoMesFechamento ? mesAbertura : mesFechamento
}

/**
 * Em que fatura (mês de FECHAMENTO, YYYY-MM) cai uma compra feita em `data`
 * com um cartão que fecha no dia `diaFech`. Regra do ciclo: a compra entra na
 * PRIMEIRA fatura cuja data de fechamento é ≥ à data da compra — a fatura do
 * próprio mês quando a compra foi antes do fechamento, ou a do mês seguinte
 * quando foi no dia do fechamento ou depois.
 */
export const mesFechamentoDaCompra = (data: string, diaFech: number): string => {
  const d = data.slice(0, 10) // YYYY-MM-DD
  const mes = d.slice(0, 7) // YYYY-MM
  const diaCompra = Number(d.slice(8, 10))
  return diaCompra < diaFech ? mes : somaMes(mes, 1)
}

/**
 * Mês do EXTRATO em que a transação aparece. Receitas e despesas sem cartão
 * usam o mês da própria data; despesas de cartão passam pelo ciclo de
 * fechamento e depois pela preferência 'abertura'/'fechamento' do cartão.
 */
export const mesDaFatura = (
  transacao: Pick<
    { data: string; tipo: string; cartao_id?: string },
    'data' | 'tipo' | 'cartao_id'
  >,
  cartoes: CartaoConfig[],
): string => {
  const d = transacao.data.slice(0, 10)
  if (transacao.tipo === 'despesa' && transacao.cartao_id) {
    const cartao = cartoes.find((c) => c.id === transacao.cartao_id)
    if (cartao) {
      const dt = dataFechamentoDoMes(cartao, d.slice(0, 7))
      const mesFechamento = mesFechamentoDaCompra(d, dt.dia)
      return mesExtratoDaFatura(cartao, mesFechamento)
    }
  }
  const mes = d.slice(0, 7)
  return mes
}

/**
 * Rótulo da fatura no cartão, com a preferência de mês de referência:
 * com 'abertura', a fatura que fecha em 2026-01 pode aparecer como
 * "fatura de dezembro/2025" (quando a maioria do ciclo cai em dezembro);
 * com 'fechamento', como "fatura de janeiro/2026".
 */
export const rotuloFaturaDoCartao = (cartao: CartaoConfig, mesFechamento: string): string => {
  const mes = mesExtratoDaFatura(cartao, mesFechamento)
  const [ano, m] = mes.split('-').map(Number)
  const nome = new Date(ano, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long' })
  return `${nome}/${ano}`
}
