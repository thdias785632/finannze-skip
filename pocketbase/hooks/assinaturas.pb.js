/**
 * Assinaturas Quitafy via Stripe — TODA chamada ao Stripe passa pelo conector
 * owner ($connectors.executeAsOwner com a conta Stripe conectada pelo dono no
 * painel Conectores). Nenhuma chave de API vive neste código.
 *
 * Rotas (todas autenticadas por token de usuário):
 *   GET  /backend/v1/assinatura           — estado da assinatura do usuário
 *   POST /backend/v1/assinatura/checkout  — cria a Checkout Session e devolve url
 *   GET  /backend/v1/assinatura/retorno   — volta do Stripe; ativa o plano
 * Cron a cada 6h: garante ativação de sessão paga sem retorno e queda p/ básico.
 *
 * MUDANÇA DE PLANO (sem segunda assinatura — nunca há cobrança dupla):
 *   - UPGRADE (plano superior): se já há assinatura Stripe ativa, a rota
 *     atualiza O ITEM da assinatura existente para o novo price com
 *     proration_behavior='always_invoice' (a Stripe cobra a diferença
 *     proporcional ao ciclo restante) e devolve { modo: 'upgrade', ... } —
 *     NÃO cria Checkout Session.
 *   - DOWNGRADE (plano inferior ou igual): nada é cobrado na hora; a
 *     Checkout Session criada vai com subscription_data.metadata
 *     { trocar_de: planoAtual, aplicar_no_fim: '1' } e o cliente cancela a
 *     renovação (cancel_at_period_end) — o plano atual vale até o fim do
 *     período pago; quando o cliente confere a tela de retorno com um
 *     downgrade agendado, o hook marca o agendamento (stripe_plano_anterior).
 *
 * O cancelamento (POST /backend/v1/assinatura/cancelar) com o ramo do direito
 * de arrependimento do CDC (art. 49 — 7 dias) vive em
 * pocketbase/hooks/assinatura_cancelamento.pb.js (mesmo diretório pb_hooks).
 *
 * Ativação é idempotente: roda no retorno do checkout (navegação de success_url)
 * e no cron (checkout.session.completed não chega por webhook aqui — o app
 * consulta a sessão direto na Stripe).
 *
 * Notas JSVM PocketBase (obrigatórias):
 *   - callbacks routerAdd NÃO enxergam declarações de topo: todo helper e toda
 *     constante vivem INLINE dentro de cada callback;
 *   - $http.send devolve { statusCode, json, raw, body } — nunca "status";
 *   - secrets via $secrets.get/$os.getenv (não usados aqui: conector owner).
 */

routerAdd('GET', '/backend/v1/assinatura', (c) => {
  try {
    // JSVM: `auth` pode vir como MÉTODO ou como PROPRIEDADE do evento — chamar
    // como função quando é propriedade lança "Not a function: [object Object]"
    // e derruba a rota inteira. Forma defensiva que funciona nos dois bindings.
    const auth = typeof c.auth === 'function' ? c.auth() : c.auth
    if (!auth || !auth.id) return c.json(401, { error: 'Não autenticado' })
    const rec = $app.findRecordById('users', auth.id)
    const status = rec.getString('stripe_status') || ''
    const plano = rec.getString('stripe_plano') || ''
    const sub = rec.getString('stripe_subscription_id') || ''
    const fim = rec.getDateTime('stripe_periodo_fim')

    // Data de início da assinatura (base do prazo de 7 dias do arrependimento,
    // CDC art. 49): stripe_inicio → fallback created (cadastro).
    function dataIso(dt) {
      if (!dt || typeof dt.string !== 'function') return ''
      if (typeof dt.isZero === 'function' && dt.isZero()) return ''
      return dt.string()
    }
    const inicio = dataIso(rec.getDateTime('stripe_inicio')) || dataIso(rec.getDateTime('created'))

    function prazoArrependimento(inicioIso) {
      if (!inicioIso) return { dentro: false, diasRestantes: 0, fim: null }
      const t = new Date(inicioIso).getTime()
      if (Number.isNaN(t)) return { dentro: false, diasRestantes: 0, fim: null }
      const fimPrazo = new Date(t + 7 * 24 * 60 * 60 * 1000)
      const restante = fimPrazo.getTime() - Date.now()
      return {
        dentro: restante > 0,
        diasRestantes: restante <= 0 ? 0 : Math.ceil(restante / (24 * 60 * 60 * 1000)),
        fim: fimPrazo.toISOString(),
      }
    }
    const prazo = prazoArrependimento(inicio)

    // Última mudança de plano (upgrade): janela de 7 dias do arrependimento DA
    // MUDANÇA — dentro dela, cancelar estorna a diferença e volta ao plano
    // anterior (a assinatura original continua válida, não é o Básico).
    const mudancaEm = dataIso(rec.getDateTime('stripe_mudanca_em'))
    const prazoMudanca = prazoArrependimento(mudancaEm)
    const planoAnterior = rec.getString('stripe_plano_anterior') || ''

    return c.json(200, {
      ativa: (status === 'active' || status === 'canceling') && !!sub,
      cancelando: status === 'canceling' || rec.getBool('stripe_cancelar'),
      plano: plano,
      status: status,
      periodoFim:
        fim && typeof fim.string === 'function'
          ? fim.isZero && typeof fim.isZero === 'function' && fim.isZero()
            ? null
            : fim.string()
          : null,
      subscriptionId: sub,
      planoDesejado: rec.getString('stripe_plano_desejado') || '',
      inicio: inicio,
      arrependimento: {
        dentro: prazo.dentro,
        diasRestantes: prazo.diasRestantes,
        fim: prazo.fim,
      },
      mudanca: planoAnterior
        ? {
            de: planoAnterior,
            em: mudancaEm,
            arrependimento: {
              dentro: prazoMudanca.dentro,
              diasRestantes: prazoMudanca.diasRestantes,
              fim: prazoMudanca.fim,
            },
          }
        : null,
    })
  } catch (err) {
    console.error(
      '[assinaturas] erro no estado:',
      (err && err.message) || err,
      (err && err.stack) || '',
    )
    return c.json(500, { error: 'Falha ao consultar assinatura' })
  }
})

cronAdd('assinaturas_cron', '0 */6 * * *', () => {
  try {
    const ORDEM = ['basico', 'bronze', 'prata', 'ouro']

    function conector(tool, args) {
      const res = $connectors.executeAsOwner(tool, args || {})
      if (res && res.successful && res.data) return res.data
      const detalhe = res && res.error ? res.error : JSON.stringify(res)
      throw new Error('Stripe (' + tool + '): ' + detalhe)
    }

    function ativarAssinatura(userId, dados) {
      const rec = $app.findRecordById('users', userId)
      rec.set('stripe_customer_id', dados.customerId || rec.getString('stripe_customer_id') || '')
      rec.set('stripe_subscription_id', dados.subscriptionId || '')
      rec.set('stripe_status', dados.status || 'active')
      rec.set('stripe_plano', dados.plano)
      rec.set('stripe_periodo_fim', dados.periodoFim || null)
      rec.set('stripe_cancelar', false)
      rec.set('plan', dados.plano)
      if (dados.priceId) rec.set('stripe_ultimo_price', dados.priceId)
      // início da assinatura = base do prazo de 7 dias do arrependimento
      // (CDC art. 49): só grava na PRIMEIRA ativação (renovação não reinicia
      // o prazo); fallback é created (feito na leitura).
      if (dados.inicio) {
        rec.set('stripe_inicio', dados.inicio)
      } else if (!rec.getString('stripe_inicio')) {
        rec.set('stripe_inicio', new Date().toISOString())
      }
      if (dados.mudancaDe) {
        // ativação de um DOWNGRADE agendado: a assinatura anterior (superior)
        // vale até o fim do período pago — a "mudança" p/ o arrependimento é
        // a que entra em vigor agora, voltando ao plano que acabou de terminar
        rec.set('stripe_plano_anterior', dados.mudancaDe)
        rec.set('stripe_mudanca_em', new Date().toISOString())
      } else {
        rec.set('stripe_plano_anterior', '')
      }
      $app.save(rec)
      console.log(
        '[assinaturas] plano ' +
          dados.plano +
          ' ativado para usuário ' +
          userId +
          ' (assinatura ' +
          (dados.subscriptionId || '?') +
          ')',
      )
    }

    // --- sessões completas de até 48h cuja ativação não aconteceu (aba fechada)
    const agora = new Date()
    const recentes = $app.findRecordsByFilter(
      'users',
      "plan = 'basico' && stripe_customer_id != '' && stripe_subscription_id = ''",
      '',
      50,
      0,
    )
    recentes.forEach(function (rec) {
      try {
        const sessoes = conector('STRIPE_LIST_CHECKOUT_SESSIONS', {
          customer: rec.getString('stripe_customer_id'),
          status: 'complete',
          limit: 20,
        })
        const pendente = (
          sessoes && Array.isArray(sessoes)
            ? sessoes
            : sessoes && sessoes.data
              ? Array.isArray(sessoes.data)
                ? sessoes.data
                : []
              : []
        ).find(function (s) {
          return (
            s.metadata &&
            s.metadata.user_id === rec.id &&
            s.metadata.plano &&
            ORDEM.indexOf(s.metadata.plano) > 0 &&
            (s.payment_status === 'paid' || s.status === 'complete')
          )
        })
        if (!pendente) return
        const subId =
          typeof pendente.subscription === 'object'
            ? pendente.subscription.id
            : pendente.subscription
        let fim = null
        let subDetalhe = null
        if (subId) {
          // catálogo do conector não tem "get subscription" por id solto: a
          // busca é customer + subscription_exposed_id
          subDetalhe = conector('STRIPE_GET_CUSTOMERS_CUSTOMER_SUBS_SUB_EXPOSED_ID', {
            customer: rec.getString('stripe_customer_id'),
            subscription_exposed_id: subId,
          })
          fim =
            subDetalhe && subDetalhe.current_period_end
              ? new Date(subDetalhe.current_period_end * 1000).toISOString()
              : null
        }
        const metaPendente = pendente.metadata || {}
        ativarAssinatura(rec.id, {
          customerId: rec.getString('stripe_customer_id'),
          subscriptionId: subId,
          status: 'active',
          plano: pendente.metadata.plano,
          periodoFim: fim,
          priceId:
            subDetalhe && subDetalhe.items && subDetalhe.items.data && subDetalhe.items.data[0]
              ? subDetalhe.items.data[0].price && subDetalhe.items.data[0].price.id
                ? subDetalhe.items.data[0].price.id
                : ''
              : '',
          // downgrade agendado no checkout: a troca vira "mudança" só quando o
          // novo plano entra em vigor (fim do período pago do anterior)
          mudancaDe:
            metaPendente.trocar_de && ORDEM.indexOf(metaPendente.trocar_de) > 0
              ? metaPendente.trocar_de
              : null,
          // data da sessão paga = início da assinatura (prazo de 7 dias)
          inicio:
            pendente.created && Number.isFinite(Number(pendente.created))
              ? new Date(Number(pendente.created) * 1000).toISOString()
              : null,
        })
      } catch (e) {
        console.error(
          '[assinaturas] erro na sessão pendente de ' + rec.id + ':',
          (e && e.message) || e,
        )
      }
    })

    // --- vencidos: canceling com período passado → renova o plano desejado
    // (downgrade agendado) ou cai para basico
    // JSVM: callbacks do cron NÃO enxergam declarações de outros callbacks —
    // itens() precisa existir aqui também (renovarPlano lança "itens is not
    // defined" na renovação pós-downgrade).
    function itens(res) {
      if (!res) return []
      if (Array.isArray(res)) return res
      if (res.data && Array.isArray(res.data)) return res.data
      return []
    }

    function renovarPlano(recUser, plano) {
      const PRECOS_CENTAVOS = { bronze: 999, prata: 1499, ouro: 1999 }
      const NOMES = { bronze: 'Quitafy Bronze', prata: 'Quitafy Prata', ouro: 'Quitafy Ouro' }
      const lista = conector('STRIPE_LIST_PRODUCTS', { limit: 100 })
      const produto = itens(lista).find(function (p) {
        return p.metadata && p.metadata.plano === plano && p.metadata.app === 'quitafy'
      })
      if (!produto) throw new Error('Produto ' + plano + ' não encontrado na Stripe')
      const precos = itens(
        conector('STRIPE_LIST_PRICES', { product: produto.id, active: true, limit: 100 }),
      )
      const preco = precos.find(function (pr) {
        return (
          pr.active &&
          pr.currency === 'brl' &&
          pr.unit_amount === PRECOS_CENTAVOS[plano] &&
          pr.recurring &&
          pr.recurring.interval === 'month'
        )
      })
      if (!preco) throw new Error('Price de ' + NOMES[plano] + ' não encontrado na Stripe')
      // assinatura nova no mesmo customer, cobrada off-session no cartão salvo
      const nova = conector('STRIPE_CREATE_SUBSCRIPTION', {
        customer: recUser.getString('stripe_customer_id'),
        items: [{ price: preco.id, quantity: 1 }],
        payment_behavior: 'error_if_incomplete',
        metadata: { app: 'quitafy', user_id: recUser.id, plano: plano },
      })
      if (!nova || !nova.id) throw new Error('Stripe não criou a assinatura de renovação')
      recUser.set('stripe_subscription_id', nova.id)
      recUser.set('stripe_status', 'active')
      recUser.set('stripe_plano', plano)
      recUser.set('plan', plano)
      recUser.set('stripe_cancelar', false)
      recUser.set('stripe_plano_desejado', '')
      if (nova.current_period_end) {
        recUser.set('stripe_periodo_fim', new Date(nova.current_period_end * 1000).toISOString())
      }
      if (nova.items && nova.items.data && nova.items.data[0] && nova.items.data[0].price) {
        const priceId = nova.items.data[0].price.id || nova.items.data[0].price
        if (priceId) recUser.set('stripe_ultimo_price', priceId)
      }
      $app.save(recUser)
      console.log('[assinaturas] renovação pós-downgrade: usuário ' + recUser.id + ' → ' + plano)
    }

    // JSVM: o macro @agora não existe no parser de filtro do PocketBase — a
    // comparação de data vai com o timestamp ISO resolvido aqui (o log do cron
    // registrava "invalid right operand \"@agora\"" a cada execução).
    const agoraIso = agora.toISOString()
    const vencidos = $app.findRecordsByFilter(
      'users',
      "plan != 'basico' && stripe_status = 'canceling' && stripe_periodo_fim != '' && stripe_periodo_fim < \"" +
        agoraIso +
        '"',
      '',
      100,
      0,
    )
    vencidos.forEach(function (rec) {
      try {
        const sub = rec.getString('stripe_subscription_id') || ''
        if (sub) {
          // catálogo do conector não tem "get subscription" por id solto: a
          // busca é customer + subscription_exposed_id
          const st = conector('STRIPE_GET_CUSTOMERS_CUSTOMER_SUBS_SUB_EXPOSED_ID', {
            customer: rec.getString('stripe_customer_id'),
            subscription_exposed_id: sub,
          })
          const fim = st && st.current_period_end
          // ainda não venceu na Stripe (relógio local adiantado): não derruba
          if (fim && new Date(fim * 1000) > agora) {
            rec.set('stripe_periodo_fim', new Date(fim * 1000).toISOString())
            $app.save(rec)
            return
          }
        }
        const desejado = rec.getString('stripe_plano_desejado') || ''
        if (desejado && desejado !== 'basico') {
          try {
            renovarPlano(rec, desejado)
            return
          } catch (eRen) {
            console.error(
              '[assinaturas] renovação pós-downgrade falhou p/ ' + rec.id + ':',
              (eRen && eRen.message) || eRen,
            )
          }
        }
        rec.set('plan', 'basico')
        rec.set('stripe_status', 'canceled')
        rec.set('stripe_cancelar', false)
        rec.set('stripe_plano_desejado', '')
        $app.save(rec)
        console.log('[assinaturas] período vencido: usuário ' + rec.id + ' caiu para basico')
      } catch (e) {
        console.error('[assinaturas] erro no vencimento de ' + rec.id + ':', (e && e.message) || e)
      }
    })
  } catch (err) {
    console.error('[assinaturas] erro no cron:', (err && err.message) || err)
  }
})

routerAdd('POST', '/backend/v1/assinatura/checkout', (c) => {
  try {
    // Preços mensais vigentes: Bronze R$ 9,99, Prata R$ 14,99 (desativado), Ouro R$ 19,99
    const PRECOS_CENTAVOS = { bronze: 999, prata: 1499, ouro: 1999 }
    const NOMES = { bronze: 'Quitafy Bronze', prata: 'Quitafy Prata', ouro: 'Quitafy Ouro' }

    // O conector devolve { successful, data, error } e o data é o ENVELOPE do
    // Stripe ({ object: 'list', data: [...], ... } ou o próprio objeto Stripe).
    function conector(tool, args) {
      const res = $connectors.executeAsOwner(tool, args || {})
      if (res && res.successful && res.data) return res.data
      const detalhe = res && res.error ? res.error : JSON.stringify(res)
      throw new Error('Stripe (' + tool + '): ' + detalhe)
    }

    // Envelope de lista do Stripe: { object: 'list', data: [...] }
    function itens(res) {
      if (!res) return []
      if (Array.isArray(res)) return res
      if (res.data && Array.isArray(res.data)) return res.data
      return []
    }

    function precoDoPlano(plano) {
      const lista = conector('STRIPE_LIST_PRODUCTS', { limit: 100 })
      const produtos = itens(lista)
      const existente = produtos.find(function (p) {
        return p.metadata && p.metadata.plano === plano && p.metadata.app === 'quitafy'
      })
      const centavos = PRECOS_CENTAVOS[plano]
      if (existente) {
        const precos = itens(
          conector('STRIPE_LIST_PRICES', { product: existente.id, active: true, limit: 100 }),
        )
        const ativo = precos.find(function (pr) {
          return (
            pr.active &&
            pr.currency === 'brl' &&
            pr.unit_amount === centavos &&
            pr.recurring &&
            pr.recurring.interval === 'month'
          )
        })
        if (ativo) return ativo.id
      }
      const produto = existente
        ? { id: existente.id }
        : conector('STRIPE_CREATE_PRODUCT', {
            name: NOMES[plano],
            description:
              'Assinatura mensal do plano ' + NOMES[plano].replace('Quitafy ', '') + ' do Quitafy',
            statement_descriptor: 'QUITAFY',
            metadata: { app: 'quitafy', plano: plano },
          })
      const preco = conector('STRIPE_CREATE_PRICE', {
        product: produto.id,
        currency: 'brl',
        unit_amount: centavos,
        recurring: { interval: 'month' },
        nickname: NOMES[plano] + ' mensal',
        metadata: { app: 'quitafy', plano: plano },
      })
      return preco.id
    }

    function clienteStripe(email, nome) {
      const achado = itens(conector('STRIPE_LIST_CUSTOMERS', { email: email, limit: 10 }))[0]
      if (achado) return achado.id
      const novo = conector('STRIPE_CREATE_CUSTOMER', {
        email: email,
        name: nome || 'Usuário Quitafy',
        description: 'Usuário Quitafy',
      })
      return novo.id
    }

    const auth = typeof c.auth === 'function' ? c.auth() : c.auth
    if (!auth || !auth.id) return c.json(401, { error: 'Não autenticado' })

    const info = c.requestInfo()
    const plano = info.body && info.body.plano
    if (!PRECOS_CENTAVOS[plano]) return c.json(400, { error: 'Plano inválido' })
    // O plano Prata está DESATIVADO por ora ("Em breve"): nenhuma assinatura
    // nova pode ser criada, mesmo que alguém chame a rota por fora — a trava
    // do frontend (card sem botão) não é segurança.
    if (plano === 'prata') {
      console.log('[assinaturas] checkout do prata negado (plano em breve):', auth.id)
      return c.json(400, {
        error:
          'O plano Prata chega em breve! Ele ainda não está disponível para assinatura — por ora, conheça o Bronze e o Ouro.',
      })
    }

    const origem = (info.headers && (info.headers.origin || info.headers.Origin)) || ''
    const base = String(origem || '').replace(/\/$/, '')
    if (!base) return c.json(400, { error: 'Origem não informada' })

    const email = typeof auth.email === 'function' ? auth.email() : auth.email
    if (!email) return c.json(400, { error: 'Usuário sem e-mail' })

    const rec = $app.findRecordById('users', auth.id)
    const ORDEM = ['basico', 'bronze', 'prata', 'ouro']
    const planoAtual = rec.getString('stripe_plano') || 'basico'
    const subIdLocal = rec.getString('stripe_subscription_id') || ''
    const statusLocal = rec.getString('stripe_status') || ''
    const customerId = clienteStripe(email, auth.getString('name'))
    let subAtiva = null
    if (subIdLocal && (statusLocal === 'active' || statusLocal === 'canceling')) {
      try {
        subAtiva = conector('STRIPE_GET_CUSTOMERS_CUSTOMER_SUBS_SUB_EXPOSED_ID', {
          customer: customerId,
          subscription_exposed_id: subIdLocal,
        })
      } catch (eSub) {
        console.error(
          '[assinaturas] sub local ' + subIdLocal + ' não achada na Stripe:',
          (eSub && eSub.message) || eSub,
        )
        subAtiva = null
      }
    }
    const subViva = subAtiva && subAtiva.status === 'active' ? subAtiva : null
    const planoAssinadoAtivo = !!subViva

    // ---- UPGRADE: atualiza O ITEM da assinatura EXISTENTE (nunca uma segunda
    // assinatura) com proration — a Stripe cobra a diferença proporcional ----
    if (planoAssinadoAtivo && ORDEM.indexOf(plano) > ORDEM.indexOf(planoAtual)) {
      const priceId = precoDoPlano(plano)
      // item de assinatura: só pode trocar de plano quando há EXATAMENTE 1
      // (mais de um item = assinatura legado/malformada: negamos, sem risco de
      // apagar cobrança); o item certo também é reconhecido pelo price atual
      const subItens = itens(
        conector('STRIPE_LIST_SUBSCRIPTION_ITEMS', { subscription: subViva.id, limit: 100 }),
      ).filter(function (it) {
        return !it.cancel_at_period_end
      })
      let item = null
      const priceAtual = rec.getString('stripe_ultimo_price') || ''
      if (subItens.length === 1) {
        item = subItens[0]
      } else if (subItens.length > 1 && priceAtual) {
        item = subItens.find(function (it) {
          return it.price && it.price.id === priceAtual
        })
      }
      if (!item) {
        throw new Error(
          'Não foi possível identificar o item da assinatura atual na Stripe — fale com o suporte para alterar o plano.',
        )
      }
      if (item.price && item.price.id === priceId) {
        return c.json(200, { modo: 'igual', plano: plano, url: '', sessionId: '' })
      }

      // o upgrade cancela um downgrade agendado: a renovação volta a ser ativa
      if (subViva.cancel_at_period_end) {
        conector('STRIPE_POST_V1_SUBSCRIPTIONS_LIST_SUBSCRIPTIONS', {
          subscription_id: subViva.id,
          cancel_at_period_end: false,
        })
      }

      // proration: a Stripe cobra a DIFERENÇA proporcional ao ciclo restante
      // (debita o upgrade agora) na MESMA assinatura — sem dupla cobrança
      const atualizada = conector('STRIPE_POST_CUSTOMERS_CUSTOMER_SUBS_SUB_EXPOSED_ID', {
        customer: customerId,
        subscription_exposed_id: subViva.id,
        items: [{ id: item.id, price: priceId }],
        proration_behavior: 'always_invoice',
      })

      // histórico p/ o arrependimento DA MUDANÇA (prazo de 7 dias da troca)
      const anterior = planoAtual
      rec.set('stripe_plano_anterior', anterior)
      rec.set('stripe_mudanca_em', new Date().toISOString())
      rec.set('stripe_plano_desejado', '')
      rec.set('stripe_plano', plano)
      rec.set('plan', plano)
      rec.set('stripe_ultimo_price', priceId)
      rec.set('stripe_status', 'active')
      rec.set('stripe_cancelar', false)
      const novoFim =
        atualizada && atualizada.current_period_end
          ? new Date(atualizada.current_period_end * 1000).toISOString()
          : null
      if (novoFim) rec.set('stripe_periodo_fim', novoFim)
      $app.save(rec)

      console.log(
        '[assinaturas] UPGRADE na mesma assinatura: usuário ' +
          auth.id +
          ' de ' +
          anterior +
          ' p/ ' +
          plano +
          ' (sub ' +
          subViva.id +
          ', proration)',
      )
      return c.json(200, {
        modo: 'upgrade',
        plano: plano,
        plano_atual: anterior,
        plano_novo: plano,
        url: '',
        sessionId: subViva.id,
      })
    }

    // ---- DOWNGRADE (plano inferior ou igual) com assinatura ativa: agendado
    // p/ o FIM DO CICLO — nada é cobrado na hora; o cron de assinaturas renova
    // na Stripe com o novo price quando o período pago termina ----
    if (planoAssinadoAtivo) {
      if (plano === planoAtual) {
        return c.json(200, { modo: 'igual', plano: plano, url: '', sessionId: '' })
      }
      conector('STRIPE_POST_V1_SUBSCRIPTIONS_LIST_SUBSCRIPTIONS', {
        subscription_id: subViva.id,
        cancel_at_period_end: true,
      })
      rec.set('stripe_plano_desejado', plano)
      rec.set('stripe_status', 'canceling')
      rec.set('stripe_cancelar', true)
      $app.save(rec)
      const entraEm = rec.getDateTime('stripe_periodo_fim')
      console.log(
        '[assinaturas] DOWNGRADE agendado p/ fim do ciclo: usuário ' + auth.id + ' p/ ' + plano,
      )
      return c.json(200, {
        modo: 'downgrade',
        plano: plano,
        plano_atual: planoAtual,
        plano_novo: plano,
        entra_em:
          entraEm && typeof entraEm.string === 'function'
            ? entraEm.isZero && typeof entraEm.isZero === 'function' && entraEm.isZero()
              ? null
              : entraEm.string()
            : null,
        cancela_renovacao_em:
          entraEm && typeof entraEm.string === 'function'
            ? entraEm.isZero && typeof entraEm.isZero === 'function' && entraEm.isZero()
              ? null
              : entraEm.string()
            : null,
        url: '',
        sessionId: '',
      })
    }

    // ---- NOVA ASSINATURA (sem Stripe ativa ou plano de catálogo ativo) ----
    // id do usuário vai no client_reference_id E no metadata: no cron a sessão
    // pendente é achada por metadata.user_id (não há webhook configurado aqui)
    const priceId = precoDoPlano(plano)
    const sessao = conector('STRIPE_CREATE_CHECKOUT_SESSION', {
      mode: 'subscription',
      customer: customerId,
      line_items: [{ price: priceId, quantity: 1 }],
      client_reference_id: auth.id,
      metadata: { user_id: auth.id, plano: plano, app: 'quitafy' },
      success_url: base + '/planos?checkout=ok&session_id={CHECKOUT_SESSION_ID}',
      cancel_url: base + '/planos?checkout=cancelado',
    })
    if (!sessao || !sessao.url) throw new Error('Stripe não devolveu a URL de checkout')

    console.log('[assinaturas] checkout criado: usuário ' + auth.id + ' plano ' + plano)
    return c.json(200, {
      modo: 'nova',
      plano: plano,
      url: sessao.url,
      sessionId: sessao.id,
    })
  } catch (err) {
    console.error(
      '[assinaturas] erro no checkout:',
      (err && err.message) || err,
      (err && err.stack) || '',
    )
    return c.json(502, { error: (err && err.message) || 'Falha ao iniciar checkout' })
  }
})

routerAdd('GET', '/backend/v1/assinatura/retorno', (c) => {
  try {
    const ORDEM = ['basico', 'bronze', 'prata', 'ouro']

    function conector(tool, args) {
      const res = $connectors.executeAsOwner(tool, args || {})
      if (res && res.successful && res.data) return res.data
      const detalhe = res && res.error ? res.error : JSON.stringify(res)
      throw new Error('Stripe (' + tool + '): ' + detalhe)
    }

    // Envelope de lista do Stripe: { object: 'list', data: [...] }
    function itens(res) {
      if (!res) return []
      if (Array.isArray(res)) return res
      if (res.data && Array.isArray(res.data)) return res.data
      return []
    }

    function ativarAssinatura(userId, dados) {
      const rec = $app.findRecordById('users', userId)
      rec.set('stripe_customer_id', dados.customerId || rec.getString('stripe_customer_id') || '')
      rec.set('stripe_subscription_id', dados.subscriptionId || '')
      rec.set('stripe_status', dados.status || 'active')
      rec.set('stripe_plano', dados.plano)
      rec.set('stripe_periodo_fim', dados.periodoFim || null)
      rec.set('stripe_cancelar', false)
      rec.set('plan', dados.plano)
      if (dados.priceId) rec.set('stripe_ultimo_price', dados.priceId)
      // Primeira ativação: início da assinatura (prazo de 7 dias do CDC) e
      // início do ciclo de proration. Mudança de plano NÃO reseta stripe_inicio.
      if (!rec.getString('stripe_inicio')) {
        rec.set('stripe_inicio', dados.inicio || new Date().toISOString())
      }
      // Ativação de um DOWNGRADE agendado: a assinatura anterior (superior) era
      // válida até o fim do período pago — nesse intervalo o cliente não perde
      // o que pagou, então o "plano anterior" p/ o arrependimento da troca é o
      // plano que acabou de terminar, e a data da mudança é agora.
      if (dados.mudancaDe) {
        rec.set('stripe_plano_anterior', dados.mudancaDe)
        rec.set('stripe_mudanca_em', new Date().toISOString())
      } else if (ORDEM.indexOf(rec.getString('stripe_plano')) >= 0) {
        rec.set('stripe_plano_anterior', '')
      }
      $app.save(rec)
      console.log(
        '[assinaturas] plano ' +
          dados.plano +
          ' ativado para usuário ' +
          userId +
          ' (assinatura ' +
          (dados.subscriptionId || '?') +
          ')',
      )
    }

    const auth = typeof c.auth === 'function' ? c.auth() : c.auth
    if (!auth || !auth.id) return c.json(401, { error: 'Não autenticado' })
    const info = c.requestInfo()
    const sessionId = (info.query && info.query.session_id) || ''
    if (!sessionId) return c.json(400, { error: 'session_id ausente' })

    const sessao = conector('STRIPE_RETRIEVE_CHECKOUT_SESSION', {
      session: sessionId,
      expand: ['subscription'],
    })
    const pago = sessao && (sessao.payment_status === 'paid' || sessao.status === 'complete')
    if (!pago) {
      return c.json(402, {
        error: 'Pagamento não concluído',
        status: sessao && sessao.status,
      })
    }

    // plano contratado: line item → produto → metadata.plano
    const listaItens = itens(
      conector('STRIPE_GET_CHECKOUT_SESSIONS_SESSION_LINE_ITEMS', {
        session: sessao.id,
        limit: 10,
      }),
    )
    // plano contratado: 1) metadata da própria sessão (gravado no checkout —
    // caminho primário, sem chamadas extras); 2) fallback: line item → produto
    // → metadata.plano (STRIPE_GET_PRODUCTS_ID, slug real do catálogo)
    const primeiro = listaItens[0]
    let plano = null
    const metaSessao = sessao.metadata || {}
    if (metaSessao.user_id === auth.id && ORDEM.indexOf(metaSessao.plano) > 0) {
      plano = metaSessao.plano
    }
    if (!plano && primeiro && primeiro.price && primeiro.price.product) {
      const produtoId =
        typeof primeiro.price.product === 'object'
          ? primeiro.price.product.id
          : primeiro.price.product
      const produto = conector('STRIPE_GET_PRODUCTS_ID', { id: produtoId })
      const meta = produto && produto.metadata && produto.metadata.plano
      if (ORDEM.indexOf(meta) > 0) plano = meta
    }
    if (!plano) {
      return c.json(422, { error: 'Não foi possível identificar o plano da sessão' })
    }

    const sub = typeof sessao.subscription === 'object' ? sessao.subscription : null
    const periodoFim =
      sub && sub.current_period_end ? new Date(sub.current_period_end * 1000).toISOString() : null
    // price da sessão: reconhece o item da assinatura no próximo upgrade
    const priceId = primeiro && primeiro.price && primeiro.price.id ? String(primeiro.price.id) : ''

    const trocarDe =
      metaSessao.trocar_de && ORDEM.indexOf(metaSessao.trocar_de) > 0 ? metaSessao.trocar_de : null

    ativarAssinatura(auth.id, {
      customerId: typeof sessao.customer === 'object' ? sessao.customer.id : sessao.customer,
      subscriptionId:
        typeof sessao.subscription === 'object' ? sessao.subscription.id : sessao.subscription,
      status: 'active',
      plano: plano,
      periodoFim: periodoFim,
      priceId: priceId,
      // downgrade agendado no checkout: a troca vira "mudança" só quando o
      // novo plano entra em vigor (fim do período pago do anterior)
      mudancaDe: trocarDe,
      // data da sessão paga = início da assinatura (prazo de 7 dias,
      // CDC art. 49) — só grava na primeira ativação (ver ativarAssinatura)
      inicio:
        sessao.created && Number.isFinite(Number(sessao.created))
          ? new Date(Number(sessao.created) * 1000).toISOString()
          : null,
    })
    return c.json(200, { ativado: true, plano: plano })
  } catch (err) {
    console.error(
      '[assinaturas] erro no retorno:',
      (err && err.message) || err,
      (err && err.stack) || '',
    )
    return c.json(502, { error: (err && err.message) || 'Falha ao ativar assinatura' })
  }
})

console.log('[assinaturas] hook carregado — checkout/cancelamento via conector Stripe owner')
