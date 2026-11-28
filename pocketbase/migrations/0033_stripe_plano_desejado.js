/**
 * Downgrade agendado p/ o fim do ciclo: guarda o plano escolhido enquanto a
 * assinatura atual segue valendo (o cron de assinaturas renova com o price do
 * plano desejado quando o período pago termina).
 *
 *   stripe_plano_desejado — plano p/ o qual a conta vai NO FIM DO CICLO
 *     ('' = nenhuma troca agendada). O downgrade grava aqui e marca
 *     cancel_at_period_end; o cron (assinaturas.pb.js) aplica quando
 *     stripe_periodo_fim passa. Limpo no upgrade, na renovação e na queda
 *     para básico.
 *
 * Idempotente: só adiciona o que não existe (padrão da 0032).
 */
migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    if (!users.fields.getByName('stripe_plano_desejado')) {
      users.fields.add(new TextField({ name: 'stripe_plano_desejado' }))
    }
    app.save(users)
  },
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    if (users.fields.getByName('stripe_plano_desejado'))
      users.fields.removeByName('stripe_plano_desejado')
    app.save(users)
  },
)
