/**
 * Cancelamento de assinatura Quitafy — direito de arrependimento (CDC art. 49).
 *
 *   UPGRADE PENDENTE (7 dias da MUDANÇA de plano): arrependimento da TROCA —
 *   estorna a DIFERENÇA cobrada no upgrade (reembolso da linha de proration da
 *   fatura mais recente) e o plano VOLTA AO ANTERIOR (a assinatura original
 *   continua válida — NÃO cai para "basico").
 *   DENTRO de 7 dias da contratação: cancela a assinatura na Stripe
 *   IMEDIATAMENTE (STRIPE_CANCEL_SUBSCRIPTION) + reembolso INTEGRAL do
 *   pagamento inicial (STRIPE_CREATE_REFUND) + plano volta a "basico" na hora.
 *   APÓS 7 dias: só não renova (STRIPE_UPDATE_SUBSCRIPTION cancel_at_period_end)
 *   — benefícios mantidos até o fim do período pago, sem reembolso.
 *
 *   POST /backend/v1/assinatura/cancelar
 *
 * O prazo começa na data de início da assinatura (stripe_inicio; fallback
 * created do cadastro), gravada na ativação em assinaturas.pb.js.
 *
 * Notas JSVM PocketBase (obrigatórias):
 *   - callbacks routerAdd NÃO enxergam declarações de topo: todo helper e toda
 *     constante vivem INLINE dentro do próprio callback;
 *   - `auth` é propriedade (ou método) do evento — forma defensiva nos dois
 *     bindings;
 *   - $http/$app e demais globais são os do JSVM; conector owner via
 *     $connectors.executeAsOwner(tool, args) com 2 argumentos.
 */

routerAdd('POST', '/backend/v1/assinatura/cancelar', (c) => {
  try {
    const auth = typeof c.auth === 'function' ? c.auth() : c.auth
    if (!auth || !auth.id) return c.json(401, { error: 'Não autenticado' })
    const rec = $app.findRecordById('users', auth.id)
    const status = rec.getString('stripe_status') || ''
    const sub = rec.getString('stripe_subscription_id') || ''
    if (!((status === 'active' || status === 'canceling') && sub)) {
      return c.json(400, { error: 'Sem assinatura ativa' })
    }

    function conector(tool, args) {
      const res = $connectors.executeAsOwner(tool, args || {})
      if (res && res.successful && res.data) return res.data
      const detalhe = res && res.error ? res.error : JSON.stringify(res)
      throw new Error('Stripe (' + tool + '): ' + detalhe)
    }

    // Data de início da assinatura → prazo de 7 dias do arrependimento.
    function dataIso(dt) {
      if (!dt || typeof dt.string !== 'function') return ''
      if (typeof dt.isZero === 'function' && dt.isZero()) return ''
      return dt.string()
    }
    const inicioIso =
      dataIso(rec.getDateTime('stripe_inicio')) || dataIso(rec.getDateTime('created'))
    const tInicio = inicioIso ? new Date(inicioIso).getTime() : NaN
    const dentroPrazo = Number.isNaN(tInicio)
      ? false // sem data confiável: comportamento conservador (sem reembolso)
      : Date.now() < tInicio + 7 * 24 * 60 * 60 * 1000

    const resposta = function (corpo) {
      return c.json(200, corpo)
    }

    // ---- ARREPENDIMENTO DA MUDANÇA DE PLANO (upgrade, CDC art. 49) ----
    // Dentro de 7 dias de um upgrade, o cliente pode se arrepender DA TROCA:
    // estorna a diferença cobrada (proration) e volta ao plano anterior — a
    // assinatura original continua válida, portanto NÃO cai para básico.
    const planoAnterior = rec.getString('stripe_plano_anterior') || ''
    const mudancaEmIso = dataIso(rec.getDateTime('stripe_mudanca_em'))
    const tMudanca = mudancaEmIso ? new Date(mudancaEmIso).getTime() : NaN
    const dentroPrazoMudanca = Number.isNaN(tMudanca)
      ? false
      : Date.now() < tMudanca + 7 * 24 * 60 * 60 * 1000
    if (planoAnterior && dentroPrazoMudanca) {
      // 1) reembolso da DIFERENÇA: proration da fatura mais recente da
      //    assinatura — a linha do price NOVO (stripe_ultimo_price, gravado no
      //    upgrade). Sem amount específico, o Stripe estornaria a fatura INTEIRA.
      const priceNovo = rec.getString('stripe_ultimo_price') || ''
      let reembolso = 'nao_solicitado'
      let detalheReembolso = ''
      try {
        // catálogo do conector não tem "get subscription" por id solto: a
        // busca é customer + subscription_exposed_id
        const st = conector('STRIPE_GET_CUSTOMERS_CUSTOMER_SUBS_SUB_EXPOSED_ID', {
          customer: rec.getString('stripe_customer_id'),
          subscription_exposed_id: sub,
        })
        const latest = st && st.latest_invoice
        const invoiceId = latest ? (typeof latest === 'object' ? latest.id : latest) : ''
        if (!invoiceId) throw new Error('Fatura do upgrade não localizada')
        const fatura = conector('STRIPE_GET_INVOICES_INVOICE', {
          invoice: invoiceId,
          expand: ['payment_intent'],
        })
        const linhas = fatura && fatura.lines && fatura.lines.data ? fatura.lines.data : []
        function priceDaLinha(l) {
          if (!l) return ''
          if (l.pricing && l.pricing.price) return l.pricing.price
          if (l.price) return typeof l.price === 'object' ? l.price.id : l.price
          return ''
        }
        let linha = priceNovo
          ? linhas.find(function (l) {
              return priceDaLinha(l) === priceNovo && l.amount > 0
            })
          : null
        if (!linha) {
          // fallback: primeira linha de proration POSITIVA (o crédito do plano
          // antigo é negativo — não pode ser estornado como "diferença")
          linha = linhas.find(function (l) {
            return l.proration && l.amount > 0
          })
        }
        if (!linha) throw new Error('Linha da cobrança proporcional não encontrada na fatura')
        // payment intent da linha (API nova: payment.payment_intent) ou da
        // fatura (API antiga, via expand)
        let paymentIntent = ''
        if (linha.payment && typeof linha.payment === 'object') {
          paymentIntent = linha.payment.payment_intent || ''
          if (paymentIntent && typeof paymentIntent === 'object') paymentIntent = paymentIntent.id
        }
        if (!paymentIntent && fatura.payment_intent) {
          paymentIntent =
            typeof fatura.payment_intent === 'object'
              ? fatura.payment_intent.id
              : fatura.payment_intent
        }
        if (!paymentIntent) {
          throw new Error(
            'Pagamento da fatura de upgrade não localizado — estornar a diferença manualmente no painel do Stripe.',
          )
        }
        const reemb = conector('STRIPE_CREATE_REFUND', {
          payment_intent: paymentIntent,
          amount: linha.amount,
          reason: 'requested_by_customer',
          metadata: { app: 'quitafy', tipo: 'arrependimento_upgrade', user_id: auth.id },
        })
        reembolso = reemb && reemb.status ? reemb.status : 'solicitado'
      } catch (eReemb) {
        reembolso = 'pendente'
        detalheReembolso = (eReemb && eReemb.message) || String(eReemb)
        console.error(
          '[assinaturas] ARREPENDIMENTO DE UPGRADE: reembolso NÃO concluído p/ usuário ' +
            auth.id +
            ' — estornar a diferença manualmente no painel do Stripe. Erro: ' +
            detalheReembolso,
        )
      }

      // 2) o price do item volta ao do plano ANTERIOR na Stripe (sem proration:
      //    o usuário pagou o antigo — a próxima renovação precisa cobrar o
      //    antigo, senão seguiria sendo cobrado pelo plano novo)
      let erroPrice = ''
      try {
        const ORDEM = ['basico', 'bronze', 'prata', 'ouro']
        const PRECOS_CENTAVOS = { bronze: 999, prata: 1499, ouro: 1999 }
        const NOMES = { bronze: 'Quitafy Bronze', prata: 'Quitafy Prata', ouro: 'Quitafy Ouro' }
        // helper INLINE (callbacks routerAdd não enxergam declarações de topo):
        // normaliza a resposta do conector numa lista de registros
        function itens(r) {
          if (Array.isArray(r)) return r
          if (r && Array.isArray(r.data)) return r.data
          if (r && Array.isArray(r.items)) return r.items
          return []
        }
        if (ORDEM.indexOf(planoAnterior) > 0) {
          const lista = conector('STRIPE_LIST_PRODUCTS', { limit: 100 })
          const produto = itens(lista).find(function (p) {
            return p.metadata && p.metadata.plano === planoAnterior && p.metadata.app === 'quitafy'
          })
          if (!produto) throw new Error('Produto ' + planoAnterior + ' não encontrado na Stripe')
          const precos = itens(
            conector('STRIPE_LIST_PRICES', { product: produto.id, active: true, limit: 100 }),
          )
          const preco = precos.find(function (pr) {
            return (
              pr.active &&
              pr.currency === 'brl' &&
              pr.unit_amount === PRECOS_CENTAVOS[planoAnterior] &&
              pr.recurring &&
              pr.recurring.interval === 'month'
            )
          })
          if (!preco) throw new Error('Price de ' + NOMES[planoAnterior] + ' não encontrado')
          const subItens = itens(
            conector('STRIPE_LIST_SUBSCRIPTION_ITEMS', { subscription: sub, limit: 100 }),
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
          if (!item) throw new Error('Item da assinatura não identificado na Stripe')
          conector('STRIPE_POST_CUSTOMERS_CUSTOMER_SUBS_SUB_EXPOSED_ID', {
            customer: rec.getString('stripe_customer_id'),
            subscription_exposed_id: sub,
            items: [{ id: item.id, price: preco.id }],
            proration_behavior: 'none',
          })
          rec.set('stripe_ultimo_price', preco.id)
        }
      } catch (ePrice) {
        erroPrice = (ePrice && ePrice.message) || String(ePrice)
        console.error(
          '[assinaturas] ARREPENDIMENTO DE UPGRADE: price NÃO revertido p/ usuário ' +
            auth.id +
            ' — ajustar manualmente no painel do Stripe. Erro: ' +
            erroPrice,
        )
      }

      // 3) plano volta ao ANTERIOR na hora (a assinatura Stripe segue ativa —
      //    a troca foi só de price, o ciclo/cobrança já era o mesmo)
      const fimRec = rec.getDateTime('stripe_periodo_fim')
      rec.set('stripe_plano', planoAnterior)
      rec.set('plan', planoAnterior)
      rec.set('stripe_plano_anterior', '')
      rec.set('stripe_mudanca_em', null)
      rec.set('stripe_cancelar', false)
      $app.save(rec)
      console.log(
        '[assinaturas] arrependimento de UPGRADE: usuário ' +
          auth.id +
          ' voltou para ' +
          planoAnterior +
          ' reembolso=' +
          reembolso +
          (detalheReembolso ? ' (' + detalheReembolso + ')' : ''),
      )

      return resposta({
        ativa: true,
        cancelando: false,
        cancelada: false,
        arrependimento: true,
        upgradeRevertido: true,
        reembolso: reembolso,
        reembolsoPendente: reembolso === 'pendente',
        plano: planoAnterior,
        status: 'active',
        periodoFim:
          fimRec && typeof fimRec.string === 'function'
            ? fimRec.isZero && typeof fimRec.isZero === 'function' && fimRec.isZero()
              ? null
              : fimRec.string()
            : null,
        subscriptionId: sub,
        aviso: detalheReembolso,
      })
    }

    if (dentroPrazo) {
      // ---- DIREITO DE ARREPENDIMENTO (até 7 dias) ----
      // 1) cancela a assinatura na Stripe IMEDIATAMENTE (não só a renovação)
      let cancelada = true
      let erroCancel = ''
      try {
        conector('STRIPE_CANCEL_SUBSCRIPTION', { subscription_id: sub })
      } catch (eCancel) {
        // segue: o reembolso é o direito do usuário — o cancelamento falho
        // fica registrado para conciliação manual no painel
        cancelada = false
        erroCancel = (eCancel && eCancel.message) || String(eCancel)
        console.error(
          '[assinaturas] arrependimento: falha ao cancelar sub ' + sub + ':',
          erroCancel,
        )
      }

      // 2) reembolso integral do pagamento inicial: fatura da assinatura →
      //    payment_intent → STRIPE_CREATE_REFUND sem amount (estorna tudo)
      let reembolso = 'nao_solicitado'
      let detalheReembolso = ''
      let paymentIntent = ''
      try {
        // catálogo do conector não tem "get subscription" por id solto: a
        // busca é customer + subscription_exposed_id
        const st = conector('STRIPE_GET_CUSTOMERS_CUSTOMER_SUBS_SUB_EXPOSED_ID', {
          customer: rec.getString('stripe_customer_id'),
          subscription_exposed_id: sub,
        })
        const latest = st && st.latest_invoice
        const invoiceId = latest ? (typeof latest === 'object' ? latest.id : latest) : ''
        if (invoiceId) {
          const fatura = conector('STRIPE_GET_INVOICES_INVOICE', {
            invoice: invoiceId,
            expand: ['payment_intent'],
          })
          paymentIntent =
            fatura && fatura.payment_intent
              ? typeof fatura.payment_intent === 'object'
                ? fatura.payment_intent.id
                : fatura.payment_intent
              : ''
        }
        if (paymentIntent) {
          const reemb = conector('STRIPE_CREATE_REFUND', {
            payment_intent: paymentIntent,
            reason: 'requested_by_customer',
            metadata: { app: 'quitafy', tipo: 'arrependimento_cdc', user_id: auth.id },
          })
          reembolso = reemb && reemb.status ? reemb.status : 'solicitado'
        } else {
          reembolso = 'pendente'
          detalheReembolso =
            'Pagamento inicial não localizado (fatura/PI) — estornar manualmente no painel do Stripe (Pagamentos → pagamento → Estornar).'
          console.error(
            '[assinaturas] ARREPENDIMENTO CDC: ' + detalheReembolso + ' usuário ' + auth.id,
          )
        }
      } catch (eReemb) {
        reembolso = 'pendente'
        detalheReembolso = (eReemb && eReemb.message) || String(eReemb)
        console.error(
          '[assinaturas] ARREPENDIMENTO CDC: reembolso NÃO concluído p/ usuário ' +
            auth.id +
            ' — estornar manualmente no painel do Stripe (Pagamentos → pagamento → Estornar). Erro: ' +
            detalheReembolso,
        )
      }

      // 3) plano volta a basico NA HORA (registro local), com o rastro
      const fim = rec.getDateTime('stripe_periodo_fim')
      rec.set('plan', 'basico')
      rec.set('stripe_plano', 'basico')
      rec.set('stripe_plano_anterior', '')
      rec.set('stripe_mudanca_em', null)
      rec.set('stripe_status', cancelada ? 'canceled' : 'canceling')
      rec.set('stripe_cancelar', false)
      $app.save(rec)
      console.log(
        '[assinaturas] arrependimento CDC: usuário ' +
          auth.id +
          ' cancelado=' +
          cancelada +
          ' reembolso=' +
          reembolso +
          (detalheReembolso ? ' (' + detalheReembolso + ')' : ''),
      )

      return resposta({
        ativa: false,
        cancelando: !cancelada,
        cancelada: cancelada,
        reembolso: reembolso,
        reembolsoPendente: reembolso === 'pendente',
        arrependimento: true,
        plano: 'basico',
        status: cancelada ? 'canceled' : 'canceling',
        periodoFim:
          fim && typeof fim.string === 'function'
            ? fim.isZero && typeof fim.isZero === 'function' && fim.isZero()
              ? null
              : fim.string()
            : null,
        subscriptionId: sub,
        aviso:
          detalheReembolso || (erroCancel ? 'Cancelamento na Stripe falhou: ' + erroCancel : ''),
      })
    }

    // ---- APÓS 7 DIAS: cancelamento da renovação (comportamento atual) ----
    // cancel_at_period_end: vale até o fim do período já pago e depois cai
    // para basico — tanto no Stripe quanto no registro local
    conector('STRIPE_UPDATE_SUBSCRIPTION', {
      subscription_id: sub,
      cancel_at_period_end: true,
    })
    rec.set('stripe_status', 'canceling')
    rec.set('stripe_cancelar', true)
    // a troca pendente (plano anterior gravado) não sobrevive ao cancelamento
    // da renovação: após o fim do período o usuário cai para básico de qualquer
    // forma — limpa o rastro da mudança
    rec.set('stripe_plano_anterior', '')
    rec.set('stripe_mudanca_em', null)
    $app.save(rec)
    console.log('[assinaturas] cancelamento pedido: usuário ' + auth.id)

    const fim = rec.getDateTime('stripe_periodo_fim')
    return resposta({
      ativa: true,
      cancelando: true,
      arrependimento: false,
      plano: rec.getString('stripe_plano') || '',
      status: 'canceling',
      periodoFim:
        fim && typeof fim.string === 'function'
          ? fim.isZero && typeof fim.isZero === 'function' && fim.isZero()
            ? null
            : fim.string()
          : null,
      subscriptionId: sub,
    })
  } catch (err) {
    console.error(
      '[assinaturas] erro ao cancelar:',
      (err && err.message) || err,
      (err && err.stack) || '',
    )
    return c.json(502, { error: (err && err.message) || 'Falha ao cancelar assinatura' })
  }
})

console.log('[assinaturas] cancelamento CDC carregado — arrependimento 7 dias (art. 49)')
