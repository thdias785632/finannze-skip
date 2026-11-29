/**
 * Rota: POST /backend/v1/perfil/excluir
 *
 * Exclui a conta do usuário autenticado (token do PocketBase) e os dados ligados
 * a ela, tudo numa transação. Ordem: filhos antes dos pais (divisões → transações,
 * parcelas → fluxos/imóveis, membros → grupos, mensagens → atendimentos), para
 * não bater em referência. Depois, varre TODAS as coleções: qualquer relação
 * com a coleção users é desfeita (lista: tira o id; opcional: vira vazio;
 * obrigatória: apaga o registro), para que nenhuma referência bloqueie a exclusão.
 * Referências de OUTRAS pessoas a este usuário (dividido_com, compartilhado_com)
 * são apenas desfeitas, sem apagar o registro delas. Grupos de outras pessoas
 * continuam de pé: só o membro é removido.
 *
 * Não usa secrets. O link de contato é lido por config_contato.pb.js.
 */
routerAdd(
  'POST',
  '/backend/v1/perfil/excluir',
  (e) => {
    const info = e.requestInfo()
    const userId = (info.auth && info.auth.id) || ''

    if (!userId) {
      return e.json(401, { error: 'Não autenticado.' })
    }

    const params = { uid: userId }

    // Devolve a coleção pelo nome, ou null se ela não existe nesta instância.
    const colecaoDe = (txApp, nome) => {
      try {
        return txApp.findCollectionByNameOrId(nome)
      } catch {
        return null
      }
    }

    // Apaga todos os registros da coleção que casam com o filtro.
    const apagar = (txApp, nome, filtro) => {
      const colecao = colecaoDe(txApp, nome)
      if (!colecao) return
      const registros = txApp.findRecordsByFilter(colecao, filtro, '', 0, 0, params)
      for (const reg of registros) {
        txApp.delete(reg)
      }
    }

    // Desfaz a referência do usuário em registros de OUTRAS pessoas. Serve para
    // relação simples (vira vazio) e múltipla (tira o id da lista).
    const tirarReferencia = (txApp, nome, filtro, campo) => {
      const colecao = colecaoDe(txApp, nome)
      if (!colecao) return
      const registros = txApp.findRecordsByFilter(colecao, filtro, '', 0, 0, params)
      for (const reg of registros) {
        const atual = reg.get(campo)
        if (Array.isArray(atual)) {
          reg.set(
            campo,
            atual.filter((id) => id !== userId),
          )
        } else {
          reg.set(campo, '')
        }
        txApp.save(reg)
      }
    }

    // Passo tolerante: um filtro que não bate com o esquema desta instância não
    // derruba a exclusão inteira; a varredura de relações abaixo cobre o resto.
    const passo = (nome, fn) => {
      try {
        fn()
      } catch (err) {
        console.log('[perfil_excluir] passo ignorado', nome, String(err))
      }
    }

    // Varre todas as coleções e desfaz qualquer relação apontando para users.
    const desfazerRelacoesComUsuario = (txApp) => {
      const usuarios = txApp.findCollectionByNameOrId('users')
      const colecoes = txApp.findAllCollections()
      for (let c = 0; c < colecoes.length; c++) {
        const colecao = colecoes[c]
        if (colecao.id === usuarios.id) continue
        const campos = colecao.fields || []
        for (let i = 0; i < campos.length; i++) {
          const campo = campos[i]
          if (campo.type !== 'relation' || campo.collectionId !== usuarios.id) continue
          const registros = txApp.findRecordsByFilter(
            colecao,
            campo.name + ' = {:uid}',
            '',
            0,
            0,
            params,
          )
          for (const reg of registros) {
            if (campo.maxSelect > 1) {
              const atual = reg.get(campo.name) || []
              reg.set(
                campo.name,
                atual.filter((id) => id !== userId),
              )
              txApp.save(reg)
            } else if (campo.required) {
              txApp.delete(reg)
            } else {
              reg.set(campo.name, '')
              txApp.save(reg)
            }
          }
        }
      }
    }

    try {
      $app.runInTransaction((txApp) => {
        // 1) Divisões de transações (próprias ou de transações do usuário).
        passo('transacoes_divisoes', () =>
          apagar(txApp, 'transacoes_divisoes', 'user_id = {:uid} || transacao_id.user_id = {:uid}'),
        )
        // 2) Mensagens do WhatsApp ligadas às transações do usuário.
        passo('whatsapp_mensagens (transacoes)', () =>
          apagar(txApp, 'whatsapp_mensagens', 'user_id = {:uid} || transacao_id.user_id = {:uid}'),
        )
        // 3) Transações: antes, tira o usuário de divisões de transações de outras pessoas.
        passo('transacoes (dividido_com)', () =>
          tirarReferencia(
            txApp,
            'transacoes',
            'dividido_com = {:uid} && user_id != {:uid}',
            'dividido_com',
          ),
        )
        passo('transacoes', () => apagar(txApp, 'transacoes', 'user_id = {:uid}'))
        // 4) Cartões e categorias do usuário.
        passo('cartoes', () => apagar(txApp, 'cartoes', 'user_id = {:uid}'))
        passo('categorias', () => apagar(txApp, 'categorias', 'user_id = {:uid}'))
        // 5) Imóveis: parcelas → fluxos → imóveis (com a lista de compartilhamento limpa).
        passo('imovel_parcelas', () =>
          apagar(txApp, 'imovel_parcelas', 'imovel_id.user_id = {:uid}'),
        )
        passo('imoveis_fluxo_parcelas', () =>
          apagar(txApp, 'imoveis_fluxo_parcelas', 'user_id = {:uid} || fluxo_id.user_id = {:uid}'),
        )
        passo('imoveis_fluxos', () =>
          apagar(txApp, 'imoveis_fluxos', 'user_id = {:uid} || imovel_id.user_id = {:uid}'),
        )
        passo('imoveis (compartilhado_com)', () =>
          tirarReferencia(
            txApp,
            'imoveis',
            'compartilhado_com = {:uid} && user_id != {:uid}',
            'compartilhado_com',
          ),
        )
        passo('imoveis', () => apagar(txApp, 'imoveis', 'user_id = {:uid}'))
        // 6) Grupos: membros (próprios ou de grupos do usuário) → grupos.
        passo('grupos_membros', () =>
          apagar(txApp, 'grupos_membros', 'user_id = {:uid} || grupo_id.user_id = {:uid}'),
        )
        passo('grupos', () => apagar(txApp, 'grupos', 'user_id = {:uid}'))
        // 7) Atendimentos e conversas de ajuda.
        passo('atendimentos_mensagens', () =>
          apagar(txApp, 'atendimentos_mensagens', 'atendimento.usuario = {:uid}'),
        )
        passo('atendimentos', () => apagar(txApp, 'atendimentos', 'usuario = {:uid}'))
        passo('ajuda_conversas', () => apagar(txApp, 'ajuda_conversas', 'user_id = {:uid}'))
        // 8) Vínculos e pendências do WhatsApp.
        passo('whatsapp_pendencias', () => apagar(txApp, 'whatsapp_pendencias', 'user_id = {:uid}'))
        passo('whatsapp_contas', () => apagar(txApp, 'whatsapp_contas', 'user_id = {:uid}'))
        passo('whatsapp_mensagens', () => apagar(txApp, 'whatsapp_mensagens', 'user_id = {:uid}'))
        // 9) Qualquer outra relação com a conta (coleções não listadas acima).
        desfazerRelacoesComUsuario(txApp)
        // 10) Por fim, a própria conta.
        const usuario = txApp.findRecordById('users', userId)
        txApp.delete(usuario)
      })
    } catch (err) {
      console.log('[perfil_excluir] falhou para', userId, String(err))
      return e.json(500, { error: 'Não foi possível excluir a conta. Tente novamente.' })
    }

    return e.json(200, { ok: true })
  },
  $apis.requireAuth(),
)
