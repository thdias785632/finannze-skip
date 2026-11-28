import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, ArrowDown, Clock, Wallet, Repeat, ChartPie, Building2 } from 'lucide-react'
import { useRastroPontos } from './useRastroPontos'
import { useCampoParticulas } from './useCampoParticulas'
import './landing.css'

const HERO_LINHA_1 = 'SEU DINHEIRO'
const HERO_LINHA_2 = 'SEM CAOS.'

/**
 * Frases do letreiro contínuo (marquee) logo abaixo do hero.
 */
const FRASES_MARQUEE = [
  'Gastos sem planilha',
  'Despesas fixas no automático',
  'Extrato do mês em um toque',
  'Imóveis na planta com INCC',
  'Divida contas em grupo',
]

interface Secao {
  numero: string
  titulo: string
  texto: string
  icone: typeof Wallet
}

const SECOES: Secao[] = [
  {
    numero: '01',
    titulo: 'Contas e saldo',
    texto:
      'Carteira, banco e cartão de crédito, cada um com o saldo do momento. Tudo em uma tela, sem surpresa na fatura e sem conta esquecida.',
    icone: Wallet,
  },
  {
    numero: '02',
    titulo: 'Transações e recorrentes',
    texto:
      'Aluguel, streaming, academia: cadastre a despesa fixa uma vez e ela se repete todo mês sozinha. O resto é lançar em segundos e seguir a vida.',
    icone: Repeat,
  },
  {
    numero: '03',
    titulo: 'Extrato e categorias',
    texto:
      'Extrato completo do mês e um gráfico de donut que mostra exatamente para onde seu dinheiro foi — por categoria, sem enrolação.',
    icone: ChartPie,
  },
  {
    numero: '04',
    titulo: 'Imóveis com INCC',
    texto:
      'Imóvel na planta? Acompanhe o fluxo de parcelas com correção pelo INCC oficial e saiba o saldo a pagar em tempo real. Exclusivo do plano Ouro.',
    icone: Building2,
  },
]

interface PlanoLanding {
  id: string
  nome: string
  preco?: string
  periodo?: string
  destaque?: boolean
  emBreve?: boolean
  beneficios: string[]
}

/** Planos exibidos na landing — espelham o src/lib/planos.ts:
 * Básico, Bronze, Ouro ativos e o Prata desativado ("Em breve").
 * O "Premium" não existe no app e não aparece. */
const PLANOS_LANDING: PlanoLanding[] = [
  {
    id: 'basico',
    nome: 'Básico',
    preco: 'Grátis',
    beneficios: [
      'Receitas, despesas e cartões',
      'Extrato do mês com gráfico por categoria',
      'Dividir contas em grupos',
    ],
  },
  {
    id: 'bronze',
    nome: 'Bronze',
    preco: 'R$ 9,99',
    periodo: '/mês',
    destaque: true,
    beneficios: [
      'Tudo do Básico',
      'Despesas fixas que se repetem sozinhas',
      'Extrato de meses futuros e previsão do caixa',
    ],
  },
  {
    id: 'prata',
    nome: 'Prata',
    emBreve: true,
    beneficios: [],
  },
  {
    id: 'ouro',
    nome: 'Ouro',
    preco: 'R$ 19,99',
    periodo: '/mês',
    beneficios: [
      'Tudo do Bronze',
      'Imóveis na planta com correção INCC',
      'Prioridade em novidades',
    ],
  },
]

/** Divide um texto em spans por letra, com delay crescente (hero letra a letra). */
function LetraALetra({ texto, base }: { texto: string; base: number }) {
  return (
    <>
      {texto.split('').map((letra, i) => (
        <span
          key={`${letra}-${i}`}
          className="lp-letra"
          style={{ '--letra-delay': `${base + i * 38}ms` } as React.CSSProperties}
          aria-hidden="true"
        >
          {letra}
        </span>
      ))}
    </>
  )
}

/** Observa os .lp-reveal e adiciona .lp-visivel quando entram na viewport
 * (uma vez revelado, para de observar — sem re-render do React). */
function observarReveals(): () => void {
  if (typeof window === 'undefined' || !('IntersectionObserver' in window)) return () => {}

  const observador = new IntersectionObserver(
    (entradas) => {
      for (const entrada of entradas) {
        if (entrada.isIntersecting) {
          entrada.target.classList.add('lp-visivel')
          observador.unobserve(entrada.target)
        }
      }
    },
    { threshold: 0.15, rootMargin: '0px 0px -8% 0px' },
  )
  document.querySelectorAll('.lp-reveal').forEach((alvo) => observador.observe(alvo))
  return () => observador.disconnect()
}

export default function Landing() {
  // Reveal por scroll (IntersectionObserver) — remonta a cada visita à rota.
  useEffect(() => observarReveals(), [])

  // Rastro de pontos roxos que acompanham o toque/mouse (desliga com
  // prefers-reduced-motion e some com o componente).
  const [semMovimento, setSemMovimento] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const atualizar = () => setSemMovimento(mq.matches)
    atualizar()
    mq.addEventListener('change', atualizar)
    return () => mq.removeEventListener('change', atualizar)
  }, [])
  useRastroPontos(!semMovimento)

  // Campo de pontinhos roxos que reagem ao scroll (desliga com reduced motion)
  const campoRef = useRef<HTMLCanvasElement>(null)
  useCampoParticulas(campoRef, !semMovimento)

  return (
    <div className="lp">
      <canvas ref={campoRef} className="lp-campo" aria-hidden="true" />
      {/* ================= HERO ================= */}
      <header className="lp-hero">
        <div className="lp-hero-glow" aria-hidden="true" />

        <p className="lp-eyebrow">Quitafy — finanças pessoais</p>

        <h1 className="lp-title">
          <span className="sr-only">Seu dinheiro sem caos.</span>
          <span className="block" aria-hidden="true">
            <LetraALetra texto={HERO_LINHA_1} base={0} />
          </span>
          <span className="block lp-destaque" aria-hidden="true">
            <LetraALetra texto={HERO_LINHA_2} base={HERO_LINHA_1.length * 38 + 150} />
          </span>
        </h1>

        <p className="lp-subtitulo">
          Controle de gastos, contas e despesas fixas direto do celular. Cadastre em segundos, veja
          para onde o dinheiro vai e nunca mais seja pego de surpresa no fim do mês.
        </p>

        <div className="lp-cta-linha">
          <Link to="/auth" className="lp-cta">
            Criar conta grátis
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          <Link to="/auth" className="lp-cta lp-cta-secundario">
            Entrar
          </Link>
          <a href="#recursos" className="lp-cta lp-cta-ghost">
            Ver como funciona
            <ArrowDown className="h-4 w-4" aria-hidden="true" />
          </a>
        </div>

        <div className="lp-marquee" aria-hidden="true">
          <div className="lp-marquee-track">
            {[0, 1].map((copia) => (
              <span key={copia} className="lp-marquee-item">
                {FRASES_MARQUEE.map((frase) => (
                  <span key={frase}>{frase}</span>
                ))}
              </span>
            ))}
          </div>
        </div>
      </header>

      <main id="recursos">
        {/* ================= SEÇÕES 01–04 ================= */}
        {SECOES.map(({ numero, titulo, texto, icone: Icone }) => (
          <section key={numero} className="lp-secao" aria-labelledby={`titulo-${numero}`}>
            <div className="lp-reveal">
              <div className="lp-secao-cabecalho">
                <span className="lp-numero">{numero}</span>
                <Icone className="h-6 w-6 text-[#6639A6]" aria-hidden="true" />
              </div>
              <h2 id={`titulo-${numero}`} className="lp-secao-titulo">
                {titulo}
              </h2>
              <p className="lp-secao-texto">{texto}</p>
            </div>

            {/* Mock de tela por seção (decorativo) */}
            <div
              className="lp-mock lp-reveal"
              style={{ '--reveal-delay': '120ms' } as React.CSSProperties}
            >
              {numero === '01' && (
                <>
                  <div className="lp-card-mock">
                    <p className="lp-mock-rotulo">Carteira</p>
                    <p className="lp-mock-valor">R$ 480,00</p>
                    <div className="lp-mock-linha">
                      <span>Dinheiro em mãos</span>
                      <span className="lp-mock-tag">em dia</span>
                    </div>
                  </div>
                  <div className="lp-card-mock lp-card-mock-strong">
                    <p className="lp-mock-rotulo">Banco</p>
                    <p className="lp-mock-valor">R$ 3.214,90</p>
                    <div className="lp-mock-linha">
                      <span>Conta corrente</span>
                      <span className="lp-mock-tag">saldo atual</span>
                    </div>
                  </div>
                  <div className="lp-card-mock">
                    <p className="lp-mock-rotulo">Cartão de crédito</p>
                    <p className="lp-mock-valor">R$ 756,30</p>
                    <div className="lp-mock-linha">
                      <span>Fatura de maio</span>
                      <span className="lp-mock-tag">fecha em 12 dias</span>
                    </div>
                  </div>
                </>
              )}

              {numero === '02' && (
                <>
                  <div className="lp-card-mock">
                    <div className="lp-mock-linha">
                      <strong>Aluguel</strong>
                      <span>R$ 1.200,00 · todo dia 5</span>
                    </div>
                  </div>
                  <div className="lp-card-mock">
                    <div className="lp-mock-linha">
                      <strong>Streaming de música</strong>
                      <span>R$ 21,90 · todo dia 18</span>
                    </div>
                  </div>
                  <div className="lp-card-mock lp-card-mock-strong">
                    <div className="lp-mock-linha">
                      <strong>Academia</strong>
                      <span>R$ 99,00 · todo dia 10</span>
                    </div>
                    <div className="lp-mock-linha">
                      <span className="lp-mock-tag">se repete sozinho todo mês</span>
                    </div>
                  </div>
                </>
              )}

              {numero === '03' && (
                <div className="lp-card-mock">
                  <p className="lp-mock-rotulo">Maio por categoria</p>
                  <p className="lp-mock-valor">R$ 2.436,20</p>
                  <div className="lp-mock-linha">
                    <strong>Mercado</strong>
                    <span>32% · R$ 780,00</span>
                  </div>
                  <div className="lp-mock-linha">
                    <strong>Transporte</strong>
                    <span>18% · R$ 440,00</span>
                  </div>
                  <div className="lp-mock-linha">
                    <strong>Lazer</strong>
                    <span>11% · R$ 268,00</span>
                  </div>
                  <div className="lp-mock-linha">
                    <strong>Outros</strong>
                    <span>39%</span>
                  </div>
                </div>
              )}

              {numero === '04' && (
                <div className="lp-card-mock lp-card-mock-strong">
                  <p className="lp-mock-rotulo">Apartamento 104 — planta</p>
                  <p className="lp-mock-valor">R$ 289.400,00</p>
                  <div className="lp-mock-linha">
                    <span>Saldo a pagar</span>
                    <span className="lp-mock-tag">corrigido pelo INCC</span>
                  </div>
                  <div className="lp-mock-linha">
                    <span>Próxima parcela</span>
                    <strong>R$ 1.850,00</strong>
                  </div>
                </div>
              )}
            </div>
          </section>
        ))}

        {/* ================= PLANOS ================= */}
        <section className="lp-secao" aria-labelledby="titulo-planos">
          <div className="lp-reveal">
            <div className="lp-secao-cabecalho">
              <span className="lp-numero">05</span>
            </div>
            <h2 id="titulo-planos" className="lp-secao-titulo">
              Planos simples
            </h2>
            <p className="lp-secao-texto">
              Comece grátis e suba de plano só quando fizer sentido. Sem fidelidade, sem letra
              miúda.
            </p>
          </div>

          <div className="lp-planos-grid">
            {PLANOS_LANDING.map((plano, i) => (
              <div
                key={plano.id}
                className={`lp-plano lp-reveal ${plano.destaque ? 'lp-plano-destaque' : ''} ${
                  plano.emBreve ? 'lp-plano-breve' : ''
                }`}
                style={{ '--reveal-delay': `${i * 90}ms` } as React.CSSProperties}
              >
                {plano.destaque && <span className="lp-plano-selo">Mais popular</span>}
                {plano.emBreve && (
                  <span className="lp-plano-selo lp-plano-selo-breve">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    Em breve
                  </span>
                )}
                <h3 className="lp-plano-nome">{plano.nome}</h3>
                <p className="lp-plano-preco">
                  {plano.emBreve ? (
                    <span className="lp-plano-breve-rotulo">Em breve</span>
                  ) : (
                    <>
                      {plano.preco}
                      {plano.periodo && <small> {plano.periodo}</small>}
                    </>
                  )}
                </p>
                {!plano.emBreve && (
                  <>
                    <ul className="lp-plano-lista" role="list">
                      {plano.beneficios.map((b) => (
                        <li key={b}>{b}</li>
                      ))}
                    </ul>
                    <Link to="/auth" className="lp-cta lp-plano-cta">
                      {plano.id === 'basico' ? 'Começar grátis' : 'Assinar'}
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  </>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* ================= CTA FINAL ================= */}
        <section className="lp-secao" aria-labelledby="titulo-final">
          <div className="lp-reveal">
            <div className="lp-secao-cabecalho">
              <span className="lp-numero">06</span>
            </div>
            <h2 id="titulo-final" className="lp-secao-titulo">
              Comece hoje.
            </h2>
            <p className="lp-secao-texto">
              Leva menos de um minuto para criar sua conta. Depois é só lançar o primeiro gasto e
              ver a mágica acontecer.
            </p>
            <div className="lp-cta-linha">
              <Link to="/auth" className="lp-cta">
                Criar conta grátis
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* ================= RODAPÉ ================= */}
      <footer className="lp-rodape">
        <p className="lp-rodape-nome">Quitafy</p>
        <p className="lp-rodape-contato">
          Dúvidas? Fale com a gente:{' '}
          <a href="mailto:contato@quitafy.com.br">contato@quitafy.com.br</a>
        </p>
        <p className="lp-rodape-fino">
          Quitafy © {new Date().getFullYear()} — Controle financeiro no celular.
        </p>
      </footer>
    </div>
  )
}
