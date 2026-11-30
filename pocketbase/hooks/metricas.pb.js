/**
 * Métricas da landing page (instrumentação do anúncio do Instagram).
 *
 * Rotas:
 *   POST /backend/v1/metricas           — PÚBLICA (sem login). Grava um evento
 *                                         anônimo: visita na landing ou clique
 *                                         em CTA. Fire-and-forget no cliente;
 *                                         qualquer erro devolve 200 vazio para
 *                                         nunca quebrar a landing.
 *   GET  /backend/v1/admin/metricas     — SÓ is_admin. Devolve totais (visitas,
 *                                         cliques de CTA, taxa de conversão),
 *                                         série por dia (últimos 30 dias) e
 *                                         quebra por origem (referrer e
 *                                         utm_source).
 *
 * Dedupe: quando o evento é 'visita_landing', só grava se NÃO existir
 * visita do mesmo visitante nas últimas 12 horas — repetição no mesmo
 * dia não infla o total.
 *
 * Notas JSVM: helpers vão INLINE no callback (sem topo compartilhado) e
 * c.auth é PROPRIEDADE (`typeof c.auth === 'function' ? c.auth() : c.auth`).
 */

routerAdd('POST', '/backend/v1/metricas', (c) => {
  /** Corta e normaliza um texto vindo do cliente (inline: JSVM sem topo). */
  function limitar(valor, max) {
    const texto = String(valor || '').trim()
    return texto.slice(0, max)
  }

  try {
    const info = c.requestInfo()
    const corpo = info.body || {}

    const tipo = String(corpo.tipo || '')
    if (tipo !== 'visita_landing' && tipo !== 'clique_cta') {
      return c.json(200, { ok: false })
    }
    const visitante = limitar(corpo.visitante, 64)
    if (!visitante) return c.json(200, { ok: false })

    // Dedupe de visitas: 1 visita por visitante a cada 12h.
    if (tipo === 'visita_landing') {
      const dozeHorasAtras = new Date(Date.now() - 12 * 60 * 60 * 1000)
        .toISOString()
        .replace('T', ' ')
      const seguroVisitante = visitante.replace(/'/g, "''")
      const recentes = $app.findRecordsByFilter(
        'metricas_landing',
        "tipo = 'visita_landing' && visitante = '" +
          seguroVisitante +
          "' && created > '" +
          dozeHorasAtras +
          "'",
        '-created',
        1,
        0,
      )
      if (recentes.length > 0) return c.json(200, { ok: true, dedupe: true })
    }

    const registro = new Record($app.findCollectionByNameOrId('metricas_landing'))
    registro.set('tipo', tipo)
    registro.set('visitante', visitante)
    registro.set('cta', limitar(corpo.cta, 40))
    registro.set('referrer', limitar(corpo.referrer, 300))
    registro.set('utm_source', limitar(corpo.utm_source, 80))
    registro.set('utm_medium', limitar(corpo.utm_medium, 80))
    registro.set('utm_campaign', limitar(corpo.utm_campaign, 120))
    $app.save(registro)
    return c.json(200, { ok: true })
  } catch (err) {
    console.error('[metricas] falha ao gravar evento:', (err && err.message) || err)
    // Nunca quebra a landing: responde ok mesmo em erro.
    return c.json(200, { ok: false })
  }
})

routerAdd('GET', '/backend/v1/admin/metricas', (c) => {
  // Checagem de admin (inline: JSVM não compartilha topo com callbacks).
  function checarAdmin(c) {
    const usuario = typeof c.auth === 'function' ? c.auth() : c.auth
    if (!usuario) return { status: 401, erro: 'Faça login' }
    if (usuario.getBool('is_admin') !== true) {
      return { status: 403, erro: 'Acesso restrito ao administrador' }
    }
    return null
  }

  function chaveDia(data) {
    return (
      data.getFullYear() +
      '-' +
      String(data.getMonth() + 1).padStart(2, '0') +
      '-' +
      String(data.getDate()).padStart(2, '0')
    )
  }

  function paraLista(obj) {
    const lista = []
    for (const chave in obj) lista.push({ origem: chave, total: obj[chave] })
    lista.sort(function (a, b) {
      return b.total - a.total
    })
    return lista
  }

  const falta = checarAdmin(c)
  if (falta) return c.json(falta.status, { error: falta.erro })

  try {
    const dia = 24 * 60 * 60 * 1000
    const limite30 = new Date(Date.now() - 30 * dia).toISOString().replace('T', ' ')

    const eventos = $app.findRecordsByFilter(
      'metricas_landing',
      "created > '" + limite30 + "'",
      '-created',
      0,
      0,
    )

    let visitas = 0
    let cliques = 0
    const porDiaVisitas = {}
    const porDiaCliques = {}
    const porReferrer = {}
    const porUtm = {}
    const porCta = {}

    for (const ev of eventos) {
      const tipo = ev.getString('tipo')
      const criado = new Date(ev.getString('created'))
      const dia = isNaN(criado.getTime()) ? '' : chaveDia(criado)

      if (tipo === 'visita_landing') {
        visitas++
        if (dia) porDiaVisitas[dia] = (porDiaVisitas[dia] || 0) + 1
        const ref = ev.getString('referrer')
        const chaveRef = ref ? ref.slice(0, 60) : '(direto)'
        porReferrer[chaveRef] = (porReferrer[chaveRef] || 0) + 1
        const utm = ev.getString('utm_source')
        if (utm) porUtm[utm] = (porUtm[utm] || 0) + 1
      } else if (tipo === 'clique_cta') {
        cliques++
        if (dia) porDiaCliques[dia] = (porDiaCliques[dia] || 0) + 1
        const cta = ev.getString('cta') || 'outro'
        porCta[cta] = (porCta[cta] || 0) + 1
      }
    }

    // Série por dia (últimos 30 dias, sempre completa — dia sem visita = 0).
    const serieDia = []
    for (let i = 29; i >= 0; i--) {
      const item = new Date(Date.now() - i * dia)
      const chave = chaveDia(item)
      serieDia.push({
        dia: chave,
        visitas: porDiaVisitas[chave] || 0,
        cliques: porDiaCliques[chave] || 0,
      })
    }

    return c.json(200, {
      total_visitas: visitas,
      total_cliques_cta: cliques,
      taxa_conversao: visitas > 0 ? Math.round((cliques / visitas) * 1000) / 10 : 0,
      cliques_por_cta: paraLista(porCta),
      por_dia: serieDia,
      por_referrer: paraLista(porReferrer),
      por_utm_source: paraLista(porUtm),
    })
  } catch (err) {
    console.error('[metricas] erro ao carregar métricas:', (err && err.message) || err)
    return c.json(500, { error: 'Erro ao carregar as métricas' })
  }
})
