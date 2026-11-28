/**
 * Webhook do WhatsApp Business (Meta Cloud API) — fluxo conversacional.
 *
 * Rotas:
 *   GET /backend/v1/whatsapp/webhook
 *     Handshake de verificação da Meta: valida hub.verify_token contra o
 *     secret WHATSAPP_VERIFY_TOKEN e devolve hub.challenge em texto puro.
 *   POST /backend/v1/whatsapp/webhook
 *     Recebe notificações de mensagens da Meta, resolve o usuário pelo número
 *     (coleção whatsapp_contas) e grava o movimento em transacoes.
 *     Interpretação em DUAS camadas:
 *       1) REGEX (rápida, barata): formatos óbvios ("gastei 50 no uber",
 *          "recebi 1000 de salário", "em 10x", "todo mês");
 *       2) AGENTE DE IA (nativo Skip Cloud, slug 'whatsapp-lancamentos'):
 *          acionado quando o regex falha OU quando há menção a cartão que o
 *          regex não reconheceu — devolve JSON {valor, tipo,
 *          descricao_essencial, cartao_nome, parcelas, recorrente}.
 *     O hook valida TUDO antes de gravar: plano (Prata/Ouro), valor, tipo e
 *     cartão existente entre as contas do usuário. Cartão citado que não
 *     bate com nenhum cadastro → PERGUNTA "Em qual cartão?" (intenção fica
 *     em whatsapp_pendencias, expira em 1h, "cancelar" descarta).
 *     Falha na chamada do agente (timeout/erro) → fallback total para o
 *     comportamento antigo por regex, com o erro logado.
 *     RESTRIÇÃO DE PLANO: a interação pelo WhatsApp exige o plano Prata ou
 *     Ouro — nos demais (Básico/Bronze) a mensagem é LOGADA (nada é gravado em
 *     transacoes) e o bot responde explicando como ativar o Prata.
 *
 * A Meta exige resposta em menos de 20s: nada aqui bloqueia além do necessário
 * e qualquer falha é capturada para não derrubar a rota em 500. A transação é
 * gravada ANTES da tentativa de resposta; a resposta via Graph API é
 * best-effort (sem WHATSAPP_TOKEN/WHATSAPP_PHONE_NUMBER_ID apenas registra).
 * Formato do retorno de $http.send (JSVM): { statusCode, headers, body (array
 * de bytes), json, raw } — o log de falha imprime statusCode + corpo completo.
 * Nota da JSVM do PocketBase: callbacks rodam em pool separado — toda a lógica
 * fica inline dentro de cada callback, sem depender de declarações de topo.
 * Nota Skip Cloud: secrets ficam no store do PocketBase — leia com $secrets.get;
 * $os.getenv serve para envs de instância (PB_INSTANCE_URL etc.). O leitor de
 * secrets aparece duplicado (IIFE) dentro de cada callback pelo mesmo motivo.
 */

console.log(
  '[whatsapp_webhook] arquivo carregado — build v8 (escalar/escalonar/escalate, dúvida roteada ao suporte, WhatsApp do dono com sucesso/falha real)',
)

routerAdd('GET', '/backend/v1/whatsapp/webhook', (c) => {
  console.log('[whatsapp_webhook] GET handler v4 em execução')
  try {
    const info = c.requestInfo()
    const mode = (info.query && info.query['hub.mode']) || ''
    const token = (info.query && info.query['hub.verify_token']) || ''
    const challenge = (info.query && info.query['hub.challenge']) || ''

    console.log('[whatsapp_webhook] GET verificação da Meta:', {
      mode: mode,
      token: token ? '***' : '(vazio)',
    })

    const esperado = (function lerSecret(nome) {
      try {
        if ($secrets.has(nome)) return $secrets.get(nome)
      } catch (_) {}
      try {
        return $os.getenv(nome) || ''
      } catch (_) {
        return ''
      }
    })('WHATSAPP_VERIFY_TOKEN')
    if (!esperado) {
      console.error(
        '[whatsapp_webhook] WHATSAPP_VERIFY_TOKEN não configurado — verificação vai falhar',
      )
      return c.json(403, { error: 'Webhook não configurado' })
    }
    if (mode === 'subscribe' && token === esperado && challenge) {
      // A Meta exige o challenge cru, em texto puro.
      return c.string(200, challenge)
    }
    console.error('[whatsapp_webhook] verificação recusada (mode/token/challenge inválidos)')
    return c.json(403, { error: 'Verificação falhou' })
  } catch (err) {
    console.error('[whatsapp_webhook] erro no GET do webhook:', (err && err.message) || err)
    return c.json(403, { error: 'Verificação falhou' })
  }
})

routerAdd('POST', '/backend/v1/whatsapp/webhook', (c) => {
  // ---- helpers (inline: a JSVM não compartilha topo com callbacks) ----

  const PENDENCIA_TTL_HORAS = 1
  const MAX_PARCELAS = 24

  /** Registra a mensagem recebida (log + deduplicação pelo msg_id). */
  function registrarMensagem(msg, userId, status, transacaoId) {
    try {
      const rec = new Record($app.findCollectionByNameOrId('whatsapp_mensagens'))
      rec.set('msg_id', msg.id || 'sem_id_' + $security.randomString(12))
      rec.set('numero', msg.from)
      rec.set('user_id', userId)
      rec.set('texto', msg.texto)
      rec.set('status', status)
      if (transacaoId) rec.set('transacao_id', transacaoId)
      $app.save(rec)
    } catch (err) {
      console.error('[whatsapp_webhook] falha ao registrar mensagem:', (err && err.message) || err)
    }
  }

  /** Apaga a pendência aberta do número, se houver (idempotente). */
  function limparPendencia(numero) {
    try {
      const p = $app.findFirstRecordByFilter('whatsapp_pendencias', `numero = '${numero}'`)
      $app.delete(p)
    } catch (_) {
      /* não havia pendência */
    }
  }

  /**
   * Pendência ainda válida do número (expira em PENDENCIA_TTL_HORAS). Expirada
   * é apagada e tratada como inexistente.
   */
  function pendenciaAtiva(numero) {
    try {
      const p = $app.findFirstRecordByFilter('whatsapp_pendencias', `numero = '${numero}'`)
      const criada = String(p.getString('created') || '')
      const limite = new Date(Date.now() - PENDENCIA_TTL_HORAS * 3600 * 1000)
        .toISOString()
        .replace('T', ' ')
        .substring(0, 19)
      if (criada && criada < limite) {
        try {
          $app.delete(p)
        } catch (_) {}
        return null
      }
      return p
    } catch (_) {
      return null
    }
  }

  /** Grava (ou substitui) a pendência do número com a intenção em aberto. */
  function salvarPendencia(numero, userId, aguardando, dados) {
    limparPendencia(numero)
    try {
      const rec = new Record($app.findCollectionByNameOrId('whatsapp_pendencias'))
      rec.set('numero', numero)
      rec.set('user_id', userId)
      rec.set('aguardando', aguardando)
      rec.set('dados', JSON.stringify(dados || {}))
      $app.save(rec)
    } catch (err) {
      console.error('[whatsapp_webhook] falha ao salvar pendência:', (err && err.message) || err)
    }
  }

  /** Lê o JSON `dados` da pendência com fallback seguro. */
  function dadosDaPendencia(p) {
    let bruto = ''
    try {
      bruto = p.getString('dados') || ''
    } catch (_) {}
    try {
      const obj = JSON.parse(bruto)
      if (obj && typeof obj === 'object') return obj
    } catch (_) {}
    return {}
  }

  /** Categoria "Outros" (ou a primeira do tipo) do usuário — fallback sem match. */
  function categoriaFallback(userId, tipo) {
    try {
      const lista = $app.findRecordsByFilter(
        'categorias',
        `user_id = '${userId}' && (tipo = '${tipo}' || tipo = 'ambos')`,
        'created',
        1,
        0,
      )
      if (lista.length > 0) return lista[0]
    } catch (_) {}
    try {
      return $app.findFirstRecordByFilter('categorias', `user_id = '${userId}' && tipo = '${tipo}'`)
    } catch (_) {}
    try {
      return $app.findFirstRecordByFilter('categorias', `user_id = '${userId}' && tipo = 'ambos'`)
    } catch (_) {}
    return null
  }

  /**
   * Categorias do usuário (próprias + padrões de user_id vazio) do tipo dado.
   * Igual à regra da coleção (0020): "user_id = '' || user_id = userId".
   */
  function listarCategorias(userId, tipo) {
    try {
      return $app.findRecordsByFilter(
        'categorias',
        `(user_id = '${userId}' || user_id = '') && (tipo = '${tipo}' || tipo = 'ambos')`,
        'created',
        100,
        0,
      )
    } catch (_) {
      return []
    }
  }

  /** Categoria do usuário pelo NOME exato (sem acento/caixa) na lista carregada. */
  function categoriaPorNome(catRecords, nomeAlvo) {
    const alvo = semAcento(
      String(nomeAlvo || '')
        .toLowerCase()
        .trim(),
    )
    if (!alvo) return null
    for (const cat of catRecords) {
      const nome = semAcento(
        String(cat.getString('nome') || '')
          .toLowerCase()
          .trim(),
      )
      if (nome === alvo) return cat
    }
    return null
  }

  /** Remove acentos (para casar cartão/categoria tolerante a acento/caixa). */
  function semAcento(s) {
    return String(s || '')
      .replace(/[\u00c0-\u00c6\u00e0-\u00e6]/g, 'a')
      .replace(/[\u00c8-\u00cb\u00e8-\u00eb]/g, 'e')
      .replace(/[\u00cc-\u00cf\u00ec-\u00ef]/g, 'i')
      .replace(/[\u00d2-\u00d6\u00f2-\u00f6]/g, 'o')
      .replace(/[\u00d9-\u00dc\u00f9-\u00fc]/g, 'u')
      .replace(/[\u00d1\u00f1]/g, 'n')
      .replace(/[\u00c7\u00e7]/g, 'c')
  }

  /** Normaliza o nome informado no chat para casar com o cadastro do cartão. */
  function nomeCartaoNormalizado(nome) {
    const t = semAcento(String(nome || '').toLowerCase())
    return t
      .replace(/cart[ãa]o?|cartao|\bdo\b|\bda\b|\bde\b|\bd[oas]?\b/g, ' ')
      .replace(/\bcredit|\bdebit|\bcr[eé]dito|\bd[eé]bito/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
  }

  /**
   * Cartão do usuário cujo nome casa com o texto (ou com o trecho citado).
   * Cada palavra do nome do cartão precisa aparecer no termo — "cartão nu"
   * acha "Nubank" sem dar falso positivo em "Inter".
   */
  function cartaoPorTexto(userId, termo) {
    const t = semAcento(String(termo || '').toLowerCase())
    if (!t) return null
    let cartoes = []
    try {
      cartoes = $app.findRecordsByFilter('cartoes', `user_id = '${userId}'`, 'created', 50, 0)
    } catch (_) {
      return null
    }
    for (const cartao of cartoes) {
      const chave = nomeCartaoNormalizado(cartao.getString('nome'))
      if (!chave) continue
      const palavras = chave.split(' ').filter(function (p) {
        return p.length >= 3
      })
      if (palavras.length === 0) {
        if (t.indexOf(chave) !== -1) return cartao
        continue
      }
      const todos = palavras.every(function (p) {
        return t.indexOf(p) !== -1
      })
      if (todos) return cartao
    }
    return null
  }

  /**
   * Cartão pelo NOME citado (devolvido pelo agente ou digitado na resposta da
   * pendência): casamento bidirecional tolerante — "xp" acha "XP
   * Investimentos" e "XP Investimentos" acha "xp". Só usar com nomes/trechos
   * curtos, NUNCA com a mensagem inteira (casaria qualquer coisa).
   */
  function cartaoPorNome(userId, nome) {
    const t = semAcento(String(nome || '').toLowerCase())
      .replace(/[^a-z0-9 ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (!t) return null
    let cartoes = []
    try {
      cartoes = $app.findRecordsByFilter('cartoes', `user_id = '${userId}'`, 'created', 50, 0)
    } catch (_) {
      return null
    }
    for (const cartao of cartoes) {
      const chave = nomeCartaoNormalizado(cartao.getString('nome'))
      if (!chave) continue
      if (chave === t || chave.indexOf(t) !== -1 || t.indexOf(chave) !== -1) return cartao
    }
    return null
  }

  /**
   * PARECE DÚVIDA/PEDIDO? (não lançamento): pergunta sobre o app, saldos,
   * planos, pedido de atendente, resumo de gastos etc. "atendente|humano|
   * suporte" é sinal FORTE; os demais sinais só valem em mensagens SEM número
   * de valor (uma despesa nunca é "gastei 50 no uber" por causa da palavra
   * "quanto"). Rede de apoio: se escapar daqui, o agente de lançamentos diz
   * que não é lançamento e o hook ROTEIA a mensagem para o agente de suporte.
   */
  function pareceDuvida(texto) {
    const t = semAcento(String(texto || '').toLowerCase())
    if (!t) return false
    // Sinal forte, com ou sem valor na mensagem.
    if (
      /atendente|humano|pessoa real|falar com alguem|falar com atendente|suporte|cancelar (minha )?assinatura|cancelar (o )?plano/.test(
        t,
      )
    ) {
      return true
    }
    // Sem número = improvável ser lançamento; aí palavras de dúvida bastam.
    if (!/\d/.test(t)) {
      if (
        /\bduvidas?\b|\bdavid\b|consegue|conseguir|pode me (dizer|dar|falar|ajudar|explicar)|voce (pode|consegue|sabe)|poderia|resumo|resumir|como (funciona|faco|faco para|posso|adiciono|registro|cadastro|vejo)|onde (vejo|acho|esta|encontro)|o que e|o que faz|que e\b|quanto (gastei|passei|tenho|recebi)|meus gastos|minhas (despesas|receitas|entradas|saidas)|nao consigo|nao funciona|deu erro|deu ruim|erro|problema|bug|ajuda\b|explica(r)?\b|significa|para que serve|pra que serve|tem como|posso\b|planos?\b|preciso pagar|cobre|preco|valor do plano/.test(
          t,
        )
      ) {
        return true
      }
    }
    return false
  }

  /** Interpreta o texto: valor, tipo (despesa/receita/duvida), parcelas, recorrente. */
  function interpretarTexto(texto) {
    const t = semAcento(
      String(texto || '')
        .toLowerCase()
        .replace(/r\$/g, ' '),
    )

    const temGasto = /gast|paguei|pagamento|comprei|despesa|compra|assinatura|assinei|gasto/.test(t)
    const temReceita =
      /receb|recebi|entrada|entrei|sal[áa]rio|deposit|vendi|venda|ganhei|ganho|rendiment|provent|reembols/.test(
        t,
      )

    // Recorrente: "todo mês", "mensal", "fixo", "assinatura", "recorrente".
    const recorrente =
      /todo mes|todos os meses|mensal|mensalmente|recorrente|recorrencia|fixo|fixa|assinatura|assinou|por mes/.test(
        t,
      ) || temAssinatura(t)

    // Parcelas: "em 10x", "10x de 50", "em 12 vezes".
    let parcelas = 0
    const mParc =
      t.match(/(?:em\s*)?(\d{1,2})\s*x\b/) ||
      t.match(/(\d{1,2})\s*vezes/) ||
      t.match(/parcelad[oa]?\s+em\s+(\d{1,2})/) ||
      t.match(/em\s+(\d{1,2})\s*parcelas?/)
    if (mParc) {
      const n = parseInt(mParc[1], 10)
      if (isFinite(n) && n >= 1 && n <= MAX_PARCELAS) parcelas = n
      // "1x" não é parcelado — é à vista.
      if (parcelas === 1) parcelas = 0
    }

    // Números: aceita "1.234,56", "1234.56", "50" e "10x de 50".
    let m = null
    if (mParc && /(?:em\s*)?\d{1,2}\s*x\b/.test(t)) {
      // Formato "10x de 50": o valor é o que vem DEPOIS do "x".
      const depois = t.slice(mParc.index + mParc[0].length)
      m = depois.match(/(\d{1,3}(?:\.\d{3})+|\d+)(?:[.,](\d{1,2}))?/)
    }
    if (!m) {
      m = t.match(/(\d{1,3}(?:\.\d{3})+|\d+)(?:[.,](\d{1,2}))?/)
    }
    if (!m) return null

    const inteiro = m[1].replace(/\./g, '')
    const centavos = m[2] || '0'
    const valor = parseFloat(inteiro + '.' + centavos)
    if (!isFinite(valor) || valor <= 0) return null

    let tipo = 'despesa'
    if (temReceita && !temGasto) tipo = 'receita'
    else if (temReceita && temGasto) tipo = 'duvida'

    return {
      valor: valor,
      tipo: tipo,
      parcelas: parcelas,
      recorrente: recorrente,
      textoNormalizado: t,
    }
  }

  /** "assinatura"/"assinou" implica recorrente (o valor pode não vir com "todo mês"). */
  function temAssinatura(t) {
    return /assinatura|assinou|plano/.test(t)
  }

  /**
   * Capitaliza a descrição: primeira letra em maiúscula, resto INTACTO
   * ("camiseta da Hering" → "Camiseta da Hering"; "iFood" continua "iFood").
   */
  function capitalizar(s) {
    const d = String(s || '')
    if (!d) return d
    return d.charAt(0).toUpperCase() + d.slice(1)
  }

  /** Descrição = texto sem o valor, sem "R$", sem "em Nx" etc., enxugado. */
  function descrever(texto) {
    let d = String(texto || '').trim()
    d = d.replace(/r\$\s*/gi, '')
    d = d.replace(/\d{1,3}(?:\.\d{3})*(?:,\d{2})?|\d+(?:[.,]\d{1,2})?(?:\s*x)?/g, '')
    d = d.replace(/\b(em|de|no|na|pelo|pela|do|da|todo|toda|mes|m[eê]s|x|vezes|parcelas?)\b/gi, ' ')
    d = d.replace(/\s{2,}/g, ' ').trim()
    if (!d) d = 'Movimento via WhatsApp'
    return capitalizar(d.substring(0, 120))
  }

  /**
   * Chama o agente nativo Skip Cloud ('whatsapp-lancamentos') e devolve a
   * intenção normalizada {valor, tipo, descricao_limpa, categoria_nome,
   * cartao_nome, parcelas, recorrente} ou {erro} quando não é um lançamento
   * ('nao_lancamento'/'sem_valor' — o chamador ROTEIA a mensagem para o agente
   * de suporte, para o cliente nunca ler "não consegui identificar o valor").
   * As listas de cartões E de categorias vão no prompt ("cartoes_disponiveis" e
   * "categorias_disponiveis") — o agente escolhe entre nomes EXISTENTES, e o
   * hook revalida no banco antes de gravar. Erros de runtime/config são
   * LOGADOS e devolvidos como {erro:'falha_agente'}.
   */
  function interpretarComAgente(texto, nomesCartoes, nomesCategorias, userId) {
    const prompt =
      'Mensagem do usuário: ' +
      JSON.stringify(String(texto || '')) +
      '\n' +
      'cartoes_disponiveis: ' +
      JSON.stringify(nomesCartoes || []) +
      '\n' +
      'categorias_disponiveis: ' +
      JSON.stringify(nomesCategorias || [])
    let resposta = ''
    try {
      // O runtime do agente EXIGE user_id real (id de um registro de users) —
      // null falha com "user_id and message are required". Passo o próprio
      // usuário do WhatsApp e NÃO passo conversation_id: cada mensagem vira
      // uma conversa nova, ou seja, classificação sem histórico (stateless
      // na prática, sem custo de memória).
      const result = $ai.agent('whatsapp-lancamentos').chat({
        user_id: userId,
        message: prompt,
      })
      resposta = String((result && result.content) || '')
      if (!resposta) {
        let visto = ''
        try {
          visto = JSON.stringify(result)
        } catch (_) {
          visto = '(não serializável)'
        }
        console.error('[whatsapp_webhook] agente devolveu resultado sem content:', visto)
      }
    } catch (err) {
      console.error(
        '[whatsapp_webhook] chamada ao agente de IA falhou:',
        (err && err.message) || err,
      )
      return { erro: 'falha_agente' }
    }

    console.log('[whatsapp_webhook] resposta do agente:', resposta)

    let parsed = null
    try {
      parsed = JSON.parse(resposta)
    } catch (_) {
      // Modelo pode embrulhar o JSON em texto/markdown: extraio o primeiro {...}.
      const inicio = resposta.indexOf('{')
      const fim = resposta.lastIndexOf('}')
      if (inicio !== -1 && fim > inicio) {
        try {
          parsed = JSON.parse(resposta.substring(inicio, fim + 1))
        } catch (_) {}
      }
    }
    if (!parsed || typeof parsed !== 'object') {
      console.error('[whatsapp_webhook] agente não devolveu JSON válido:', resposta)
      return { erro: 'falha_agente' }
    }
    if (parsed.erro) {
      console.log('[whatsapp_webhook] agente indicou erro:', parsed.erro)
      return { erro: String(parsed.erro) }
    }

    const valor = Number(parsed.valor)
    const parcelasRaw = Number(parsed.parcelas)
    const intento = {
      valor: isFinite(valor) && valor > 0 ? valor : 0,
      tipo: parsed.tipo === 'entrada' ? 'receita' : parsed.tipo === 'saida' ? 'despesa' : '',
      descricao_essencial: String(parsed.descricao_limpa || parsed.descricao_essencial || '')
        .trim()
        .substring(0, 120),
      categoria_nome: String(parsed.categoria_nome || '').trim(),
      cartao_nome: parsed.cartao_nome ? String(parsed.cartao_nome).trim() : '',
      parcelas:
        isFinite(parcelasRaw) && parcelasRaw >= 2 && parcelasRaw <= MAX_PARCELAS ? parcelasRaw : 0,
      recorrente: parsed.recorrente === true,
    }
    if (!intento.valor || !intento.tipo) {
      console.error('[whatsapp_webhook] agente devolveu valor/tipo inválidos:', resposta)
      return { erro: 'resposta_invalida' }
    }
    return intento
  }

  /**
   * Interpretação completa: SEMPRE aciona o agente de IA (o regex só sobrevive
   * como fallback quando o agente falha). O agente devolve descrição limpa
   * (só o item, sem verbo/artigo) e a categoria mais adequada, escolhida
   * entre as categorias REAIS do usuário (próprias + padrões). Se o agente
   * cair, o caminho antigo por regex continua valendo (descrição enxugada e
   * categoria por match de texto → fallback).
   */
  function interpretarMensagem(usuario, msg) {
    const texto = String(msg.texto || '')
    const interpretado = interpretarTexto(texto)

    console.log('[whatsapp_webhook] aciono agente IA para:', texto)

    let nomes = []
    try {
      nomes = $app
        .findRecordsByFilter('cartoes', `user_id = '${usuario.id}'`, 'created', 50, 0)
        .map(function (r) {
          return r.getString('nome')
        })
    } catch (_) {
      nomes = []
    }
    // Tipo provisório (o regex sabe dizer entrada/saída; sem valor, assumo
    // despesa para montar a lista de categorias — validada de novo na gravação).
    const tipoProv = interpretado && interpretado.tipo === 'receita' ? 'receita' : 'despesa'
    const catRecords = listarCategorias(usuario.id, tipoProv)

    const intento = interpretarComAgente(
      texto,
      nomes,
      catRecords.map(function (r) {
        return r.getString('nome')
      }),
      usuario.id,
    )
    if (intento.erro) {
      if (intento.erro === 'sem_valor' || intento.erro === 'nao_lancamento') {
        console.log('[whatsapp_webhook] agente disse que não é lançamento:', intento.erro)
        return null
      }
      console.error('[whatsapp_webhook] fallback para regex puro (agente falhou):', intento.erro)
      return interpretado
    }

    // Sucesso: descrição LIMPA (só o item) e categoria escolhida pela IA,
    // revalidada contra o banco (nome exato da coleção categorias).
    msg.descricaoFinal = capitalizar(intento.descricao_essencial || descrever(texto))
    msg.categoriaId = intento.categoria_nome
      ? categoriaPorNome(catRecords, intento.categoria_nome)
      : null
    if (intento.categoria_nome && !msg.categoriaId) {
      console.log(
        '[whatsapp_webhook] categoria devolvida pela IA não casou com o cadastro:',
        intento.categoria_nome,
      )
    }
    let cartaoAgente = null
    if (intento.cartao_nome) {
      cartaoAgente =
        cartaoPorTexto(usuario.id, intento.cartao_nome) ||
        cartaoPorNome(usuario.id, intento.cartao_nome)
      if (!cartaoAgente) {
        // Cartão citado não existe no cadastro do usuário → pendência.
        console.log('[whatsapp_webhook] cartão do agente não bate:', intento.cartao_nome)
        msg.cartaoNaoEncontrado = intento.cartao_nome
      }
    }
    msg.cartaoDoAgente = cartaoAgente
    return {
      valor: intento.valor,
      tipo: intento.tipo,
      parcelas: intento.parcelas,
      recorrente: intento.recorrente,
      viaAgente: true,
    }
  }

  /** Extrai a primeira mensagem de texto do payload da Meta. */
  function extrairMensagem(payload) {
    try {
      const entries = payload && payload.entry
      if (!Array.isArray(entries)) return null
      for (const entry of entries) {
        const changes = entry && entry.changes
        if (!Array.isArray(changes)) continue
        for (const change of changes) {
          const value = change && change.value
          if (!value || !Array.isArray(value.messages)) continue
          for (const msg of value.messages) {
            if (!msg) continue
            const texto =
              (msg.text && msg.text.body) ||
              (msg.button && msg.button.text) ||
              (msg.interactive &&
                msg.interactive.button_reply &&
                msg.interactive.button_reply.title) ||
              ''
            const from = String(
              msg.from || (value.contacts && value.contacts[0] && value.contacts[0].wa_id) || '',
            )
            if (!from) continue
            return {
              id: String(msg.id || ''),
              from: from.replace(/\D/g, ''),
              texto: String(texto || '').trim(),
            }
          }
        }
      }
    } catch (err) {
      console.error(
        '[whatsapp_webhook] falha ao extrair mensagem do payload:',
        (err && err.message) || err,
      )
    }
    return null
  }

  /**
   * Grava a transação a partir da intenção interpretada. Parcelado cria a
   * série com a MESMA lógica do app (uma transação por mês, valor/N,
   * serie_id/parcela_numero/parcela_total); recorrente grava com
   * recorrente=true e recorrencia_periodo='mensal' (a réplica virtual dos
   * meses seguintes é feita na leitura pelo extrato). descricaoOverride é a
   * descrição LIMPA vinda do agente (só o item, ex. "calcinha") e
   * categoriaOverride a categoria escolhida pela IA e validada no banco
   * (quando nenhuma casou: match por texto no caminho antigo → fallback).
   */
  function gravarTransacao(usuario, texto, intento, cartao, descricaoOverride, categoriaOverride) {
    const hoje = new Date().toISOString().replace('T', ' ').substring(0, 19) + 'Z'
    const transacao = new Record($app.findCollectionByNameOrId('transacoes'))
    transacao.set('user_id', usuario.id)
    // Descrição sempre capitalizada (agente E fallback regex já chegam limpos,
    // mas reforço aqui para cobrir pendências gravadas antes do ajuste).
    transacao.set('descricao', capitalizar(descricaoOverride || descrever(texto)))
    transacao.set('valor', intento.parcelas > 1 ? intento.valor / intento.parcelas : intento.valor)
    transacao.set('tipo', intento.tipo)
    transacao.set('data', hoje)
    transacao.set('pago', true)

    if (cartao) transacao.set('cartao_id', cartao.id)

    if (intento.recorrente) {
      transacao.set('recorrente', true)
      transacao.set('recorrencia_periodo', 'mensal')
    }

    if (intento.parcelas > 1) {
      transacao.set('serie_id', 'serie:' + Date.now().toString(36) + $security.randomString(6))
      transacao.set('parcela_numero', 1)
      transacao.set('parcela_total', intento.parcelas)
    }

    const cat =
      categoriaOverride ||
      categoriaPorTexto(usuario.id, intento.tipo, texto) ||
      categoriaFallback(usuario.id, intento.tipo)
    if (cat) transacao.set('categoria_id', cat.id)

    $app.save(transacao)
    return transacao
  }

  /** Cria as parcelas 2..N da série (mesmo dia, mês seguinte a cada uma). */
  function criarParcelasSeguintes(usuario, texto, intento, cartao, primeira) {
    const serieId = primeira.getString('serie_id')
    const descBase = primeira.getString('descricao')
    const n = intento.parcelas
    const valorParcela = intento.valor / n
    const hoje = new Date()
    const cat = primeira.getString('categoria_id')

    for (let k = 2; k <= n; k++) {
      const d = new Date(hoje.getFullYear(), hoje.getMonth() + (k - 1), hoje.getDate())
      const dataParcela =
        d.getFullYear() +
        '-' +
        String(d.getMonth() + 1).padStart(2, '0') +
        '-' +
        String(d.getDate()).padStart(2, '0') +
        ' ' +
        String(hoje.getHours()).padStart(2, '0') +
        ':' +
        String(hoje.getMinutes()).padStart(2, '0') +
        ':' +
        String(hoje.getSeconds()).padStart(2, '0') +
        'Z'
      try {
        const rec = new Record($app.findCollectionByNameOrId('transacoes'))
        rec.set('user_id', usuario.id)
        rec.set('descricao', descBase + ' (' + k + '/' + n + ')')
        rec.set('valor', valorParcela)
        rec.set('tipo', intento.tipo)
        rec.set('data', dataParcela)
        rec.set('pago', true)
        if (cartao) rec.set('cartao_id', cartao.id)
        if (cat) rec.set('categoria_id', cat)
        if (serieId) rec.set('serie_id', serieId)
        rec.set('parcela_numero', k)
        rec.set('parcela_total', n)
        $app.save(rec)
      } catch (err) {
        console.error(
          '[whatsapp_webhook] falha ao criar parcela ' + k + '/' + n + ':',
          (err && err.message) || err,
        )
      }
    }
  }

  /**
   * Resposta no WhatsApp via Graph API. Devolve TRUE quando a Meta aceitou o
   * envio (HTTP 2xx) e FALSE em qualquer falha (sem config, erro de rede,
   * erro da Graph API) — o chamador usa isso para decidir a 2ª via (e-mail).
   * $http.send devolve { statusCode, headers, body (bytes), json, raw } —
   * não existe campo "status" genérico na JSVM do PocketBase.
   */
  function responderWhatsApp(numero, texto) {
    const token = (function lerSecret(nome) {
      try {
        if ($secrets.has(nome)) return $secrets.get(nome)
      } catch (_) {}
      try {
        return $os.getenv(nome) || ''
      } catch (_) {
        return ''
      }
    })('WHATSAPP_TOKEN')
    const phoneId = (function lerSecret(nome) {
      try {
        if ($secrets.has(nome)) return $secrets.get(nome)
      } catch (_) {}
      try {
        return $os.getenv(nome) || ''
      } catch (_) {
        return ''
      }
    })('WHATSAPP_PHONE_NUMBER_ID')
    if (!token || !phoneId) {
      console.log(
        '[whatsapp_webhook] WHATSAPP_TOKEN/WHATSAPP_PHONE_NUMBER_ID ausentes — pulo resposta',
      )
      return false
    }
    try {
      const resp = $http.send({
        url: 'https://graph.facebook.com/v21.0/' + phoneId + '/messages',
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: numero,
          type: 'text',
          text: { body: texto },
        }),
        timeout: 10,
      })
      // $http.send devolve { statusCode, headers, body (bytes), json, raw } —
      // não existe campo "status" genérico na JSVM do PocketBase.
      const statusCode = typeof resp.statusCode === 'number' ? resp.statusCode : 0
      if (statusCode >= 200 && statusCode < 300) {
        console.log('[whatsapp_webhook] resposta enviada para', numero)
        return true
      } else {
        // Corpo da Graph API contém o erro real da Meta: error.code, error.message,
        // error.error_data.details, error.subcode etc.
        let corpo = ''
        try {
          if (resp.json !== undefined && resp.json !== null) {
            corpo = JSON.stringify(resp.json)
          }
        } catch (_) {}
        if (!corpo && resp.raw) {
          try {
            corpo = String(resp.raw)
          } catch (_) {}
        }
        if (!corpo && resp.body && resp.body.length) {
          try {
            const pedacos = []
            for (let i = 0; i < resp.body.length; i += 4096) {
              pedacos.push(String.fromCharCode.apply(null, resp.body.slice(i, i + 4096)))
            }
            corpo = pedacos.join('')
          } catch (_) {}
        }
        if (!corpo) corpo = '(sem corpo na resposta)'
        console.error(
          '[whatsapp_webhook] resposta falhou, status_code',
          statusCode,
          '— corpo da Graph API:',
          corpo,
        )
        return false
      }
    } catch (err) {
      console.error(
        '[whatsapp_webhook] erro ao responder no WhatsApp:',
        (err && err.message) || err,
      )
      return false
    }
  }

  // ---- fluxo da rota ----

  try {
    const info = c.requestInfo()
    const payload = info.body || {}

    const msg = extrairMensagem(payload)
    if (!msg) {
      // Status/delivery updates e outros eventos vêm sem messages — ok, 200.
      console.log('[whatsapp_webhook] POST sem mensagem de texto (status/eco) — 200')
      return c.json(200, { received: true })
    }

    console.log('[whatsapp_webhook] mensagem recebida de', msg.from, ':', msg.texto)

    // Deduplicação: a Meta pode reenviar o mesmo wamid.
    if (msg.id) {
      try {
        $app.findFirstRecordByFilter('whatsapp_mensagens', `msg_id = '${msg.id}'`)
        console.log('[whatsapp_webhook] mensagem duplicada, ignoro:', msg.id)
        return c.json(200, { received: true, duplicada: true })
      } catch (_) {
        /* não existe ainda — sigo */
      }
    }

    // Número → usuário do app (coleção whatsapp_contas).
    let conta = null
    try {
      conta = $app.findFirstRecordByFilter('whatsapp_contas', `numero = '${msg.from}'`)
    } catch (_) {
      conta = null
    }
    if (!conta) {
      console.log('[whatsapp_webhook] número sem vínculo:', msg.from)
      registrarMensagem(msg, '', 'sem_vinculo', '')
      return c.json(200, { received: true, vinculado: false })
    }
    const usuario = $app.findRecordById('users', conta.getString('user_id'))

    // ---- trava de plano: interação pelo WhatsApp exige Prata ou Ouro ----
    // Básico e Bronze têm a mensagem registrada (com um status próprio, para o
    // log do painel), NADA é gravado em transacoes e o bot explica o plano.
    const planoUsuario = String(usuario.getString('plan') || 'basico').toLowerCase()
    const planosComWhatsapp = { prata: true, ouro: true }
    if (!planosComWhatsapp[planoUsuario]) {
      console.log(
        '[whatsapp_webhook] interação bloqueada: usuário',
        usuario.getString('email'),
        'no plano',
        planoUsuario,
        '(WhatsApp exige Prata ou Ouro)',
      )
      registrarMensagem(msg, usuario.id, 'plano_insuficiente', '')
      limparPendencia(msg.from)
      responderWhatsApp(
        msg.from,
        '🔒 Olha, o lançamento pelo WhatsApp faz parte do plano *Prata* do Quitafy (R$ 14,99/mês).\n\n' +
          'Pra liberar, basta falar com a gente pedindo a ativação do Prata — a ativação é manual ' +
          'e o time faz rapidinho. Depois disso, volta aqui e registra tudo por mensagem: ' +
          '"gastei 50 no uber", "recebi 1000 de salário", parcelas, recorrentes e mais.\n\n' +
          'Enquanto isso, você pode lançar suas despesas normalmente pelo app. 💜',
      )
      return c.json(200, { received: true, bloqueado_plano: planoUsuario })
    }

    // Texto vazio (só espaços/emoji colado errado) — não grava nada.
    if (!String(msg.texto || '').trim()) {
      console.log('[whatsapp_webhook] texto vazio, registro como ignorada')
      registrarMensagem(msg, usuario.id, 'ignorada', '')
      responderWhatsApp(
        msg.from,
        '🤔 Não entendi. Tente algo como: "gastei 50 no uber", "recebi 1000 de salário" ou "comprei 300 de mercado no cartão nubank em 2x".',
      )
      return c.json(200, { received: true, interpretada: false })
    }

    // ---- pendência aberta? Tento interpretar como resposta ----
    const pendente = pendenciaAtiva(msg.from)
    if (pendente) {
      const aguardando = pendente.getString('aguardando')
      const dados = dadosDaPendencia(pendente)
      console.log(
        '[whatsapp_webhook] pendência aberta, aguardando:',
        aguardando,
        '— resposta:',
        msg.texto,
      )

      if (aguardando === 'cartao') {
        const cartao = cartaoPorTexto(usuario.id, msg.texto) || cartaoPorNome(usuario.id, msg.texto)
        if (cartao) {
          limparPendencia(msg.from)
          registrarMensagem(msg, usuario.id, 'processada', '')
          return concluirCadastro(usuario, msg, dados, cartao)
        }
        // Não é um cartão válido: e parece mensagem nova (tem valor)?
        const novaTentativa = interpretarTexto(msg.texto)
        if (novaTentativa) {
          limparPendencia(msg.from)
          registrarMensagem(msg, usuario.id, 'cancelada', '')
          return processarNovaMensagem(usuario, msg, novaTentativa)
        }
        // Ainda não sei qual cartão: pergunto de novo.
        registrarMensagem(msg, usuario.id, 'pendente', '')
        responderWhatsApp(
          msg.from,
          '❓ Não achei esse cartão. Qual é o nome dele? (ex.: "nubank", "inter gold") — ou mande a despesa de novo sem cartão.',
        )
        return c.json(200, { received: true, pendente: true })
      }

      if (aguardando === 'tipo') {
        const resposta = semAcento(String(msg.texto || '').toLowerCase())
        let tipo = ''
        if (/receb|entrada|entrei|salario|deposit|ganhei|receita/.test(resposta)) tipo = 'receita'
        else if (/gast|sa[íi]da|paguei|comprei|despesa|compra/.test(resposta)) tipo = 'despesa'

        if (tipo) {
          limparPendencia(msg.from)
          dados.tipo = tipo
          registrarMensagem(msg, usuario.id, 'processada', '')
          return concluirCadastro(usuario, msg, dados, null)
        }
        const novaTentativa = interpretarTexto(msg.texto)
        if (novaTentativa) {
          limparPendencia(msg.from)
          registrarMensagem(msg, usuario.id, 'cancelada', '')
          return processarNovaMensagem(usuario, msg, novaTentativa)
        }
        registrarMensagem(msg, usuario.id, 'pendente', '')
        responderWhatsApp(
          msg.from,
          '❓ Me diz: foi ENTRADA (recebi, salário, reembolso) ou SAÍDA (gastei, paguei)?',
        )
        return c.json(200, { received: true, pendente: true })
      }

      // Pendência num estado desconhecido: descarto e trato como nova.
      limparPendencia(msg.from)
    }

    // ---- dúvida/pedido de atendente → agente de suporte, não lançamento ----
    // (depois da trava de plano e antes do fluxo de lançamentos; a pendência
    // aberta já foi tratada acima — resposta a pergunta do bot segue valendo)
    if (pareceDuvida(msg.texto)) {
      return tratarDuvida(usuario, msg)
    }

    // ---- mensagem nova ----
    return processarNovaMensagem(usuario, msg, interpretarMensagem(usuario, msg))

    /**
     * Dúvida/pedido de atendente: chama o agente nativo 'quitafy-suporte'
     * (stateless, o contexto vai no prompt), responde no WhatsApp e, se o
     * agente escalonar, abre atendimento + notifica o dono (WhatsApp → e-mail
     * de segunda via). Envio e e-mail com helpers duplicados inline (JSVM não
     * compartilha topo entre callbacks).
     */
    function tratarDuvida(usuario, msg) {
      let resposta = ''
      let escalonar = false
      let motivo = ''
      try {
        const result = $ai.agent('quitafy-suporte').chat({
          user_id: usuario.id,
          message:
            'Mensagem do cliente pelo WhatsApp: ' +
            JSON.stringify(msg.texto) +
            '\nResponda em português, curto (o WhatsApp não formata markdown). ' +
            'Se NÃO souber ou for algo que exige atenção humana (pedido de atendente, ' +
            'cancelamento, problema técnico, reclamação), responda SOMENTE com JSON ' +
            '{"escalar":true,"resumo":"...","resposta":"texto curto e empático ao cliente"} ' +
            '— nesse caso a conversa vira um atendimento humano. ' +
            'Nos demais casos responda com TEXTO puro, nunca com JSON.',
        })
        resposta = String((result && result.content) || '')
      } catch (err) {
        console.error('[whatsapp_webhook] agente de suporte falhou:', (err && err.message) || err)
      }

      // Escalonamento: o agente usa {"escalar":true,...} (grafia real observada
      // em produção), mas aceito também "escalonar" e "escalate" — e o texto
      // ao cliente pode vir em "resposta", "reply", "response" ou
      // "mensagem_ao_cliente". JSON puro ou embutido no texto.
      try {
        const ini = resposta.indexOf('{')
        const fim = resposta.lastIndexOf('}')
        if (ini !== -1 && fim > ini) {
          const parsed = JSON.parse(resposta.substring(ini, fim + 1))
          if (parsed && typeof parsed === 'object') {
            const querEscalonar =
              parsed.escalar === true ||
              parsed.escalar === 'true' ||
              parsed.escalonar === true ||
              parsed.escalonar === 'true' ||
              parsed.escalate === true ||
              parsed.escalate === 'true'
            if (querEscalonar) {
              escalonar = true
              motivo = String(parsed.motivo || parsed.reason || parsed.resumo || '').trim()
            }
            // O texto AO CLIENTE nunca é o JSON cru: leio o campo de resposta
            // em qualquer grafia; sem nenhum campo de texto, o vazio cai no
            // fallback de texto fixo logo abaixo.
            resposta = String(
              parsed.resposta ||
                parsed.reply ||
                parsed.response ||
                parsed.mensagem_ao_cliente ||
                '',
            ).trim()
          }
        }
      } catch (_) {
        /* resposta normal de texto */
      }

      // Última defesa: qualquer JSON que tenha sobrado no texto é trocado por
      // vazio (o fallback abaixo responde texto natural e escala).
      if (/^\s*\{[\s\S]*\}\s*$/.test(resposta)) {
        console.error(
          '[whatsapp_webhook] resposta do suporte ainda é JSON — troco por texto fixo:',
          resposta.substring(0, 200),
        )
        resposta = ''
      }

      // enum de whatsapp_mensagens não tem 'escalonada'/'duvida': a mensagem
      // respondida/escalonada pelo agente de suporte é gravada como processada
      // (a escalonada abre registro próprio na coleção atendimentos).
      registrarMensagem(msg, usuario.id, 'processada', '')

      if (!resposta) {
        resposta =
          'Registrei seu pedido! Um atendente humano vai te responder pelo próprio app em breve 💜'
        escalonar = true
        motivo = motivo || 'Agente de IA sem resposta'
      }

      responderWhatsApp(msg.from, resposta)

      if (escalonar) {
        try {
          const at = new Record($app.findCollectionByNameOrId('atendimentos'))
          at.set('usuario', usuario.id)
          at.set('status', 'aberto')
          at.set('origem', 'whatsapp')
          at.set('canal', 'whatsapp')
          at.set('assunto', String(msg.texto || '').substring(0, 200))
          at.set('resumo', String(motivo || '').substring(0, 2000))
          at.set('motivo_escalonamento', String(motivo || '').substring(0, 500))
          $app.save(at)
          const m1 = new Record($app.findCollectionByNameOrId('atendimentos_mensagens'))
          m1.set('atendimento', at.id)
          m1.set('autor', 'cliente')
          m1.set('texto', String(msg.texto || '').substring(0, 4000))
          $app.save(m1)
          console.log('[whatsapp_webhook] atendimento criado:', at.id)
        } catch (err) {
          console.error(
            '[whatsapp_webhook] falha ao abrir atendimento:',
            (err && err.message) || err,
          )
          return c.json(200, { received: true, escalonada: false, erro_atendimento: true })
        }

        // Notificação do dono: WhatsApp primeiro; falhou → e-mail (2ª via).
        const DONO_NUMERO = (function lerSecret(nome, def) {
          try {
            if ($secrets.has(nome)) return $secrets.get(nome) || def
          } catch (_) {}
          try {
            return $os.getenv(nome) || def
          } catch (_) {
            return def
          }
        })('WHATSAPP_DONO_NUMERO', '5511993216607')
        const nomeCliente = usuario.getString('name') || usuario.getString('email')
        const aviso =
          '🔔 Quitafy: novo atendimento que precisa de você.\n\n' +
          'Cliente: ' +
          nomeCliente +
          '\n' +
          'Assunto: ' +
          String(msg.texto || '').substring(0, 300) +
          '\n\n' +
          'Responda na tela Atendimentos do app (visível só para admin).'
        const okWhats = responderWhatsApp(DONO_NUMERO, aviso)

        if (!okWhats) {
          console.log('[whatsapp_webhook] WhatsApp do dono falhou — envio e-mail de segunda via')
          try {
            const admin = $app.findFirstRecordByFilter('users', 'is_admin = true')
            const emailAdmin = admin.getString('email')
            const mensagem = new MailerMessage({
              from: { address: 'no-reply@quitafy.com.br', name: 'Quitafy' },
              to: [{ address: emailAdmin }],
              subject: 'Quitafy — novo atendimento de ' + nomeCliente,
              text:
                'Um cliente abriu um atendimento no Quitafy:\n\nCliente: ' +
                nomeCliente +
                '\nAssunto: ' +
                String(msg.texto || '').substring(0, 800) +
                '\n\nResponda na tela Atendimentos do app.',
            })
            $app.newMailClient().send(mensagem)
            console.log('[whatsapp_webhook] e-mail de escalonamento enviado para', emailAdmin)
          } catch (mailErr) {
            console.error(
              '[whatsapp_webhook] falha também no e-mail ao dono:',
              (mailErr && mailErr.message) || mailErr,
            )
          }
        }
      }

      return c.json(200, { received: true, duvida: true, escalonada: escalonar })
    }

    /**
     * Trata uma mensagem nova (não é resposta a pendência): interpreta
     * (regex → agente IA → fallback regex), valida e grava ou pergunta.
     */
    function processarNovaMensagem(usuario, msg, interpretado) {
      if (!interpretado) {
        console.log(
          '[whatsapp_webhook] agente disse que não é lançamento — roteio para o suporte:',
          msg.texto,
        )
        // O agente de lançamentos disse que NÃO é lançamento: roteio para o
        // agente de suporte — o cliente nunca deve ler a mensagem inútil
        // "não consegui identificar o valor" para uma dúvida.
        return tratarDuvida(usuario, msg)
      }

      // Entrada vs. saída ambígua: PERGUNTO antes de gravar.
      if (interpretado.tipo === 'duvida') {
        console.log('[whatsapp_webhook] tipo ambíguo, pergunto:', msg.texto)
        salvarPendencia(msg.from, usuario.id, 'tipo', {
          valor: interpretado.valor,
          parcelas: interpretado.parcelas,
          recorrente: interpretado.recorrente,
          descricao: descrever(msg.texto),
        })
        registrarMensagem(msg, usuario.id, 'pendente', '')
        responderWhatsApp(
          msg.from,
          '❓ R$ ' +
            formatarValor(interpretado.valor) +
            ' — foi ENTRADA (recebi, salário) ou SAÍDA (gastei, paguei)?',
        )
        return c.json(200, { received: true, pendente: true })
      }

      // Cartão citado que o agente não conseguiu casar com o cadastro.
      if (msg && msg.cartaoNaoEncontrado) {
        console.log(
          '[whatsapp_webhook] cartão citado não existe, pergunto:',
          msg.cartaoNaoEncontrado,
        )
        salvarPendencia(msg.from, usuario.id, 'cartao', {
          valor: interpretado.valor,
          parcelas: interpretado.parcelas,
          recorrente: interpretado.recorrente,
          descricao: msg.descricaoFinal || descrever(msg.texto),
          categoria: msg.categoriaId,
        })
        registrarMensagem(msg, usuario.id, 'pendente', '')
        responderWhatsApp(
          msg.from,
          '❓ Em qual cartão? Responda com o nome dele (ex.: "nubank", "inter").',
        )
        return c.json(200, { received: true, pendente: true })
      }

      // Cartão ainda não resolvido (o agente não casou nada ou não rodou):
      // tento casar pelo texto; se a mensagem menciona cartão e nada casou,
      // PERGUNTO qual — nada é gravado sem resposta.
      let cartao = msg && msg.cartaoDoAgente ? msg.cartaoDoAgente : null
      const falaDeCartao =
        interpretado.tipo === 'despesa' &&
        /\bcartao\b/.test(semAcento(String(msg.texto || '').toLowerCase()))
      if (!cartao && falaDeCartao) {
        cartao = cartaoPorTexto(usuario.id, msg.texto) || cartaoPorNome(usuario.id, msg.texto)
      }
      if (!cartao && falaDeCartao) {
        console.log('[whatsapp_webhook] cartão citado não casou, pergunto:', msg.texto)
        salvarPendencia(msg.from, usuario.id, 'cartao', {
          valor: interpretado.valor,
          parcelas: interpretado.parcelas,
          recorrente: interpretado.recorrente,
          descricao: msg.descricaoFinal || descrever(msg.texto),
          categoria: msg.categoriaId,
        })
        registrarMensagem(msg, usuario.id, 'pendente', '')
        responderWhatsApp(
          msg.from,
          '❓ Em qual cartão? Responda com o nome dele (ex.: "nubank", "inter").',
        )
        return c.json(200, { received: true, pendente: true })
      }

      return concluirCadastro(
        usuario,
        msg,
        {
          valor: interpretado.valor,
          tipo: interpretado.tipo,
          parcelas: interpretado.parcelas,
          recorrente: interpretado.recorrente,
          descricao: msg.descricaoFinal || descrever(msg.texto),
          categoria: msg.categoriaId,
        },
        cartao,
      )
    }

    /**
     * Conclui o cadastro (vem da mensagem nova ou da resposta à pendência):
     * grava a transação/série e responde confirmando O QUE foi gravado.
     */
    function concluirCadastro(usuario, msg, dados, cartao) {
      const intento = {
        valor: Number(dados.valor) || 0,
        tipo: dados.tipo,
        parcelas: Number(dados.parcelas) || 0,
        recorrente: Boolean(dados.recorrente),
      }
      if (!intento.valor || intento.valor <= 0) {
        registrarMensagem(msg, usuario.id, 'erro', '')
        limparPendencia(msg.from)
        responderWhatsApp(
          msg.from,
          '⚠️ Não consegui identificar o valor da despesa. Tente de novo, ex.: "gastei 50 no uber".',
        )
        return c.json(200, { received: true, erro: true })
      }
      if (intento.tipo !== 'receita' && intento.tipo !== 'despesa') {
        registrarMensagem(msg, usuario.id, 'erro', '')
        limparPendencia(msg.from)
        responderWhatsApp(
          msg.from,
          '⚠️ Não ficou claro se é entrada ou saída. Tente de novo, ex.: "gastei 50 no uber" ou "recebi 1000 de salário".',
        )
        return c.json(200, { received: true, erro: true })
      }

      let transacao = null
      try {
        transacao = gravarTransacao(
          usuario,
          msg.texto,
          intento,
          cartao,
          dados.descricao,
          dados.categoria,
        )
        if (intento.parcelas > 1) {
          criarParcelasSeguintes(usuario, msg.texto, intento, cartao, transacao)
        }
        console.log(
          '[whatsapp_webhook] transação criada:',
          transacao.id,
          intento.tipo,
          intento.valor,
          intento.parcelas > 1 ? '(em ' + intento.parcelas + 'x)' : '',
          cartao ? '(cartão ' + cartao.getString('nome') + ')' : '(sem cartão)',
          'para',
          usuario.getString('email'),
        )
      } catch (err) {
        console.error('[whatsapp_webhook] falha ao gravar transação:', (err && err.message) || err)
        registrarMensagem(msg, usuario.id, 'erro', '')
        limparPendencia(msg.from)
        responderWhatsApp(
          msg.from,
          '😣 Deu ruim aqui do meu lado e não consegui registrar. Tenta de novo em instantes, por favor.',
        )
        return c.json(200, { received: true, gravada: false })
      }

      registrarMensagem(msg, usuario.id, 'processada', transacao.id)
      limparPendencia(msg.from)

      // Confirmação sempre informando o que foi gravado.
      const rotuloTipo =
        intento.tipo === 'receita' ? '✅ Entrada registrada: R$ ' : '✅ Despesa registrada: R$ '
      let resposta =
        rotuloTipo +
        formatarValor(transacao.getFloat('valor')) +
        ' — ' +
        transacao.getString('descricao')
      if (cartao) resposta += ' no cartão ' + cartao.getString('nome')
      if (intento.parcelas > 1) {
        resposta +=
          ' (parcelado em ' +
          intento.parcelas +
          'x de R$ ' +
          formatarValor(intento.valor / intento.parcelas) +
          ')'
      }
      if (intento.recorrente) resposta += ' — recorrente todo mês'

      responderWhatsApp(msg.from, resposta)
      return c.json(200, { received: true, gravada: true, transacao_id: transacao.id })
    }

    /** Formata valor pt-BR: 1234.5 → "1.234,50". */
    function formatarValor(v) {
      const partes = Number(v).toFixed(2).split('.')
      const inteiro = partes[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.')
      return inteiro + ',' + partes[1]
    }

    return c.json(200, { received: true })
  } catch (err) {
    // Nunca derrubar em 500: a Meta reenviaria e o fluxo travaria.
    console.error('[whatsapp_webhook] erro no POST do webhook:', (err && err.message) || err)
    return c.json(200, { received: true, erro: true })
  }
})
