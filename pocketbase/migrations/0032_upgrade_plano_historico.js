/**
 * Upgrade/downgrade de plano: histórico p/ proration e arrependimento da
 * MUDANÇA (CDC art. 49 aplicado à alteração, não só à contratação).
 *
 *   stripe_plano_anterior — plano vigente ANTES da última mudança ('' = nunca
 *     mudou; o prazo de 7 dias segue valendo p/ a assinatura original).
 *   stripe_mudanca_em     — data (ISO/UTC) da última mudança de plano. É a base
 *     do prazo de 7 dias do arrependimento DA MUDANÇA: dentro dela, cancelar
 *     estorna a diferença cobrada no upgrade e o plano VOLTA AO ANTERIOR
 *     (não ao Básico — a assinatura original continua válida).
 *   stripe_ultimo_price   — price id da Stripe no plano ATUAL (gravado na
 *     ativação e no upgrade); permite reconhecer o item da assinatura na
 *     próxima mudança sem depender do preço de catálogo na hora.
 *
 * Idempotente: só adiciona o que não existe (padrão da 0023).
 */
migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    if (!users.fields.getByName('stripe_plano_anterior')) {
      users.fields.add(new TextField({ name: 'stripe_plano_anterior' }))
    }
    if (!users.fields.getByName('stripe_mudanca_em')) {
      users.fields.add(new DateField({ name: 'stripe_mudanca_em' }))
    }
    if (!users.fields.getByName('stripe_ultimo_price')) {
      users.fields.add(new TextField({ name: 'stripe_ultimo_price' }))
    }
    app.save(users)
  },
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    if (users.fields.getByName('stripe_plano_anterior'))
      users.fields.removeByName('stripe_plano_anterior')
    if (users.fields.getByName('stripe_mudanca_em')) users.fields.removeByName('stripe_mudanca_em')
    if (users.fields.getByName('stripe_ultimo_price'))
      users.fields.removeByName('stripe_ultimo_price')
    app.save(users)
  },
)
