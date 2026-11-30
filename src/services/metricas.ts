import pb from '@/lib/pocketbase/client'

const BASE = import.meta.env.VITE_POCKETBASE_URL.replace(/\/$/, '')

function headers(): HeadersInit {
  return {
    'Content-Type': 'application/json',
    Authorization: pb.authStore.token,
  }
}

async function lerErro(resp: Response): Promise<string> {
  try {
    const corpo = await resp.json()
    return corpo.error || ''
  } catch {
    return ''
  }
}

// ---------- Métricas da landing (anúncio) ----------

export interface ItemOrigem {
  origem: string
  total: number
}

export interface PontoDia {
  dia: string // 'YYYY-MM-DD'
  visitas: number
  cliques: number
}

export interface MetricasLanding {
  total_visitas: number
  total_cliques_cta: number
  taxa_conversao: number // %
  cliques_por_cta: ItemOrigem[]
  por_dia: PontoDia[]
  por_referrer: ItemOrigem[]
  por_utm_source: ItemOrigem[]
}

/** Métricas dos últimos 30 dias — rota protegida por is_admin no backend. */
export async function metricasLanding(): Promise<MetricasLanding> {
  const resp = await fetch(`${BASE}/backend/v1/admin/metricas`, { headers: headers() })
  if (resp.status === 403) throw new Error('Acesso restrito ao administrador')
  if (!resp.ok) throw new Error((await lerErro(resp)) || 'Erro ao carregar as métricas')
  return await resp.json()
}
