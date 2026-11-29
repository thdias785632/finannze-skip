/// <reference lib="dom" />
/**
 * 0034: opção "quando a fatura entra no extrato" por cartão.
 *
 * Campo `mes_referencia_fatura` em cartoes:
 *  - 'fechamento' (padrão): a fatura aparece no extrato do mês em que ela
 *    FECHA (comportamento de hoje — lançamentos a partir do fechamento caem
 *    na fatura do mês seguinte).
 *  - 'abertura': a fatura aparece no extrato do mês em que ela se ABRE (com
 *    fechamento dia 3, a fatura que vai de 03/11 a 03/12 aparece como fatura
 *    de novembro).
 */
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('cartoes')
    if (!col.fields.getByName('mes_referencia_fatura')) {
      col.fields.add(
        new SelectField({
          name: 'mes_referencia_fatura',
          values: ['fechamento', 'abertura'],
          maxSelect: 1,
        }),
      )
    }
    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('cartoes')
    const f = col.fields.getByName('mes_referencia_fatura')
    if (f) {
      col.fields.removeByName('mes_referencia_fatura')
    }
    app.save(col)
  },
)
