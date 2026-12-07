// Dias do painel: sempre inteiros e no horário de São Paulo.
const FUSO = 'America/Sao_Paulo';
// Início do dia (no fuso do painel) de k dias atrás: período de N dias = hoje + N-1 dias anteriores.
const inicio = k => `((date_trunc('day', now() at time zone '${FUSO}') - interval '${Number(k)} days') at time zone '${FUSO}')`;
// Janela do painel: número de dias (até agora) ou { de, ate } em AAAA-MM-DD, ambos inclusive (um dia só: de = ate).
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const meiaNoite = d => { if (!ISO.test(d)) throw new Error('data inválida'); return `(timestamp '${d}' at time zone '${FUSO}')`; };
const janela = p => (typeof p === 'object' ? { DE: meiaNoite(p.de), ATE: `(${meiaNoite(p.ate)} + interval '1 day')` } : { DE: inicio(p - 1), ATE: 'now()' });

// Datas do período (campanhas): N dias = hoje e os N-1 anteriores; o anterior tem o mesmo tamanho e termina na véspera do início.
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: FUSO });
const somarDias = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const tamanho = ({ de, ate }) => Math.round((Date.parse(ate) - Date.parse(de)) / 864e5) + 1;
const datas = p => (typeof p === 'object' ? { de: p.de, ate: p.ate } : { de: somarDias(hoje(), -(p - 1)), ate: hoje() });
const anterior = p => { const d = datas(p); return { de: somarDias(d.de, -tamanho(d)), ate: somarDias(d.de, -1) }; };

module.exports = { FUSO, inicio, janela, ISO, hoje, somarDias, tamanho, datas, anterior };
