// INCC (SGS 192 — Banco Central): sincronização automática + rotas manuais.
//
// IMPORTANTE (JSVM do PocketBase): callbacks de routerAdd/cronAdd NÃO enxergam
// declarações de topo de arquivo. Por isso a lógica de sync está DUPLICADA
// inline (mesmo código) dentro do cron e da rota manual — se mudar uma,
// mude a outra. O upsert por mês é idempotente: o índice único em `mes`
// (idx_indices_incc_mes) protege contra duplicação.
//
// ATENÇÃO: o WAF do api.bcb.gov.br bloqueia (HTTP 403) tráfego de datacenter
// mesmo COM User-Agent de navegador (testado em 12/2026). Quando isso
// acontece a rota manual responde 500 e o cron registra a falha em
// incc_sync_log — o índice do mês só entra quando o bloqueio cessa ou via
// migração/seed manual com fonte "manual".

// Rota manual (disparável pelo painel/admin quando quiser forçar a captura)
routerAdd('GET', '/backend/v1/incc/sync', (c) => {
  const inicioMs = Date.now()
  const resultado = {
    success: false,
    inseridos: 0,
    atualizados: 0,
    totalProcessado: 0,
    ultimoMes: '',
    erro: '',
  }

  // Grava o resultado da execução em incc_sync_log (auditoria).
  // Definida AQUI DENTRO: callbacks do JSVM não enxergam declarações de topo.
  const registrarLog = function (origem, resultado) {
    try {
      const col = $app.findCollectionByNameOrId('incc_sync_log')
      const log = new Record(col)
      log.set('origem', origem)
      log.set('sucesso', !!resultado.success)
      log.set('inseridos', resultado.inseridos || 0)
      log.set('atualizados', resultado.atualizados || 0)
      log.set('total_meses', resultado.totalProcessado || 0)
      log.set('ultimo_mes', resultado.ultimoMes || '')
      log.set('erro', (resultado.erro || '').substring(0, 500))
      log.set('duracao_ms', Date.now() - inicioMs)
      $app.save(log)
    } catch (e) {
      console.error('[incc] falha ao gravar incc_sync_log: ' + ((e && e.message) || String(e)))
    }
  }

  try {
    // API pública do BCB SGS série 192: INCC variação percentual mensal
    const url = 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.192/dados?formato=json'
    const res = $http.send({
      url: url,
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      },
      timeout: 10,
    })

    if (res.statusCode !== 200) {
      resultado.erro = 'Erro ao consultar Banco Central (HTTP ' + res.statusCode + ')'
      console.error('[incc] ' + resultado.erro)
      registrarLog('manual', resultado)
      return c.json(500, {
        success: false,
        error: resultado.erro || 'Falha ao sincronizar INCC',
      })
    }

    const data = JSON.parse(res.raw)
    const indicesCol = $app.findCollectionByNameOrId('indices_incc')

    // Itera pelos últimos 36 meses
    const recent = data.slice(-36)
    resultado.totalProcessado = recent.length

    for (let i = 0; i < recent.length; i++) {
      const item = recent[i] // { data: "01/MM/YYYY", valor: "0,32" }
      const parts = String(item.data).split('/')
      if (parts.length !== 3) continue
      const mes = parts[2] + '-' + parts[1] // "YYYY-MM"
      const dateIso = parts[2] + '-' + parts[1] + '-' + parts[0] + ' 00:00:00.000Z'
      const variacao = parseFloat(String(item.valor).replace(',', '.'))
      if (isNaN(variacao)) {
        console.warn('[incc] valor inválido para ' + mes + ': ' + item.valor)
        continue
      }

      try {
        const existing = $app.findFirstRecordByFilter('indices_incc', "mes = '" + mes + "'")
        existing.set('variacao_mensal', variacao)
        existing.set('data_referencia', dateIso)
        existing.set('fonte', 'bcb_sgs_192')
        $app.save(existing)
        resultado.atualizados++
      } catch (_) {
        const rec = new Record(indicesCol)
        rec.set('mes', mes)
        rec.set('data_referencia', dateIso)
        rec.set('variacao_mensal', variacao)
        rec.set('fonte', 'bcb_sgs_192')
        $app.save(rec)
        resultado.inseridos++
      }
      resultado.ultimoMes = mes
    }

    resultado.success = true
    console.log(
      '[incc] sync OK — ' +
        resultado.inseridos +
        ' inseridos, ' +
        resultado.atualizados +
        ' atualizados, último mês ' +
        resultado.ultimoMes,
    )
    registrarLog('manual', resultado)

    return c.json(200, {
      success: true,
      message: 'Índice INCC sincronizado com o Banco Central com sucesso',
      inserted: resultado.inseridos,
      updated: resultado.atualizados,
      totalProcessado: resultado.totalProcessado,
      ultimoMes: resultado.ultimoMes,
    })
  } catch (err) {
    const erro = (err && err.message) || String(err)
    resultado.erro = erro
    console.error('[incc] erro no sync: ' + erro)
    registrarLog('manual', resultado)
    return c.json(500, {
      success: false,
      error: erro || 'Falha ao sincronizar INCC',
    })
  }
})

// Cron diário: 07:30 UTC ≈ 04:30 em Brasília. O INCC do mês costuma ser
// divulgado entre os dias 5 e 10; rodar todo dia garante a captura no dia
// seguinte à divulgação, sem depender de ninguém acionar a rota manual.
cronAdd('incc_cron', '30 7 * * *', () => {
  const inicioMs = Date.now()
  const resultado = {
    success: false,
    inseridos: 0,
    atualizados: 0,
    totalProcessado: 0,
    ultimoMes: '',
    erro: '',
  }

  // Grava o resultado da execução em incc_sync_log (auditoria).
  // Definida AQUI DENTRO: callbacks do JSVM não enxergam declarações de topo.
  const registrarLog = function (origem, resultado) {
    try {
      const col = $app.findCollectionByNameOrId('incc_sync_log')
      const log = new Record(col)
      log.set('origem', origem)
      log.set('sucesso', !!resultado.success)
      log.set('inseridos', resultado.inseridos || 0)
      log.set('atualizados', resultado.atualizados || 0)
      log.set('total_meses', resultado.totalProcessado || 0)
      log.set('ultimo_mes', resultado.ultimoMes || '')
      log.set('erro', (resultado.erro || '').substring(0, 500))
      log.set('duracao_ms', Date.now() - inicioMs)
      $app.save(log)
    } catch (e) {
      console.error('[incc] falha ao gravar incc_sync_log: ' + ((e && e.message) || String(e)))
    }
  }

  try {
    const url = 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.192/dados?formato=json'
    const res = $http.send({
      url: url,
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      },
      timeout: 10,
    })

    if (res.statusCode !== 200) {
      resultado.erro = 'Erro ao consultar Banco Central (HTTP ' + res.statusCode + ')'
      console.error('[incc] cron: ' + resultado.erro)
      registrarLog('cron', resultado)
      return
    }

    const data = JSON.parse(res.raw)
    const indicesCol = $app.findCollectionByNameOrId('indices_incc')
    const recent = data.slice(-36)
    resultado.totalProcessado = recent.length

    for (let i = 0; i < recent.length; i++) {
      const item = recent[i] // { data: "01/MM/YYYY", valor: "0,32" }
      const parts = String(item.data).split('/')
      if (parts.length !== 3) continue
      const mes = parts[2] + '-' + parts[1]
      const dateIso = parts[2] + '-' + parts[1] + '-' + parts[0] + ' 00:00:00.000Z'
      const variacao = parseFloat(String(item.valor).replace(',', '.'))
      if (isNaN(variacao)) {
        console.warn('[incc] cron: valor inválido para ' + mes + ': ' + item.valor)
        continue
      }

      try {
        const existing = $app.findFirstRecordByFilter('indices_incc', "mes = '" + mes + "'")
        existing.set('variacao_mensal', variacao)
        existing.set('data_referencia', dateIso)
        existing.set('fonte', 'bcb_sgs_192')
        $app.save(existing)
        resultado.atualizados++
      } catch (_) {
        const rec = new Record(indicesCol)
        rec.set('mes', mes)
        rec.set('data_referencia', dateIso)
        rec.set('variacao_mensal', variacao)
        rec.set('fonte', 'bcb_sgs_192')
        $app.save(rec)
        resultado.inseridos++
      }
      resultado.ultimoMes = mes
    }

    resultado.success = true
    console.log(
      '[incc] cron OK — ' +
        resultado.inseridos +
        ' inseridos, ' +
        resultado.atualizados +
        ' atualizados (de ' +
        resultado.totalProcessado +
        ' meses), último mês ' +
        resultado.ultimoMes,
    )
    registrarLog('cron', resultado)
  } catch (err) {
    const erro = (err && err.message) || String(err)
    resultado.erro = erro
    console.error('[incc] cron falhou: ' + erro)
    registrarLog('cron', resultado)
  }
})

// Endpoint para calcular a correção de um imóvel com base no INCC
routerAdd('GET', '/backend/v1/incc/calcular', (c) => {
  try {
    const valorOriginal = parseFloat(c.request.url.query().get('valor') || '0')
    const mesBase = c.request.url.query().get('mesBase') || '' // ex: "2024-01"
    const defasagem = parseInt(c.request.url.query().get('defasagem') || '2', 10)

    if (!valorOriginal || !mesBase) {
      return c.json(400, { error: "Informe 'valor' e 'mesBase' (YYYY-MM)" })
    }

    // Busca todos os índices INCC ordenados por mês
    const indices = $app.findRecordsByFilter('indices_incc', "mes >= ''", 'mes', 200, 0)

    // Mês de referência atual com base na defasagem
    const hoje = new Date()
    const refDate = new Date(hoje.getFullYear(), hoje.getMonth() - defasagem, 1)
    const refAno = refDate.getFullYear()
    const refMesNum = String(refDate.getMonth() + 1).padStart(2, '0')
    const mesReferencia = refAno + '-' + refMesNum

    let fatorAcumulado = 1.0
    const mesesAplicados = []

    for (let i = 0; i < indices.length; i++) {
      const idxMes = indices[i].getString('mes')
      // Aplica do mês base até o mês de referência
      if (idxMes >= mesBase && idxMes <= mesReferencia) {
        const variacao = indices[i].getFloat('variacao_mensal')
        fatorAcumulado *= 1.0 + variacao / 100.0
        mesesAplicados.push({
          mes: idxMes,
          variacao: variacao,
        })
      }
    }

    const valorCorrigido = valorOriginal * fatorAcumulado
    const correcaoAcumulada = valorCorrigido - valorOriginal
    const percentualAcumulado = (fatorAcumulado - 1.0) * 100.0

    return c.json(200, {
      valorOriginal: valorOriginal,
      valorCorrigido: Math.round(valorCorrigido * 100) / 100,
      correcaoAcumulada: Math.round(correcaoAcumulada * 100) / 100,
      percentualAcumulado: Math.round(percentualAcumulado * 100) / 100,
      mesBase: mesBase,
      mesReferencia: mesReferencia,
      defasagemMeses: defasagem,
      mesesAplicadosCount: mesesAplicados.length,
      historico: mesesAplicados,
    })
  } catch (err) {
    return c.json(500, { error: err.message || String(err) })
  }
})
