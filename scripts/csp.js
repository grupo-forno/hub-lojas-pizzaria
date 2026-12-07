// Gera a Content-Security-Policy da página pública no vercel.json com o hash de cada <script>/<style> escrito dentro do index.html.
// Rode `node scripts/csp.js` depois de mexer num script ou estilo do index.html; `--check` só confere (o npm test usa).
// O /admin tem a sua própria política, com um código novo a cada acesso (api/admin.js).
const fs = require('fs'), crypto = require('crypto'), path = require('path');
const raiz = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(raiz, 'index.html'), 'utf8');
const hashes = tag => [...html.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map(m => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);
if (!hashes('script').length || !hashes('style').length) throw new Error('Nenhum <script>/<style> inline encontrado no index.html: confira o gerador.');
const politica = [
  "default-src 'self'",
  `script-src 'self' ${hashes('script').join(' ')} https://www.googletagmanager.com`,
  `style-src 'self' ${hashes('style').join(' ')} https://fonts.googleapis.com`,
  "font-src https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "connect-src 'self' https://apps-n8n.2csesu.easypanel.host https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com",
  "frame-ancestors 'self'", "base-uri 'self'", "form-action 'none'", "object-src 'none'", 'upgrade-insecure-requests',
].join('; ');
const arq = path.join(raiz, 'vercel.json');
const v = JSON.parse(fs.readFileSync(arq, 'utf8'));
v.headers = (v.headers || []).filter(h => !['/', '/index.html'].includes(h.source) && h.source !== '/admin');
v.headers.push({ source: '/', headers: [{ key: 'Content-Security-Policy', value: politica }] }, { source: '/index.html', headers: [{ key: 'Content-Security-Policy', value: politica }] });
const novo = JSON.stringify(v, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (fs.readFileSync(arq, 'utf8') !== novo) { console.error('A política de segurança do vercel.json está desatualizada: rode node scripts/csp.js'); process.exit(1); }
  console.log('csp ok');
} else { fs.writeFileSync(arq, novo); console.log('vercel.json atualizado'); }
