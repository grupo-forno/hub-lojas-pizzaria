// Registra visita, abertura de unidade e clique. Sem cookie, sem IP, sem identificar pessoa.
const { query } = require('./_lib/db.js');

const TIPOS = ['view', 'abrir', 'click'];
const texto = s => (typeof s === 'string' && /^[\w.-]{1,60}$/.test(s) ? s : null);
const BOT = /bot|crawl|spider|preview|facebookexternalhit|slurp|headless/i;
// Só o tipo de aparelho (deduzido do navegador); nada que identifique a pessoa.
const aparelho = ua => (/ipad|tablet/i.test(ua) ? 'tablet' : /mobi|android|iphone/i.test(ua) ? 'celular' : 'computador');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).end();
  if (BOT.test(req.headers['user-agent'] || '')) return res.status(204).end(); // prévia de link não é visita
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = null; } } // sendBeacon manda texto
  if (!b || !TIPOS.includes(b.tipo)) return res.status(400).end();
  const linkId = Number.isInteger(b.link_id) && b.link_id > 0 ? b.link_id : null;
  try {
    // Sem utm_id (link antigo): fica com a campanha de mesma origem/meio/campanha, se for uma só (variações por público dividem os três).
    await query(
      `with c as (select min(uid) uid from campanhas where $9::text is null and origem = $5 and meio = $6 and campanha = $7 having count(*) = 1)
      insert into eventos (tipo, link_id, loja, acao, origem, meio, campanha, dispositivo, campanha_id, campanha_por_nome)
      values ($1, $2, $3, $4, $5, $6, $7, $8, coalesce($9, (select uid from c)), exists (select 1 from c))`,
      [b.tipo, linkId, texto(b.loja), texto(b.acao), texto(b.origem), texto(b.meio), texto(b.campanha), aparelho(req.headers['user-agent'] || ''), texto(b.utm_id)],
    );
    res.status(204).end();
  } catch (e) {
    console.error('evento', e.message);
    res.status(204).end(); // quem navega não precisa saber que o registro falhou
  }
};
