// Google Analytics 4 (Data API) do site de pedidos, com a conta de serviço.
// Mesmas variáveis do /insights na Vercel: GOOGLE_SA_EMAIL, GOOGLE_SA_KEY, GA4_PROPERTY_ID.
// ponytail: o token repete o de api/insights.js; juntar quando o /insights virar uma aba do admin.
const crypto = require('crypto');

const env = process.env;
let guardado; // o token vale 1 h; reaproveita enquanto a função estiver quente

const configurado = () => !!(env.GOOGLE_SA_EMAIL && env.GOOGLE_SA_KEY && env.GA4_PROPERTY_ID);

async function token() {
  if (guardado && guardado.ate > Date.now()) return guardado.valor;
  const b64url = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const agora = Math.floor(Date.now() / 1000);
  const corpo = `${b64url({ alg: 'RS256', typ: 'JWT' })}.${b64url({
    iss: env.GOOGLE_SA_EMAIL,
    aud: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/analytics.readonly',
    iat: agora,
    exp: agora + 3600,
  })}`;
  const assinatura = crypto.sign('RSA-SHA256', Buffer.from(corpo), env.GOOGLE_SA_KEY.replace(/\\n/g, '\n')).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${corpo}.${assinatura}` }),
  });
  if (!r.ok) throw new Error(`Google token: ${r.status} ${await r.text()}`);
  guardado = { valor: (await r.json()).access_token, ate: Date.now() + 50 * 60e3 };
  return guardado.valor;
}

async function chamar(versao, metodo, corpo) {
  const r = await fetch(`https://analyticsdata.googleapis.com/${versao}/properties/${env.GA4_PROPERTY_ID}:${metodo}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await token()}`, 'content-type': 'application/json' },
    body: JSON.stringify(corpo),
  });
  if (!r.ok) throw new Error(`GA4: ${r.status} ${await r.text()}`);
  return r.json();
}

// Guarda cada resposta no banco: período que termina até anteontem (dados já fechados no GA4) por 24 h; com ontem ou hoje, 15 min.
// Se o banco falhar, segue direto para o GA4. Erros nunca são guardados.
const FECHADO_ATE = () => new Date(Date.now() - 2 * 864e5).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const validade = corpo => ((corpo.dateRanges || []).every(r => /^\d{4}-\d{2}-\d{2}$/.test(r.endDate) && r.endDate <= FECHADO_ATE()) ? '24 hours' : '15 minutes');
async function comCache(versao, metodo, corpo) {
  const { query } = require('./db.js'); // aqui dentro: quem só usa o GA4 não precisa do banco
  const chave = crypto.createHash('sha256').update(`${env.GA4_PROPERTY_ID}|${metodo}|${JSON.stringify(corpo)}`).digest('hex');
  const salvo = await query('select valor from cache_ga where chave = $1 and expira > now()', [chave]).catch(() => null);
  if (salvo?.rowCount) return salvo.rows[0].valor;
  const valor = await chamar(versao, metodo, corpo);
  await query(`with velhos as (delete from cache_ga where expira < now())
    insert into cache_ga values ($1, $2, now() + $3::interval) on conflict (chave) do update set valor = excluded.valor, expira = excluded.expira`,
  [chave, valor, validade(corpo)]).catch(e => console.error('cache_ga', e.message));
  return valor;
}

const relatorio = corpo => comCache('v1beta', 'runReport', corpo);
// Funil por sequência de eventos do mesmo usuário (API alfa do GA4: o formato pode mudar).
const funil = corpo => comCache('v1alpha', 'runFunnelReport', corpo);

module.exports = { configurado, relatorio, funil };
