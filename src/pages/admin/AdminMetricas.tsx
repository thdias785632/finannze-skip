import React, { useEffect, useState } from 'react'
import { BarChart3, MousePointerClick, RefreshCw, Users } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { metricasLanding, type MetricasLanding, type PontoDia } from '@/services/metricas'

/** Rótulo do CTA para exibição (ids internos -> texto amigável). */
const ROTULOS_CTA: Record<string, string> = {
  criar_conta: 'Criar conta grátis',
  entrar: 'Entrar',
  plano_basico: 'Começar grátis (plano)',
  plano_assinar: 'Assinar (plano)',
}

function rotuloCta(id: string): string {
  return ROTULOS_CTA[id] || id
}

/** Barra vertical simples (sem lib de gráfico): visitas e cliques por dia. */
function GraficoDia({ serie }: { serie: PontoDia[] }) {
  const maximo = Math.max(1, ...serie.map((p) => Math.max(p.visitas, p.cliques)))

  return (
    <div className="overflow-x-auto">
      <div
        className="flex items-end gap-1.5 min-w-[560px] h-40 pt-2"
        role="img"
        aria-label="Gráfico de barras: visitas e cliques por dia nos últimos 30 dias"
      >
        {serie.map((ponto) => {
          const altV = Math.round((ponto.visitas / maximo) * 100)
          const altC = Math.round((ponto.cliques / maximo) * 100)
          const titulo = `${ponto.dia}: ${ponto.visitas} visita(s), ${ponto.cliques} clique(s) de CTA`
          return (
            <div
              key={ponto.dia}
              className="flex-1 flex flex-col items-center gap-0.5 h-full justify-end"
              title={titulo}
            >
              {ponto.visitas === 0 && ponto.cliques === 0 ? (
                <div className="w-full h-1 rounded bg-[#EFEBF6]" aria-hidden />
              ) : (
                <>
                  <div
                    className="w-full max-w-[14px] rounded-t bg-[#C4B5FD]"
                    style={{ height: `${Math.max(altV, 2)}%` }}
                    aria-hidden
                  />
                  {altC > 0 && (
                    <div
                      className="w-full max-w-[14px] rounded-t bg-[#7C3AED]"
                      style={{ height: `${Math.max(altC, 2)}%` }}
                      aria-hidden
                    />
                  )}
                </>
              )}
            </div>
          )
        })}
      </div>
      <div className="flex items-center gap-4 mt-2 text-xs text-[#6B7280]">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded bg-[#C4B5FD]" aria-hidden /> Visitas
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded bg-[#7C3AED]" aria-hidden /> Cliques de
          CTA
        </span>
      </div>
    </div>
  )
}

/** Lista de origens com barra proporcional (referrer ou utm_source). */
function ListaOrigens({
  titulo,
  itens,
}: {
  titulo: string
  itens: { origem: string; total: number }[]
}) {
  const maximo = Math.max(1, ...itens.map((i) => i.total))
  return (
    <div className="space-y-2">
      <p className="text-sm font-bold text-[#2D2350]">{titulo}</p>
      {itens.length === 0 && (
        <p className="text-xs text-[#8B8B9E]">Nenhuma origem registrada ainda.</p>
      )}
      {itens.map((item) => (
        <div key={item.origem} className="space-y-0.5">
          <div className="flex items-center justify-between text-sm">
            <span className="truncate max-w-[70%] text-[#2D2350]" title={item.origem}>
              {item.origem}
            </span>
            <span className="text-[#6B7280] shrink-0">{item.total}</span>
          </div>
          <div className="h-2 w-full rounded-full bg-[#EFEBF6] overflow-hidden">
            <div
              className="h-full rounded-full bg-[#7C3AED]"
              style={{ width: `${Math.round((item.total / maximo) * 100)}%` }}
              aria-hidden
            />
          </div>
        </div>
      ))}
    </div>
  )
}

/** Tela admin: métricas da landing page pública (anúncio do Instagram). */
export const AdminMetricas: React.FC = () => {
  const [dados, setDados] = useState<MetricasLanding | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')

  const carregar = async () => {
    setCarregando(true)
    setErro('')
    try {
      setDados(await metricasLanding())
    } catch (e) {
      setErro((e as Error).message || 'Erro ao carregar as métricas')
    } finally {
      setCarregando(false)
    }
  }

  useEffect(() => {
    void carregar()
  }, [])

  if (carregando) {
    return (
      <div className="flex items-center justify-center py-20 text-[#7C3AED]">
        <RefreshCw className="h-6 w-6 animate-spin" aria-hidden />
      </div>
    )
  }

  if (erro || !dados) {
    return (
      <Card>
        <CardContent className="py-10 text-center space-y-3">
          <p className="text-sm text-[#6B7280]">{erro || 'Não foi possível carregar.'}</p>
          <Button variant="outline" onClick={() => void carregar()}>
            <RefreshCw className="mr-2 h-4 w-4" /> Tentar de novo
          </Button>
        </CardContent>
      </Card>
    )
  }

  const ultimos7 = dados.por_dia.slice(-7).reduce((s, p) => s + p.visitas, 0)

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-[#2D2350]">Métricas da landing</h1>
        <Button variant="outline" size="sm" onClick={() => void carregar()}>
          <RefreshCw className="mr-2 h-4 w-4" /> Atualizar
        </Button>
      </div>
      <p className="text-sm text-[#6B7280] -mt-3">
        Visitas na página pública ('/') e cliques nos botões de cadastro/entrar — últimos 30 dias.
      </p>

      {/* Cards de totais */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-semibold uppercase tracking-wide text-[#8B8B9E] flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5" aria-hidden /> Visitas
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold text-[#2D2350]">{dados.total_visitas}</p>
            <p className="text-xs text-[#8B8B9E] mt-1">{ultimos7} nos últimos 7 dias</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-semibold uppercase tracking-wide text-[#8B8B9E] flex items-center gap-1.5">
              <MousePointerClick className="h-3.5 w-3.5" aria-hidden /> Cliques em CTA
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold text-[#2D2350]">{dados.total_cliques_cta}</p>
            <p className="text-xs text-[#8B8B9E] mt-1">Botões "Criar conta" / "Entrar"</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-semibold uppercase tracking-wide text-[#8B8B9E] flex items-center gap-1.5">
              <BarChart3 className="h-3.5 w-3.5" aria-hidden /> Conversão
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold text-[#7C3AED]">{dados.taxa_conversao}%</p>
            <p className="text-xs text-[#8B8B9E] mt-1">Visita → clique no CTA</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-semibold uppercase tracking-wide text-[#8B8B9E]">
              Botões mais clicados
            </CardTitle>
          </CardHeader>
          <CardContent>
            {dados.cliques_por_cta.length === 0 ? (
              <p className="text-sm text-[#8B8B9E] mt-2">Nenhum clique ainda.</p>
            ) : (
              <ul className="space-y-1 mt-1">
                {dados.cliques_por_cta.slice(0, 3).map((item) => (
                  <li
                    key={item.origem}
                    className="text-sm text-[#2D2350] flex justify-between gap-2"
                  >
                    <span className="truncate">{rotuloCta(item.origem)}</span>
                    <span className="text-[#6B7280]">{item.total}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Série por dia */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-bold text-[#2D2350]">
            Visitas e cliques por dia
          </CardTitle>
        </CardHeader>
        <CardContent>
          <GraficoDia serie={dados.por_dia} />
        </CardContent>
      </Card>

      {/* Origens */}
      <div className="grid gap-3 lg:grid-cols-2">
        <Card>
          <CardContent className="pt-6">
            <ListaOrigens titulo="Visitas por origem (referrer)" itens={dados.por_referrer} />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <ListaOrigens titulo="Visitas por utm_source" itens={dados.por_utm_source} />
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
