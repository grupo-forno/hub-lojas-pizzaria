// Campanhas do hub: cadastro (nome, UTMs, utm_id estável, link), listagem com resultados e detalhe.
// O utm_id liga tudo: o link leva o utm_id até a página e até a Tuigo; as vendas só entram na campanha pelo utm_id
// (ver resultados-ga.js). Origem/meio/campanha/link não mudam depois de criados: links já distribuídos seguem valendo.
const crypto = require('crypto');
const { query } = require('./db.js');
const ga = require('./ga.js');
const rga = require('./resultados-ga.js');
const { janela, datas, anterior, FUSO } = require('./periodo.js');
const { identificar } = require('../../analytics.js');
const { lojas: LOJAS } = require('../../lojas.js');

const SLUG = /^[a-z0-9][a-z0-9_.-]{0,59}$/; // o mesmo formato que a página aceita gravar (api/evento.js)
const UID = /^pf_[0-9a-f]{10}$/;
const COLUNAS = 'id, uid, codigo, nome, origem, meio, campanha, conteudo, termo, link, criado, arquivada, tipo, descricao, grupo';
const TIPOS = ['campanha', 'fixo'];
const MAX_DESCRICAO = 2000;
const grupoDe = v => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, 60) || null;
const descricaoDe = v => String(v ?? '').trim().slice(0, MAX_DESCRICAO) || null;
const CODIGO = /^[a-z0-9][a-z0-9_-]{2,29}$/; // o que cabe depois de /l/
const ALFABETO = 'abcdefghjkmnpqrstuvwxyz23456789'; // sem letras que se confundem (i, l, o, 0, 1)
const codigoAleatorio = () => Array.from(crypto.randomBytes(6), b => ALFABETO[b % ALFABETO.length]).join('');
const comCurto = (c, site) => ({ ...c, curto: site && c.codigo ? `${site}/l/${c.codigo}` : null }); // link curto: redireciona para o link completo (api/l.js)
const SEM_GA = { estado: 'indisponivel', motivo: 'O Google Analytics só aparece no site publicado (as credenciais ficam na Vercel).' };

// Eventos da campanha: os que trazem o utm_id dela; e os ANTIGOS (sem utm_id) cujos origem/meio/campanha são exatamente os dela
// (os três são únicos entre campanhas, então a correspondência é verificável). Venda nunca usa essa ponte: só o utm_id.
// Os registros sem utm_id já recebem a campanha pelo nome ao serem gravados (db.js e evento.js): basta o campanha_id.
const DA_CAMPANHA = `e.campanha_id = c.uid`;

const slug = v => String(v ?? '').trim();
function linkDaCampanha(site, c) {
  const u = new URL('/', site);
  for (const [k, v] of [['utm_source', c.origem], ['utm_medium', c.meio], ['utm_campaign', c.campanha], ['utm_id', c.uid], ['utm_content', c.conteudo], ['utm_term', c.termo]]) if (v) u.searchParams.set(k, v);
  return u.href; // URLSearchParams já codifica
}

async function criar(b, site) {
  const nome = slug(b.nome);
  if (!nome || nome.length > 80) return { status: 400, corpo: { erro: 'Dê um nome interno de até 80 letras.' } };
  const c = { nome, origem: slug(b.origem).toLowerCase(), meio: slug(b.meio).toLowerCase(), campanha: slug(b.campanha).toLowerCase(), conteudo: slug(b.conteudo).toLowerCase() || null, termo: slug(b.termo).toLowerCase() || null };
  for (const [k, rotulo, obrigatorio] of [['origem', 'Origem', 1], ['meio', 'Meio', 1], ['campanha', 'Campanha'], ['conteudo', 'Conteúdo'], ['termo', 'Termo']]) {
    if (!c[k] ? obrigatorio : !SLUG.test(c[k])) return { status: 400, corpo: { erro: `${rotulo}: use letras minúsculas, números, ponto, traço ou _ (até 60).` } };
  }
  c.tipo = TIPOS.includes(b.tipo) ? b.tipo : 'campanha';
  c.descricao = descricaoDe(b.descricao);
  c.grupo = grupoDe(b.grupo);
  const igual = await query("select nome from campanhas where origem = $1 and meio = $2 and campanha = $3 and coalesce(conteudo, '') = coalesce($4, '')", [c.origem, c.meio, c.campanha, c.conteudo]);
  if (igual.rowCount) return { status: 409, corpo: { erro: `Já existe "${igual.rows[0].nome}" com essa origem, local, campanha e público. Para a mesma campanha com outro público, mude o público.` } };
  const pedido = slug(b.codigo).toLowerCase();
  if (pedido && !CODIGO.test(pedido)) return { status: 400, corpo: { erro: 'Código do link: 3 a 30 letras minúsculas, números, traço ou _.' } };
  for (let i = 0; i < 5; i++) { // utm_id e código aleatório são sorteados; colisão é quase impossível, mas se houver tentamos outro
    c.uid = `pf_${crypto.randomBytes(5).toString('hex')}`;
    c.codigo = pedido || codigoAleatorio();
    c.link = linkDaCampanha(site, c);
    try {
      // Registros antigos (sem utm_id) com a mesma origem/meio/campanha passam a ser desta campanha, na mesma instrução.
      const r = await query(`with nova as (insert into campanhas (uid, codigo, nome, origem, meio, campanha, conteudo, termo, link, tipo, descricao, grupo) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning ${COLUNAS}),
        antigos as (update eventos set campanha_id = $1, campanha_por_nome = true where campanha_id is null and origem = $4 and meio = $5 and campanha = $6
          and not exists (select 1 from campanhas o where o.origem = $4 and o.meio = $5 and o.campanha = $6))
        select * from nova`,
        [c.uid, c.codigo, c.nome, c.origem, c.meio, c.campanha, c.conteudo, c.termo, c.link, c.tipo, c.descricao, c.grupo]);
      return { status: 200, corpo: { campanha: comCurto(r.rows[0], site) } };
    } catch (e) {
      const onde = e.constraint || e.detail || '';
      if (e.code === '23505' && /codigo/.test(onde) && pedido) return { status: 409, corpo: { erro: `O código "${pedido}" já está em uso. Escolha outro.` } };
      if (e.code !== '23505' || !/uid|codigo/.test(onde)) throw e;
    }
  }
  throw new Error('não foi possível gerar um utm_id único');
}

// Só nome, descrição, grupo, tipo e arquivamento mudam (as UTMs não: o link já pode ter sido enviado); arquivar não apaga eventos nem vendas e o link continua valendo.
async function mudar(b) {
  if (!UID.test(b.uid || '')) return { status: 400, corpo: { erro: 'Campanha inválida.' } };
  const sets = [], v = [];
  if ('nome' in b) { const nome = slug(b.nome); if (!nome || nome.length > 80) return { status: 400, corpo: { erro: 'Dê um nome interno de até 80 letras.' } }; v.push(nome); sets.push(`nome = $${v.length}`); }
  if ('descricao' in b) { v.push(descricaoDe(b.descricao)); sets.push(`descricao = $${v.length}`); }
  if ('grupo' in b) { v.push(grupoDe(b.grupo)); sets.push(`grupo = $${v.length}`); }
  if ('tipo' in b) { if (!TIPOS.includes(b.tipo)) return { status: 400, corpo: { erro: 'Tipo inválido.' } }; v.push(b.tipo); sets.push(`tipo = $${v.length}`); }
  if ('arquivada' in b) { v.push(!!b.arquivada); sets.push(`arquivada = $${v.length}`); }
  if (!sets.length) return { status: 400, corpo: { erro: 'Nada para mudar.' } };
  v.push(b.uid);
  const r = await query(`update campanhas set ${sets.join(', ')} where uid = $${v.length} returning ${COLUNAS}`, v);
  return r.rowCount ? { status: 200, corpo: { campanha: r.rows[0] } } : { status: 404, corpo: { erro: 'Campanha não encontrada.' } };
}

const todas = async () => (await query(`select ${COLUNAS} from campanhas order by arquivada, criado desc, id desc`)).rows;

// Campanhas em foco para vendas e funil: a escolhida ou TODAS AS CADASTRADAS (arquivadas contam: o histórico é delas).
// Retorna null se a escolhida não existe (a API responde 400 em vez de cair no total).
async function idsEmFoco(uid, origem) {
  if (uid) return (await query('select 1 from campanhas where uid = $1', [uid])).rowCount ? [uid] : null;
  if (origem) return (await query('select uid from campanhas where origem = $1', [origem])).rows.map(r => r.uid);
  return (await query('select uid from campanhas')).rows.map(r => r.uid);
}

// Lista com resultados do período: visitas e cliques do hub (banco) + chegadas, pedidos e receita (GA4, só pelo utm_id).
async function listar(dias, site) {
  const { DE, ATE } = janela(datas(dias));
  const [lista, hub] = await Promise.all([
    todas(),
    query(`select c.uid, count(*) filter (where e.tipo = 'view')::int visitas, count(*) filter (where e.tipo = 'click')::int cliques,
      count(*) filter (where e.tipo = 'click' and e.acao = 'pedido')::int cliques_pedido, count(*) filter (where e.campanha_por_nome)::int antigos
      from campanhas c left join eventos e on ${DA_CAMPANHA} and e.ts >= ${DE} and e.ts < ${ATE} group by c.uid`),
  ]);
  const porUid = Object.fromEntries(hub.rows.map(r => [r.uid, r]));
  let vendas = null;
  if (ga.configurado() && lista.length) {
    try { vendas = await rga.vendasDe(ga, datas(dias), lista.map(c => c.uid)); } catch (e) { console.error('campanhas ga', e.message); }
  }
  const medida = (c, campo, evento = 'purchase') => {
    if (!ga.configurado()) return SEM_GA;
    if (!vendas?.vendas.porCampanha) return { estado: 'indisponivel' };
    return rga.medida(vendas.vendas.porCampanha[c.uid]?.[campo] ?? 0, vendas.cobertura, evento);
  };
  return lista.map(c => ({ ...comCurto(c, site), ...(porUid[c.uid] || { visitas: 0, cliques: 0, cliques_pedido: 0, antigos: 0 }),
    chegadas: medida(c, 'sessoes', 'page_view'), pedidos: medida(c, 'compras'), receita: medida(c, 'receita') }));
}

// Uma campanha no período: totais (e os do período anterior, do mesmo tamanho), dia a dia, horário, aparelhos,
// cliques por botão e unidade, vendas (só pelo utm_id) e as etapas da jornada na Tuigo.
async function detalhe(uid, dias, site) {
  const c = (await query(`select ${COLUNAS} from campanhas where uid = $1`, [uid])).rows[0];
  if (!c) return null;
  const P = datas(dias), A = anterior(dias);
  const { DE, ATE } = janela(P), J = janela(A);
  const daCampanha = (de, ate) => `from eventos e, campanhas c where c.uid = $1 and ${DA_CAMPANHA} and e.ts >= ${de} and e.ts < ${ate}`;
  const TOTAIS = `count(*) filter (where e.tipo = 'view')::int visitas, count(*) filter (where e.tipo = 'abrir')::int aberturas, count(*) filter (where e.tipo = 'click')::int cliques,
      count(*) filter (where e.tipo = 'click' and e.acao = 'pedido')::int cliques_pedido, count(*) filter (where e.campanha_por_nome)::int antigos`;
  const [botoesDb, orfaos, totais, antes, diario, horas, aparelhos, nomes] = await Promise.all([
    query(`select l.id, l.acao, l.titulo, l.url, l.loja, l.ativo, b.nome bnome, b.titulo btitulo, b.loja bloja,
      (select count(*)::int ${daCampanha(DE, ATE)} and e.link_id = l.id and e.tipo = 'click') cliques
      from links l left join links b on b.id = l.pai where l.tipo = 'acao' order by b.ordem, b.id, l.ordem, l.id`, [uid]),
    query(`select e.link_id, count(*)::int cliques ${daCampanha(DE, ATE)} and e.tipo = 'click' and e.link_id is not null
      and not exists (select 1 from links l where l.id = e.link_id) group by 1 order by 2 desc`, [uid]),
    query(`select ${TOTAIS} ${daCampanha(DE, ATE)}`, [uid]),
    query(`select ${TOTAIS} ${daCampanha(J.DE, J.ATE)}`, [uid]),
    query(`select to_char(e.ts at time zone '${FUSO}', 'YYYY-MM-DD') dia, count(*) filter (where e.tipo = 'view')::int visitas,
      count(*) filter (where e.tipo = 'click')::int cliques, count(*) filter (where e.tipo = 'click' and e.acao = 'pedido')::int cliques_pedido
      ${daCampanha(DE, ATE)} group by 1 order by 1`, [uid]),
    query(`select extract(hour from e.ts at time zone '${FUSO}')::int hora, count(*) filter (where e.tipo = 'view')::int visitas,
      count(*) filter (where e.tipo = 'click' and e.acao = 'pedido')::int cliques_pedido ${daCampanha(DE, ATE)} group by 1 order by 1`, [uid]),
    query(`select coalesce(e.dispositivo, 'sem informação') dispositivo, count(*)::int visitas ${daCampanha(DE, ATE)} and e.tipo = 'view' group by 1 order by 2 desc`, [uid]),
    query(`select distinct on (loja) loja, coalesce(nullif(titulo, ''), nome) nome from links where tipo = 'bloco' and loja is not null and loja <> '' order by loja, ordem`),
  ]);
  const nomeLoja = Object.fromEntries(nomes.rows.map(n => [n.loja, n.nome]));
  const configurado = ga.configurado();
  const erros = {};
  const anotar = nome => e => { erros[nome] = String(e.message).slice(0, 300); return null; };
  let vendas = null, jornada = null, porDia = null;
  if (configurado) {
    [vendas, jornada, porDia] = await Promise.all([
      rga.vendasDe(ga, P, [uid]).catch(anotar('vendas')),
      rga.funil(ga, P, { ids: [uid] }, { entreDominios: process.env.GA4_ENTRE_DOMINIOS === '1' }).catch(anotar('funil')),
      rga.vendasPorDia(ga, P, [uid]).catch(anotar('vendas_por_dia')),
    ]);
    Object.assign(erros, vendas?.erros, jornada?.erros);
  }
  const v = vendas?.vendas, cob = vendas?.cobertura;
  const med = (x, campo, evento = 'purchase') => (!configurado ? SEM_GA : !x ? { estado: 'indisponivel' } : rga.medida(x[campo] ?? 0, cob, evento));
  // O total da campanha é a linha dela no relatório por campanha (com uma campanha só é o mesmo número da consulta sem dimensão,
  // que o GA4 às vezes recusa). Sem linha = nenhuma sessão dela chegou à Tuigo: zero.
  const vazio = { sessoes: 0, carrinho: 0, checkout: 0, compras: 0, receita: 0, compradores: 0 };
  const total = v?.porCampanha ? (v.porCampanha[uid] || vazio) : v?.total;
  // Venda por botão só com evidência: o hub grava o id do botão em utm_term quando a campanha não define termo.
  // Se a campanha define o próprio termo, não há como distinguir os botões: as vendas ficam só no total.
  const semEvidencia = !!c.termo;
  const botoes = botoesDb.rows.map(b => {
    const id = identificar({ id: b.id, acao: b.acao, loja: b.loja, url: b.url, titulo: b.titulo }, { nome: b.bnome, titulo: b.btitulo, loja: b.bloja }, LOJAS);
    const unidade = id.unit_id || '';
    const x = v?.porBotao ? (v.porBotao[`${uid}|${id.button_id}`] || {}) : null;
    const levaALoja = ['pedido', 'promocional'].includes(id.button_type);
    const motivo = semEvidencia ? 'A campanha define utm_term: as vendas ficam só no total da campanha.' : 'Esse botão não leva à loja.';
    const vendaBotao = campo => (!levaALoja || semEvidencia ? { estado: 'indisponivel', motivo } : med(x, campo));
    return { link_id: b.id, button_id: id.button_id, button_type: id.button_type, unidade, unidade_nome: nomeLoja[unidade] || '', ativo: b.ativo, cliques: b.cliques,
      nome: !b.titulo ? (b.bnome || `Link ${b.id}`) : !b.bnome || b.bnome === b.titulo ? b.titulo : `${b.bnome} › ${b.titulo}`, pedidos: vendaBotao('compras'), receita: vendaBotao('receita') };
  }).filter(b => b.cliques > 0 || b.pedidos.valor > 0).concat(orfaos.rows.map(o => ({ link_id: o.link_id, nome: `Link ${o.link_id} (removido)`, removido: true, cliques: o.cliques })));
  // Unidades: cliques do hub (banco) + chegadas, pedidos e receita na Tuigo (GA4, pela página de entrada da loja).
  const cliquesUnidade = {};
  for (const b of botoes) if (b.unidade) cliquesUnidade[b.unidade] = (cliquesUnidade[b.unidade] || 0) + b.cliques;
  const lojasGa = v?.porUnidade ? Object.keys(v.porUnidade).filter(Boolean) : [];
  const unidades = [...new Set([...Object.keys(cliquesUnidade), ...lojasGa])].map(loja => {
    const x = v?.porUnidade ? (v.porUnidade[loja] || vazio) : null;
    return { loja, nome: nomeLoja[loja] || loja, cliques: cliquesUnidade[loja] || 0, chegadas: med(x, 'sessoes', 'page_view'), pedidos: med(x, 'compras'), receita: med(x, 'receita') };
  }).filter(u => u.cliques || u.chegadas.valor || u.pedidos.valor).sort((a, b) => (b.receita.valor || 0) - (a.receita.valor || 0) || b.cliques - a.cliques);
  return {
    campanha: comCurto(c, site), dias, periodo: P, anterior: A, hub: totais.rows[0], hubAnterior: antes.rows[0],
    diario: diario.rows, horas: horas.rows, aparelhos: aparelhos.rows, botoes, unidades,
    vendas: { chegadas: med(total, 'sessoes', 'page_view'), carrinho: med(total, 'carrinho', 'add_to_cart'), pedidos: med(total, 'compras'), receita: med(total, 'receita'), compradores: med(total, 'compradores') },
    vendasDia: configurado ? porDia : null, jornada, erros,
  };
}

async function operar(b, site) {
  if (b.acao === 'criar') return criar(b, site);
  if (b.acao === 'renomear') return mudar({ uid: b.uid, nome: b.nome });
  if (b.acao === 'editar') return mudar(Object.fromEntries(['uid', 'nome', 'descricao', 'tipo', 'grupo'].filter(k => b[k] !== undefined).map(k => [k, b[k]]))); // só o que veio
  if (b.acao === 'arquivar' || b.acao === 'restaurar') return mudar({ uid: b.uid, arquivada: b.acao === 'arquivar' });
  // Vários de uma vez (seleção na lista). Arquivar não apaga nada e o link continua valendo.
  if (b.acao === 'arquivar_varios' || b.acao === 'restaurar_varios') {
    const uids = Array.isArray(b.uids) ? [...new Set(b.uids)] : [];
    if (!uids.length || uids.length > 500 || !uids.every(u => UID.test(u))) return { status: 400, corpo: { erro: 'Seleção inválida.' } };
    const r = await query('update campanhas set arquivada = $1 where uid = any($2::text[])', [b.acao === 'arquivar_varios', uids]);
    return { status: 200, corpo: { alterados: r.rowCount } };
  }
  if (b.acao === 'agrupar_varios') { // grupo vazio = tira do grupo
    const uids = Array.isArray(b.uids) ? [...new Set(b.uids)] : [];
    if (!uids.length || uids.length > 500 || !uids.every(u => UID.test(u))) return { status: 400, corpo: { erro: 'Seleção inválida.' } };
    const r = await query('update campanhas set grupo = $1 where uid = any($2::text[])', [grupoDe(b.grupo), uids]);
    return { status: 200, corpo: { alterados: r.rowCount } };
  }
  return { status: 400, corpo: { erro: 'Ação desconhecida.' } };
}

module.exports = { CODIGO, operar, listar, todas, detalhe, idsEmFoco, linkDaCampanha, UID };
