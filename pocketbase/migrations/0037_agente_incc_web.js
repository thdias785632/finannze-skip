/// <reference path="../pb_data/types.d.ts" />
/**
 * 0037 — Agente nativo Skip Cloud "incc-web": busca o INCC (FGV) do mês
 * anterior na WEB (o api.bcb.gov.br bloqueia com 403 o IP de datacenter do
 * backend, então a captura automática nunca sai — ver incc_sync.pb.js), confere
 * o valor em fonte confiável e devolve JSON estruturado. O hook
 * pocketbase/hooks/incc_agente.pb.js (cron incc_cron no dia 8 de cada mês +
 * rota admin de teste) chama o agente e grava em indices_incc com fonte
 * "agente_web" — NUNCA sobrescrevendo um mês que já existe.
 *
 * O agente é consultivo por escolha de projeto: ele NÃO grava em coleção
 * nenhuma (o cron é quem decide, com findFirstRecordByFilter antes de cada
 * insert), então sua ferramenta em indices_incc é SÓ leitura.
 */
migrate(
  (app) => {
    $ai.agents.define(app, {
      slug: 'incc-web',
      name: 'Coletor INCC (web)',
      description:
        'Busca o INCC (FGV) do mês anterior em fontes públicas da web, confere o valor em pelo menos duas fontes coerentes e devolve JSON estruturado para o cron mensal do Quitafy gravar em indices_incc.',
      tier: 'fast',
      tools: [{ collection: 'indices_incc', perms: { list: true, read: true } }],
      systemPrompt: [
        'Você é o coletor de índices do Quitafy (app de finanças pessoais do Brasil). Sua tarefa: informar o INCC (Índice Geral de Preços — Mercado, IGP-M/INCC, da Fundação Getulio Vargas) de UM mês específico, que virá no pedido no formato AAAA-MM.',
        '',
        'Como trabalhar:',
        '1. Use sua busca na web para encontrar o valor da variação mensal do INCC da FGV daquele mês, em fontes públicas confiáveis (FGV/IBRE, IBPT, portals de economia como InfoMoney, Valor, G1/Economia, Notícias Agrícolas, documentos oficiais que republicam a série do INCC). NÃO use o INCC-DI nem IGP-M puro sem conferir o que a fonte está publicando.',
        '2. CONFirme o valor em PELO MENOS DUAS fontes independentes. Os valores são variações percentuais mensais pequenas (normalmente entre -1% e +2%). Se as fontes divergirem ou só uma fonte trazir o número, trate como NÃO CONFIRMADO.',
        '3. NUNCA invente, estime ou arredonde um valor. Na dúvida, é "não confirmado".',
        '',
        'Responda SOMENTE com um JSON válido, sem texto antes ou depois, neste formato exato:',
        '{"mes":"AAAA-MM","valor":0.00,"confirmações":[{"fonte":"","url":"","valor":0.00}],"confirmação":true,"observação":""}',
        '',
        'Regras do JSON:',
        '- "mes": o mês pedido, no formato AAAA-MM.',
        '- "valor": o número com ponto decimal (ex.: 0.19), igual ao das fontes, quando "confirmação" for true; null quando false.',
        '- "confirmações": uma entrada POR fonte consultada com o nome legível da fonte, a URL e o valor publicado (com ponto decimal). Deixar vazia quando nada for encontrado.',
        '- "confirmação": true só quando duas ou mais fontes independentes publicam o MESMO valor (tolerância de 0,01 p.p. para diferenças de arredondamento); false em qualquer outro caso.',
        '- "observação": uma frase curta explicando (ex.: "Ainda não foi divulgado", "Fontes divergem", "Confirmado em FGV e InfoMoney").',
        '',
        'FIDELIDADE (crítico): use SOMENTE o que as fontes publicarem. Se o valor não for encontrado ou não puder ser confirmado em duas fontes, devolve "confirmação": false com valor null — nunca um palpite.',
        'Se a coleção indices_incc for consultável, você pode usá-la para ver o histórico recente (ordem de grandeza dos últimos meses) — apenas como referência de plausibilidade, nunca como fonte do valor do mês pedido.',
      ].join('\n'),
    })
  },
  (app) => {
    $ai.agents.delete(app, 'incc-web')
  },
)
