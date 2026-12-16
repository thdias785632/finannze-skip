/**
 * INCC — auditoria do sync automático + captura imediata de nov/2026.
 *
 * 1. Coleção incc_sync_log: rastro de CADA execução do sync do INCC
 *    (cron diário incc_cron ou rota manual /backend/v1/incc/sync) com
 *    resultado e duração — o painel pode auditar sem depender dos logs
 *    efêmeros do runtime. Regras de acesso NULAS: nada é público pela API
 *    padrão do PocketBase; só hooks/migração gravam (superuser).
 *
 * 2. Seed idempotente de 2026-11 (0,19%): o WAF do api.bcb.gov.br bloqueia
 *    (HTTP 403) as requisições do servidor do app por serem de datacenter,
 *    então o sync não pode capturar sozinho agora. O valor real já foi
 *    divulgado e confirmado em fontes espelho da série SGS 192 (0,19% em
 *    11/2026). O registro entra com fonte "manual" para não mentir sobre a
 *    origem; o próximo sync bem-sucedido o SOBRESCREVE com fonte
 *    "bcb_sgs_192" (upsert por mês — índice único em `mes`).
 *
 * Idempotente: coleção só nasce se não existir; seed só insere o mês se ele
 * ainda não estiver gravado (não toca em registros existentes).
 */
migrate(
  (app) => {
    // 1. Coleção de auditoria (só cria quando não existe — idempotente)
    try {
      app.findCollectionByNameOrId('incc_sync_log')
    } catch (_) {
      const collection = new Collection({
        name: 'incc_sync_log',
        type: 'base',
        listRule: null,
        viewRule: null,
        createRule: null,
        updateRule: null,
        deleteRule: null,
        fields: [
          {
            name: 'origem',
            type: 'select',
            required: true,
            values: ['cron', 'manual'],
            maxSelect: 1,
          },
          { name: 'sucesso', type: 'bool', required: true },
          { name: 'inseridos', type: 'number' },
          { name: 'atualizados', type: 'number' },
          { name: 'total_meses', type: 'number' },
          { name: 'ultimo_mes', type: 'text', max: 7 }, // "YYYY-MM"
          { name: 'erro', type: 'text', max: 500 },
          { name: 'duracao_ms', type: 'number' },
          { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
          { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
        ],
        indexes: ['CREATE INDEX idx_incc_sync_log_created ON incc_sync_log (created DESC)'],
      })
      app.save(collection)
    }

    // 2. Captura imediata de nov/2026 (0,19% — valor real divulgado pela FGV/BCB)
    try {
      app.findFirstRecordByFilter('indices_incc', "mes = '2026-11'")
    } catch (_) {
      const indicesCol = app.findCollectionByNameOrId('indices_incc')
      const rec = new Record(indicesCol)
      rec.set('mes', '2026-11')
      rec.set('data_referencia', '2026-11-01 00:00:00.000Z')
      rec.set('variacao_mensal', 0.19)
      rec.set('fonte', 'manual')
      app.save(rec)
      console.log('[incc] migração 0036: seed 2026-11 = 0,19% gravado (fonte manual)')
    }
  },
  (app) => {
    // Down: remove apenas a coleção de auditoria — o índice de nov/2026 é
    // dado real e deve sobreviver a um rollback.
    try {
      app.delete(app.findCollectionByNameOrId('incc_sync_log'))
    } catch (_) {}
  },
)
