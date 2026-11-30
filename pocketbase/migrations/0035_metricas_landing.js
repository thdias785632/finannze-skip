/**
 * Coleção metricas_landing — instrumentação da landing page pública ('/').
 *
 * Eventos anônimos de navegação (SEM login e SEM dado pessoal):
 *   tipo:       'visita_landing' (mount da landing) ou 'clique_cta'
 *               (clique em "Criar conta grátis" / "Entrar" / CTA de plano).
 *   visitante:  id anônimo em localStorage (UUID gerado no browser) —
 *               usado para dedupe de visitas repetidas no mesmo dia.
 *   referrer:   document.referrer quando houver (vazio em acesso direto).
 *   utm_source / utm_medium / utm_campaign: da query string da URL.
 *   cta:        rótulo do CTA clicado ('criar_conta', 'entrar', ...).
 *
 * Gravação e leitura só pelas rotas custom em pb_hooks (metricas.pb.js):
 * as regras de acesso ficam NULAS (superuser only) para que nada deste
 * conteúdo seja público pela API padrão do PocketBase.
 */
migrate(
  (app) => {
    const collection = new Collection({
      name: 'metricas_landing',
      type: 'base',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields: [
        {
          name: 'tipo',
          type: 'select',
          required: true,
          values: ['visita_landing', 'clique_cta'],
          maxSelect: 1,
        },
        { name: 'visitante', type: 'text', required: true, max: 64 },
        { name: 'cta', type: 'text', max: 40 },
        { name: 'referrer', type: 'text', max: 300 },
        { name: 'utm_source', type: 'text', max: 80 },
        { name: 'utm_medium', type: 'text', max: 80 },
        { name: 'utm_campaign', type: 'text', max: 120 },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE INDEX idx_metricas_landing_tipo_created ON metricas_landing (tipo, created DESC)',
        'CREATE INDEX idx_metricas_landing_visitante ON metricas_landing (visitante)',
      ],
    })
    app.save(collection)
  },
  (app) => {
    const collection = app.findCollectionByNameOrId('metricas_landing')
    app.delete(collection)
  },
)
