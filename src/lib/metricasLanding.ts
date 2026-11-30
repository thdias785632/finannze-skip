import pb from '@/lib/pocketbase/client'

const BASE = import.meta.env.VITE_POCKETBASE_URL.replace(/\/$/, '')

const CHAVE_VISITANTE = 'quitafy_visitante_id'

/** Id anônimo do visitante (UUID em localStorage, gerado na primeira visita). */
function idDoVisitante(): string {
  try {
    let id = window.localStorage.getItem(CHAVE_VISITANTE)
    if (!id) {
      id =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : 'v-' + Math.random().toString(36).slice(2) + Date.now().toString(36)
      window.localStorage.setItem(CHAVE_VISITANTE, id)
    }
    return id
  } catch {
    // localStorage bloqueado (modo privado): id efêmero só para a sessão.
    return 'v-efemero-' + Math.random().toString(36).slice(2)
  }
}

/** Lê utm_source/utm_medium/utm_campaign da query string atual. */
function utmDaUrl() {
  let utmSource = ''
  let utmMedium = ''
  let utmCampaign = ''
  try {
    const params = new URLSearchParams(window.location.search)
    utmSource = (params.get('utm_source') || '').slice(0, 80)
    utmMedium = (params.get('utm_medium') || '').slice(0, 80)
    utmCampaign = (params.get('utm_campaign') || '').slice(0, 120)
  } catch {
    // sem query string legível — segue vazio
  }
  return { utmSource, utmMedium, utmCampaign }
}

/**
 * Envia um evento anônimo de métrica da landing. FIRE-AND-FORGET: nunca
 * lança, nunca bloqueia a UI, nunca loga nada no console — se falhar,
 * a landing segue normal (a métrica apenas não conta).
 */
async function registrarEvento(tipo: 'visita_landing' | 'clique_cta', cta?: string): Promise<void> {
  try {
    const { utmSource, utmMedium, utmCampaign } = utmDaUrl()
    const corpo = {
      tipo,
      visitante: idDoVisitante(),
      cta: (cta || '').slice(0, 40),
      referrer: (document.referrer || '').slice(0, 300),
      utm_source: utmSource,
      utm_medium: utmMedium,
      utm_campaign: utmCampaign,
    }
    await fetch(`${BASE}/backend/v1/metricas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo),
      keepalive: true,
    })
  } catch {
    // silencioso por design — métrica não pode atrapalhar a navegação
  }
}

/** Registra a visita na landing (chamar no mount). Dedupe no backend (12h). */
export function registrarVisitaLanding(): void {
  void registrarEvento('visita_landing')
}

/** Registra o clique num CTA da landing ('criar_conta', 'entrar', ...). */
export function registrarCliqueCta(cta: string): void {
  void registrarEvento('clique_cta', cta)
}
