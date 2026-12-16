// INCC via AGENTE nativo Skip Cloud ("incc-web", migração 0037) — captura mensal.
//
// O agente busca o INCC da FGV do mês anterior na WEB (api.bcb.gov.br bloqueia
// com 403 o IP de datacenter — por isso o cron incc_cron em incc_sync.pb.js
// nunca captura; o agente lê notícias/sites públicos em vez da API).
//
// Este arquivo é o DISPARADOR: cron no dia 8 de cada mês (FGV divulga no início
// do mês seguinte) + rota admin de teste. O agente NÃO grava nada — este hook
// valida a resposta e grava com fonte "agente_web".
//
// IMPORTANTE (JSVM do PocketBase): callbacks de cronAdd/routerAdd NÃO enxergam
// declarações de topo de arquivo — toda a lógica está duplicada inline dentro de
// cada callback (mesmo padrão de incc_sync.pb.js).

// ─── Função definida em migração (não disponível em hooks): cria usuário de ───
// ─── serviço idempotente. Aqui, procuramos um admin real como user_id.      ───

// Cron mensal: dia 8 de cada mês, 10:00 UTC (07:00 em Brasília). A FGV divulga
// o INCC do mês anterior no início do mês seguinte (entre os dias 5 e 10).
cronAdd('incc_agente_cron', '0 10 8 * *', () => {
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
  const registrarLog = function (origem, resultado, aviso) {
    try {
      const col = $app.findCollectionByNameOrId('incc_sync_log')
      const log = new Record(col)
      log.set('origem', origem) // select(cron|manual)
      log.set('sucesso', !!resultado.success)
      log.set('inseridos', resultado.inseridos || 0)
      log.set('atualizados', resultado.atualizados || 0)
      log.set('total_meses', resultado.totalProcessado || 0)
      log.set('ultimo_mes', resultado.ultimoMes || '')
      log.set(
        'erro',
        ((aviso ? '[aviso] ' + aviso + ' — ' : '') + (resultado.erro || '')).substring(0, 500),
      )
      log.set('duracao_ms', Date.now() - inicioMs)
      $app.save(log)
    } catch (e) {
      console.error(
        '[incc-agente] falha ao gravar incc_sync_log: ' + ((e && e.message) || String(e)),
      )
    }
  }

  // Calcula o mês anterior ao mês corrente (AAAA-MM).
  const mesAlvo = (function () {
    const agora = new Date()
    const ref = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth() - 1, 1))
    const m = String(ref.getUTCMonth() + 1).padStart(2, '0')
    return ref.getUTCFullYear() + '-' + m
  })()

  try {
    // IDEMPOTÊNCIA: se o mês já existe em indices_incc, não toca nele.
    // O índice único idx_indices_incc_mes é a garantia final; o find é a primeira.
    try {
      $app.findFirstRecordByFilter('indices_incc', "mes = '" + mesAlvo + "'")
      resultado.success = true
      resultado.totalProcessado = 1
      resultado.ultimoMes = mesAlvo
      console.log('[incc-agente] mês ' + mesAlvo + ' já existe em indices_incc — nada a fazer')
      registrarLog('cron', resultado, 'mês já existente — agente não acionado')
      return
    } catch (_) {
      // não existe — segue
    }

    // user_id do agente: precisa ser um registro REAL de users. O cron usa o
    // dono/admin (mesmo não logado, o runtime carrega o user para a conversa).
    let userId = ''
    try {
      const admin = $app.findFirstRecordByFilter('users', 'is_admin = true')
      userId = admin.id
    } catch (_) {
      const qualquer = $app.findFirstRecordByFilter('users', "email != ''")
      userId = qualquer.id
    }
    if (!userId) throw new Error('nenhum usuário encontrado para rodar o agente')

    // ─── Agente nativo: busca na web e CONFIRMA em fontes confiáveis ───
    const chat = $ai.agent('incc-web').chat({
      user_id: userId,
      message:
        'Informe o INCC (IGP-M/INCC, FGV) do mês ' +
        mesAlvo +
        '. Busque em fontes públicas da web e confirme em pelo menos duas fontes independentes antes de responder. Devolva o JSON no formato combinado.',
    })

    const bruto = (chat && chat.content) || ''
    console.log('[incc-agente] resposta bruta do agente: ' + bruto.substring(0, 800))

    // Parse defensivo: modelos às vezes cercam o JSON de cercas ```json.
    const limpo = bruto.replace(/```json/gi, '```')
    const match = limpo.match(/\{[\s\S]*\}/)
    if (!match) throw new Error('resposta do agente sem JSON: ' + bruto.substring(0, 200))
    const parsed = JSON.parse(match[0])

    const conf = parsed['confirmação'] === true || parsed['confirmacao'] === true
    const fontes = Array.isArray(parsed['confirmações'])
      ? parsed['confirmações']
      : Array.isArray(parsed['confirmacoes'])
        ? parsed['confirmacoes']
        : []
    const valor = typeof parsed.valor === 'number' ? parsed.valor : parseFloat(parsed.valor)

    // Sem confirmação em fonte confiável → NÃO inventa: registra pendente e avisa.
    if (!conf || isNaN(valor) || fontes.length < 2) {
      resultado.erro =
        'INCC ' +
        mesAlvo +
        ' NÃO confirmado em fontes confiáveis — mês fica pendente. Observação do agente: ' +
        String(parsed['observação'] || parsed['observacao'] || '(sem observação)') +
        ' | fontes: ' +
        JSON.stringify(fontes).substring(0, 300)
      console.warn('[incc-agente] PENDENTE: ' + resultado.erro)
      avisarDono(mesAlvo, 'não confirmado', resultado.erro)
      registrarLog('cron', resultado, 'INCC ' + mesAlvo + ' pendente de confirmação')
      return
    }

    // ─── Gravação idempotente (o find no início já cobriu; re-checa por segurança) ───
    const indicesCol = $app.findCollectionByNameOrId('indices_incc')
    const dataIso = mesAlvo + '-01 00:00:00.000Z'
    try {
      const existente = $app.findFirstRecordByFilter('indices_incc', "mes = '" + mesAlvo + "'")
      // Existe: NUNCA sobrescreve (garantia exigida pelo projeto).
      resultado.success = true
      resultado.totalProcessado = 1
      resultado.ultimoMes = mesAlvo
      console.log(
        '[incc-agente] mês ' + mesAlvo + ' apareceu durante a execução — registro intocado',
      )
      registrarLog('cron', resultado, 'mês já existente — valor do agente descartado')
      return
    } catch (_) {
      const rec = new Record(indicesCol)
      rec.set('mes', mesAlvo)
      rec.set('data_referencia', dataIso)
      rec.set('variacao_mensal', valor)
      rec.set('fonte', 'agente_web')
      $app.save(rec)
      resultado.inseridos = 1
      resultado.success = true
      resultado.totalProcessado = 1
      resultado.ultimoMes = mesAlvo
      console.log(
        '[incc-agente] OK: ' +
          mesAlvo +
          ' = ' +
          valor +
          '% (fonte agente_web) — fontes: ' +
          JSON.stringify(fontes).substring(0, 300),
      )
      registrarLog('cron', resultado, '')
    }
  } catch (err) {
    const erro = (err && err.message) || String(err)
    resultado.erro = erro
    console.error('[incc-agente] falhou: ' + erro)
    try {
      avisarDono(mesAlvo, 'falha na execução', erro)
    } catch (_) {}
    registrarLog('cron', resultado, '')
  }

  // Aviso ao dono quando o mês fica pendente ou falha. Envio de e-mail
  // transacional usa $app.newMailClient() (JSVM PocketBase).
  function avisarDono(mes, motivo, detalhe) {
    try {
      let email = ''
      try {
        const admin = $app.findFirstRecordByFilter('users', 'is_admin = true')
        if (admin.emailVisibility()) email = admin.email()
        else email = admin.email() // em records de auth, email() lê mesmo oculto
      } catch (_) {
        return // sem admin conhecido — só o log registra
      }
      if (!email) return
      const mail = $app.newMailClient()
      mail.send(
        new MailerMessage({
          from: { address: mail.from, name: 'Quitafy' },
          to: [{ address: email }],
          subject: '[Quitafy] INCC ' + mes + ' pendente — ação manual',
          html:
            '<p>O agente de coleta do INCC não conseguiu confirmar o valor do mês <b>' +
            mes +
            '</b> (' +
            motivo +
            ').</p><pre>' +
            String(detalhe).replace(/</g, '&lt;').substring(0, 1000) +
            '</pre><p>O índice NÃO foi gravado em indices_incc. Verifique manualmente e cadastre pelo painel (ou rode a rota /backend/v1/incc/agente/teste).</p>',
        }),
      )
      console.log('[incc-agente] aviso enviado ao dono (' + email + ')')
    } catch (e) {
      console.error(
        '[incc-agente] falha ao enviar aviso ao dono: ' + ((e && e.message) || String(e)),
      )
    }
  }
})

// ─── Rota admin de teste: roda o MESMO fluxo do cron sob demanda (não grava ───
// ─── mês que já existe). Permite validar o agente antes do dia 8.          ───
routerAdd(
  'GET',
  '/backend/v1/incc/agente/teste',
  (c) => {
    if (!c.auth || (typeof c.auth === 'function' ? !c.auth() : !c.auth.id)) {
      return c.json(401, { error: 'auth required' })
    }
    let isAdmin = false
    try {
      const auth = typeof c.auth === 'function' ? c.auth() : c.auth
      isAdmin =
        auth &&
        auth.id &&
        $app.findFirstRecordByFilter('users', "id = '" + auth.id + "' && is_admin = true")
          ? true
          : false
    } catch (_) {
      isAdmin = false
    }
    if (!isAdmin) return c.json(403, { error: 'somente admin' })

    const inicioMs = Date.now()
    const corpo = c.requestInfo().body || {}
    const query = c.requestInfo().query || {}
    const mesAlvo =
      String(query.mes || corpo.mes || '').trim() ||
      (function () {
        const agora = new Date()
        const ref = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth() - 1, 1))
        const m = String(ref.getUTCMonth() + 1).padStart(2, '0')
        return ref.getUTCFullYear() + '-' + m
      })()

    const resultado = {
      mes: mesAlvo,
      success: false,
      inseridos: 0,
      atualizados: 0,
      totalProcessado: 0,
      ultimoMes: '',
      erro: '',
    }

    try {
      // IDEMPOTÊNCIA idêntica ao cron.
      let existente = null
      try {
        existente = $app.findFirstRecordByFilter('indices_incc', "mes = '" + mesAlvo + "'")
      } catch (_) {}
      if (existente) {
        resultado.success = true
        resultado.totalProcessado = 1
        resultado.ultimoMes = mesAlvo
        resultado.erro = 'mês já existe em indices_incc — nada gravado (registro intocado)'
        const log = new Record($app.findCollectionByNameOrId('incc_sync_log'))
        log.set('origem', 'manual')
        log.set('sucesso', true)
        log.set('total_meses', 1)
        log.set('ultimo_mes', mesAlvo)
        log.set('erro', '[teste] mês já existente — agente não acionado')
        log.set('duracao_ms', Date.now() - inicioMs)
        $app.save(log)
        return c.json(200, {
          success: true,
          mes: mesAlvo,
          acao: 'nenhuma',
          detalhe: resultado.erro,
          registro_atual: {
            variacao_mensal: existente.getFloat('variacao_mensal'),
            fonte: existente.getString('fonte'),
          },
        })
      }

      const chat = $ai.agent('incc-web').chat({
        user_id: (typeof c.auth === 'function' ? c.auth() : c.auth).id,
        message:
          'Informe o INCC (IGP-M/INCC, FGV) do mês ' +
          mesAlvo +
          '. Busque em fontes públicas da web e confirme em pelo menos duas fontes independentes antes de responder. Devolva o JSON no formato combinado.',
      })

      const bruto = (chat && chat.content) || ''
      console.log('[incc-agente] (teste) resposta bruta do agente: ' + bruto.substring(0, 800))
      const limpo = bruto.replace(/```json/gi, '```')
      const match = limpo.match(/\{[\s\S]*\}/)
      if (!match) throw new Error('resposta do agente sem JSON: ' + bruto.substring(0, 200))
      const parsed = JSON.parse(match[0])

      const conf = parsed['confirmação'] === true || parsed['confirmacao'] === true
      const fontes = Array.isArray(parsed['confirmações'])
        ? parsed['confirmações']
        : Array.isArray(parsed['confirmacoes'])
          ? parsed['confirmacoes']
          : []
      const valor = typeof parsed.valor === 'number' ? parsed.valor : parseFloat(parsed.valor)

      if (!conf || isNaN(valor) || fontes.length < 2) {
        const detalhe =
          'INCC ' +
          mesAlvo +
          ' NÃO confirmado — pendente. Observação: ' +
          String(parsed['observação'] || parsed['observacao'] || '(sem observação)') +
          ' | fontes: ' +
          JSON.stringify(fontes).substring(0, 300)
        const log = new Record($app.findCollectionByNameOrId('incc_sync_log'))
        log.set('origem', 'manual')
        log.set('sucesso', false)
        log.set('total_meses', 1)
        log.set('ultimo_mes', mesAlvo)
        log.set('erro', ('[teste] ' + detalhe).substring(0, 500))
        log.set('duracao_ms', Date.now() - inicioMs)
        $app.save(log)
        return c.json(200, {
          success: false,
          mes: mesAlvo,
          acao: 'pendente',
          detalhe: detalhe,
          bruto: bruto.substring(0, 1000),
        })
      }

      // Re-checa antes de gravar (mesma garantia do cron).
      let apareceu = null
      try {
        apareceu = $app.findFirstRecordByFilter('indices_incc', "mes = '" + mesAlvo + "'")
      } catch (_) {}
      if (apareceu) {
        return c.json(200, {
          success: true,
          mes: mesAlvo,
          acao: 'nenhuma',
          detalhe: 'mês já existente — valor do agente descartado',
          registro_atual: {
            variacao_mensal: apareceu.getFloat('variacao_mensal'),
            fonte: apareceu.getString('fonte'),
          },
        })
      }

      const indicesCol = $app.findCollectionByNameOrId('indices_incc')
      const rec = new Record(indicesCol)
      rec.set('mes', mesAlvo)
      rec.set('data_referencia', mesAlvo + '-01 00:00:00.000Z')
      rec.set('variacao_mensal', valor)
      rec.set('fonte', 'agente_web')
      $app.save(rec)

      const log = new Record($app.findCollectionByNameOrId('incc_sync_log'))
      log.set('origem', 'manual')
      log.set('sucesso', true)
      log.set('inseridos', 1)
      log.set('total_meses', 1)
      log.set('ultimo_mes', mesAlvo)
      log.set('duracao_ms', Date.now() - inicioMs)
      $app.save(log)

      return c.json(200, {
        success: true,
        mes: mesAlvo,
        acao: 'inserido',
        valor: valor,
        fontes: fontes,
        observacao: parsed['observação'] || parsed['observacao'] || '',
      })
    } catch (err) {
      const erro = (err && err.message) || String(err)
      try {
        const log = new Record($app.findCollectionByNameOrId('incc_sync_log'))
        log.set('origem', 'manual')
        log.set('sucesso', false)
        log.set('ultimo_mes', mesAlvo)
        log.set('erro', ('[teste] ' + erro).substring(0, 500))
        log.set('duracao_ms', Date.now() - inicioMs)
        $app.save(log)
      } catch (_) {}
      return c.json(500, { success: false, error: erro })
    }
  },
  $apis.requireAuth(),
)
