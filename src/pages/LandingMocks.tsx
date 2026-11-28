/**
 * Mockups da landing ('/'): recriações em HTML/CSS das telas reais do app
 * — Início (saldo/entradas/saídas), Extrato (movimentações), Cartões (fatura),
 * Gastos por Categoria (donut) e Imóveis (INCC) — para o visitante reconhecer
 * o app ao cadastrar. CSS em landing-mocks.css.
 */
import { ArrowDown, ArrowLeftRight, ArrowUp, CreditCard, Home, PieChart } from 'lucide-react'

/* ---------- Dados de exemplo (plausíveis, mesmos valores em todos os mocks) ---------- */

const SALDO = 'R$ 3.482,15'
const ENTRADAS = 'R$ 5.200,00'
const SAIDAS = 'R$ 1.717,85'

/* Cores reais das categorias padrão (migração 0003 / Padrão Quitafy). */
const CATEGORIAS = [
  { nome: 'Alimentação & Supermercado', cor: '#F59E0B', pct: 34, valor: 'R$ 584,90' },
  { nome: 'Transporte & Combustível', cor: '#3B82F6', pct: 22, valor: 'R$ 377,95' },
  { nome: 'Moradia & Contas', cor: '#8B5CF6', pct: 18, valor: 'R$ 309,20' },
  { nome: 'Lazer & Viagens', cor: '#EC4899', pct: 11, valor: 'R$ 188,95' },
  { nome: 'Outros', cor: '#64748B', pct: 15, valor: 'R$ 256,85' },
]

/* Frações do anel do donut (mesmas % acima), desenho SVG determinístico. */
const FATIAS = [
  { cor: CATEGORIAS[0].cor, frac: 0.34 },
  { cor: CATEGORIAS[1].cor, frac: 0.22 },
  { cor: CATEGORIAS[2].cor, frac: 0.18 },
  { cor: CATEGORIAS[3].cor, frac: 0.11 },
  { cor: CATEGORIAS[4].cor, frac: 0.15 },
]

/* ---------- Mock do telefone: barrinha inferior de navegação do app ---------- */

function NavInferiorMock({ ativo }: { ativo: 'inicio' | 'extrato' | 'cartoes' }) {
  return (
    <div className="lp-fone-rodape" aria-hidden="true">
      <span className={`lp-fone-nav ${ativo === 'inicio' ? 'lp-nav-ativo' : ''}`}>
        <Home aria-hidden="true" /> Início
      </span>
      <span className={`lp-fone-nav ${ativo === 'extrato' ? 'lp-nav-ativo' : ''}`}>
        <ArrowLeftRight aria-hidden="true" /> Extrato
      </span>
      <span className={`lp-fone-nav ${ativo === 'cartoes' ? 'lp-nav-ativo' : ''}`}>
        <CreditCard aria-hidden="true" /> Cartões
      </span>
    </div>
  )
}

/* ---------- 01 — Tela de Início: saldo + entradas e saídas ---------- */

export function MockInicio() {
  return (
    <div
      className="lp-mock-fone lp-fone lp-reveal"
      role="img"
      aria-label="Tela Início do Quitafy: saldo do mês, entradas e saídas"
    >
      <div className="lp-inicio-hero">
        <div className="lp-inicio-top">
          <span className="lp-inicio-ola">Olá, MARIA</span>
          <span className="lp-inicio-mes">nov. de 2025</span>
        </div>
        <span className="lp-inicio-caption">Saldo do mês</span>
        <p className="lp-inicio-saldo">{SALDO}</p>
        <div className="lp-inicio-stats">
          <div className="lp-inicio-stat">
            <span className="lp-inicio-stat-icone lp-in">
              <ArrowUp aria-hidden="true" />
            </span>
            <div className="lp-inicio-stat-texto">
              <span className="lp-inicio-stat-rotulo">Entradas</span>
              <span className="lp-inicio-stat-valor lp-in">{ENTRADAS}</span>
            </div>
          </div>
          <div className="lp-inicio-stat">
            <span className="lp-inicio-stat-icone lp-out">
              <ArrowDown aria-hidden="true" />
            </span>
            <div className="lp-inicio-stat-texto">
              <span className="lp-inicio-stat-rotulo">Saídas</span>
              <span className="lp-inicio-stat-valor lp-out">{SAIDAS}</span>
            </div>
          </div>
        </div>
      </div>
      <NavInferiorMock ativo="inicio" />
    </div>
  )
}

/* ---------- Donut: gráfico "Gastos por Categoria" ---------- */

/* Anel SVG com 5 fatias nas cores reais das categorias padrão. */
function DonutAnel({ fracs, cores }: { fracs: number[]; cores: string[] }) {
  const R = 42
  const C = 2 * Math.PI * R
  let offsetAcum = 0

  return (
    <svg viewBox="0 0 100 100" aria-hidden="true">
      {fracs.map((frac, i) => {
        const dash = frac * C
        const offset = offsetAcum
        offsetAcum += dash
        return (
          <circle
            key={i}
            cx="50"
            cy="50"
            r={R}
            fill="none"
            stroke={cores[i]}
            strokeWidth="14"
            strokeDasharray={`${dash} ${C - dash}`}
            strokeDashoffset={-offset}
          />
        )
      })}
    </svg>
  )
}

export function MockDonut() {
  return (
    <div
      className="lp-mock-fone lp-fone lp-reveal"
      role="img"
      aria-label="Gastos por Categoria no Quitafy: gráfico de donut com Alimentação, Transporte, Moradia e Lazer"
    >
      <h3 className="lp-donut-titulo">Gastos por Categoria</h3>
      <div className="lp-donut">
        <div className="lp-donut-anel">
          <DonutAnel fracs={FATIAS.map((f) => f.frac)} cores={FATIAS.map((f) => f.cor)} />
          <div className="lp-donut-centro">
            <small>Total</small>
            <strong>{SAIDAS}</strong>
            <em>Toque numa fatia</em>
          </div>
        </div>
        <ul className="lp-donut-legenda">
          {CATEGORIAS.map((cat) => (
            <li key={cat.nome}>
              <i style={{ background: cat.cor }} aria-hidden="true" />
              <span>{cat.nome}</span>
              <strong>
                {cat.pct}% · {cat.valor}
              </strong>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/* ---------- 03 — Tela de Extrato: Entradas/Saídas do mês ---------- */

export function MockExtrato() {
  return (
    <div
      className="lp-mock-fone lp-fone lp-reveal"
      role="img"
      aria-label="Extrato do Quitafy com entradas e saídas do mês"
    >
      <div className="lp-extrato-card lp-extrato-item">
        <div className="lp-extrato-header">
          <h3>Entradas do mês</h3>
          <span className="lp-extrato-mais">
            <PieChart aria-hidden="true" />
          </span>
        </div>
        <div className="lp-extrato-linha">
          <strong>Salário</strong>
          <span className="lp-extrato-valor lp-verde">+ R$ 4.800,00</span>
        </div>
        <div className="lp-extrato-linha">
          <strong>Freelance de design</strong>
          <span className="lp-extrato-valor lp-verde">+ R$ 400,00</span>
        </div>
        <div className="lp-extrato-total">
          <span>Total</span>
          <strong>{ENTRADAS}</strong>
        </div>
      </div>

      <div className="lp-extrato-card lp-extrato-item">
        <div className="lp-extrato-header">
          <h3>Saídas do mês</h3>
          <span className="lp-extrato-mais">
            <PieChart aria-hidden="true" />
          </span>
        </div>
        <div className="lp-extrato-linha">
          <strong>Supermercado</strong>
          <span className="lp-extrato-valor lp-vermelho">− R$ 384,90</span>
        </div>
        <div className="lp-extrato-linha">
          <strong>Gasolina</strong>
          <span className="lp-extrato-valor lp-vermelho">− R$ 210,00</span>
        </div>
        <div className="lp-extrato-linha">
          <strong>Aluguel</strong>
          <span className="lp-extrato-valor lp-vermelho">− R$ 1.200,00</span>
        </div>
        <div className="lp-extrato-total">
          <span>Total</span>
          <strong>{SAIDAS}</strong>
        </div>
      </div>
      <NavInferiorMock ativo="extrato" />
    </div>
  )
}

/* ---------- 02 — Tela de Cartões: fatura e últimas compras ---------- */

export function MockCartao() {
  return (
    <div
      className="lp-mock-fone lp-fone lp-reveal"
      role="img"
      aria-label="Tela Cartões do Quitafy: fatura atual e últimas compras do cartão"
    >
      <div className="lp-cartao-visual">
        <div className="lp-cartao-top">
          <span className="lp-cartao-chip" aria-hidden="true" />
          <span className="lp-cartao-bandeira">VISA</span>
        </div>
        <span className="lp-cartao-rotulo">Fatura atual</span>
        <span className="lp-cartao-valor">R$ 756,30</span>
        <span className="lp-cartao-nome">Meu cartão roxo · Fechamento: dia 20</span>
      </div>
      <div className="lp-cartao-recentes">
        <span className="lp-cartao-recentes-titulo">Últimas compras</span>
        <ul>
          <li>
            <span>Padaria do Zé</span>
            <strong>R$ 42,50</strong>
          </li>
          <li>
            <span>Uber</span>
            <strong>R$ 28,90</strong>
          </li>
          <li>
            <span>Streaming de música</span>
            <strong>R$ 21,90</strong>
          </li>
        </ul>
      </div>
      <NavInferiorMock ativo="cartoes" />
    </div>
  )
}

/* ---------- 04 — Imóveis: parcelas com correção INCC ---------- */

export function MockImovel() {
  return (
    <div
      className="lp-mock-fone lp-fone lp-reveal"
      role="img"
      aria-label="Imóveis no Quitafy: parcelas corrigidas pelo INCC"
    >
      <div className="lp-imovel-cab">
        <span className="lp-imovel-nome">Apartamento 104 — planta</span>
        <span className="lp-imovel-selo">Ouro</span>
      </div>
      <div className="lp-imovel-linha">
        <span>Saldo a pagar</span>
        <strong>R$ 289.400,00</strong>
      </div>
      <div className="lp-imovel-linha">
        <span>Parcela base</span>
        <strong>R$ 1.850,00</strong>
      </div>
      <div className="lp-imovel-linha">
        <span>Correção INCC (0,42%)</span>
        <strong className="lp-verde">+ R$ 7,77</strong>
      </div>
      <div className="lp-imovel-linha">
        <span>Próxima parcela</span>
        <strong>R$ 1.857,77</strong>
      </div>
    </div>
  )
}
