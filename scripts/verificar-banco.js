// Confere como o banco de PRODUÇÃO está protegido. Só lê; não imprime senha, usuário nem endereço.
// Uso (PowerShell):  $env:DATABASE_URL = "cole-a-url-aqui"; node scripts/verificar-banco.js
const { Client } = require('pg');
const url = process.env.DATABASE_URL;
if (!url) { console.error('Defina DATABASE_URL antes (veja o comando no topo do arquivo).'); process.exit(1); }

const semParametros = (() => { const u = new URL(url); u.search = ''; return u.href; })(); // o teste escolhe o TLS sozinho; ignora sslmode/channel_binding da URL
const tentar = async ssl => {
  const c = new Client({ connectionString: semParametros, ssl, connectionTimeoutMillis: 8000 });
  try {
    await c.connect();
    const sock = c.connection.stream; // o que vale: o trecho entre ESTE computador e o banco (pg_stat_ssl, atrás de um pooler como o da Neon, mostra outro trecho)
    const v = await c.query('show server_version');
    await c.end();
    return { ok: true, tls: !!sock.encrypted, versaoTls: sock.getProtocol?.(), servidor: v.rows[0].server_version };
  } catch (e) { await c.end().catch(() => {}); return { ok: false, erro: e.code || e.message.split('\n')[0].slice(0, 80) }; }
};

(async () => {
  const comTls = await tentar({ rejectUnauthorized: false });
  const semTls = await tentar(false);
  console.log('Conexão COM TLS   :', comTls.ok ? `aceita (TLS ativo: ${comTls.tls}${comTls.versaoTls ? ', ' + comTls.versaoTls : ''}; Postgres ${comTls.servidor})` : `recusada (${comTls.erro})`);
  console.log('Conexão SEM TLS   :', semTls.ok ? `ACEITA (TLS ativo: ${semTls.tls})` : `recusada (${semTls.erro})`);
  console.log('');
  if (!comTls.ok && !semTls.ok) console.log('Resultado: não consegui conectar daqui. A porta pode estar fechada para a internet (bom) ou a URL está errada.');
  else if (!comTls.ok) console.log('Resultado: PROBLEMA. O servidor não oferece TLS: os dados trafegam abertos. Precisa ligar SSL ou trocar de banco.');
  else if (!comTls.tls) console.log('Resultado: a conexão foi aceita, mas NÃO está criptografada.');
  else if (semTls.ok && semTls.tls !== true) console.log('Resultado: o servidor oferece TLS, mas também aceita conexão sem TLS. Dá para usar TLS (DATABASE_SSL=1); o ideal é exigir.');
  else console.log('Resultado: TLS obrigatório. Bom.');
})();
