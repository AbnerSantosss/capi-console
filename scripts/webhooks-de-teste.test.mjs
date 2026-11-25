#!/usr/bin/env node
/**
 * Seção "Webhooks da plataforma" da aba Teste (pedido do dono, 25/11/2026) e a
 * rota que ela chama, `POST /api/testar-webhook`.
 *
 * O que este arquivo segura:
 *   (a) o payload de cada cenário tem as MESMAS chaves do webhook real
 *       (USER_CREATED sem prefixo; depósitos com user_* e tracker de 23 chaves);
 *   (b) cada cenário chega à Meta com o NOME que a regra dá (CompleteRegistration,
 *       InitiateCheckout, Purchase + FirstPurchase, FirstPurchase, SecondPurchase),
 *       sempre com `test_event_code`;
 *   (c) o FirstPurchase do DEPOSIT_FTD tem o MESMO event_id do extra do
 *       1º DEPOSIT_PAYMENT (a Meta deduplica os dois, como no real);
 *   (d) sem código TEST é 400 e nada sai; jogador alterado é 400 e nada sai;
 *       cenário desconhecido é 400; sem sessão é 401; Pixel de fora é 404;
 *   (e) regra em "ignorar" devolve aviso e nada sai;
 *   (f) nada vai para logs/ (dedup, histórico, caixa de entrada).
 *
 * 🔴 Nenhuma rede: `fetch` falso antes de qualquer import de src/, só a Graph
 * API é respondida (200 falso). Tokens e Pixels falsos, diretório temporário.
 *
 * Roda SEM `--conditions=react-server` (carrega um route.ts).
 *
 * Uso: npm run test:webhooks-de-teste
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const GRAPH = /^https:\/\/graph\.facebook\.com\/[^/]+\/([^/]+)\/events$/;
const chamadas = [];
const recusadas = [];
const fetchFalso = async (entrada, init) => {
  const url =
    typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : String(entrada?.url ?? '');
  if (!GRAPH.test(url)) {
    recusadas.push(url);
    throw new Error('rede bloqueada pelo teste');
  }
  let corpo = null;
  try {
    corpo = JSON.parse(typeof init?.body === 'string' ? init.body : 'null');
  } catch {
    corpo = null;
  }
  if (corpo && typeof corpo === 'object') delete corpo.access_token;
  chamadas.push({ url, corpo });
  return new Response(JSON.stringify({ events_received: 1, fbtrace_id: 'falso-local' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
};
globalThis.fetch = fetchFalso;

process.env.CONSOLE_USER = 'admin';
process.env.CONSOLE_PASSWORD = 'senha-super-segura-com-mais-de-12-chars';
process.env.SESSION_SECRET = 'segredo-de-sessao-muito-seguro-com-mais-de-32-caracteres-para-teste';
delete process.env.ACCESS_TOKEN;
delete process.env.PIXEL_ID;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'capi-webhooks-teste-'));
fs.mkdirSync(path.join(tmp, 'config'), { recursive: true });
fs.mkdirSync(path.join(tmp, 'logs'), { recursive: true });
const raizAnterior = process.cwd();
process.chdir(tmp);

const PIXEL_A = '333333333333333';
fs.writeFileSync(
  path.join(tmp, 'config', 'marcas.json'),
  JSON.stringify([
    { id: 'default', nome: 'Dono (falso)', pixelId: '111111111111111', accessToken: 'token-falso-do-dono', testCode: 'TEST00000' },
    { id: 'pixel_a', nome: 'A (falso)', pixelId: PIXEL_A, accessToken: 'token-falso-da-a', testCode: 'TEST11111', empresaId: 'emp_a' },
  ]),
  'utf8'
);

const { NextRequest } = await import('next/server.js');
const { assinarSessao, COOKIE_SESSAO } = await import(new URL('../src/lib/sessao.ts', import.meta.url).href);
const registro = await import(new URL('../src/lib/empresas.ts', import.meta.url).href);
const cfgStore = await import(new URL('../src/lib/config-store.ts', import.meta.url).href);
const rota = await import(new URL('../src/app/api/testar-webhook/route.ts', import.meta.url).href);
const wh = await import(new URL('../src/lib/webhooks-de-teste.ts', import.meta.url).href);

let falhas = 0;
const ok = (cond, texto, detalhe = '') => {
  console.log(`  ${cond ? 'OK  ' : 'FALHA'}  ${texto}${detalhe ? '  ' + detalhe : ''}`);
  if (!cond) falhas++;
};
function encerrar(codigo) {
  process.chdir(raizAnterior);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  process.exit(codigo);
}
if (globalThis.fetch !== fetchFalso) {
  console.error('  FALHA  o fetch falso foi trocado: o teste para antes de qualquer envio.');
  encerrar(1);
}

/* ---------------- (a) formato do payload ---------------- */
console.log('\n  (a) formato do payload');
const agora = Date.now();
const j = wh.gerarJogadorDeTeste(agora);
ok(wh.jogadorDeTesteValido(j), 'jogador gerado passa na conferência');
ok(j.email.endsWith('@example.com'), 'e-mail de teste é @example.com');
ok(!wh.jogadorDeTesteValido({ ...j, email: 'cliente@gmail.com' }), 'jogador com e-mail real é recusado');
ok(!wh.jogadorDeTesteValido({ ...j, depositoDois: j.depositoUm + 7 }), 'jogador com depósitos fora de ordem é recusado');

const CHAVES_DO_TRACKER = 23;
const pUser = wh.payloadDoCenario('USER_CREATED', j, { agora });
ok(pUser.event === 'USER_CREATED', 'USER_CREATED: event');
ok(
  typeof pUser.email === 'string' && typeof pUser.name === 'string' && !('user_email' in pUser),
  'USER_CREATED: email e name sem prefixo (como o real)'
);
ok(pUser.tracker && Object.keys(pUser.tracker).length === 23, 'USER_CREATED: tracker com 23 chaves');
for (const c of ['DEPOSIT_CREATED', 'DEPOSIT_PAYMENT_1', 'DEPOSIT_PAYMENT_2', 'DEPOSIT_FTD', 'DEPOSIT_STD']) {
  const p = wh.payloadDoCenario(c, j, { agora });
  const d = p;
  ok(p.event === wh.DESCRICAO_DO_CENARIO[c].evento, `${c}: event = ${p.event}`);
  ok(typeof d.user_email === 'string' && !('email' in d), `${c}: campos com prefixo user_ (como o real)`);
  ok(
    d.tracker && Object.keys(d.tracker).length === CHAVES_DO_TRACKER,
    `${c}: tracker com ${CHAVES_DO_TRACKER} chaves`,
    `(${Object.keys(d.tracker ?? {}).length})`
  );
}
const chavesDe = (c) => Object.keys(wh.payloadDoCenario(c, j, { agora })).sort().join(',');
ok(chavesDe('DEPOSIT_PAYMENT_1') === chavesDe('DEPOSIT_FTD'), 'FTD tem as mesmas chaves do PAYMENT');
ok(chavesDe('DEPOSIT_PAYMENT_1') === chavesDe('DEPOSIT_STD'), 'STD tem as mesmas chaves do PAYMENT');

/* ---------------- Montagem: empresa A com as regras do Duelo ---------------- */
await registro.salvarEmpresa({ id: 'emp_a', nome: 'Empresa A' });
await cfgStore.criarIntegracoesDaEmpresa({ id: 'emp_a', slug: 'empresa-a' });
const regra = (id, eventoOrigem, eventoMeta, extra = {}) => ({
  id,
  eventoOrigem,
  eventoMeta,
  marcas: ['pixel_a'],
  modo: 'auto',
  ativo: true,
  ...extra,
});
await cfgStore.atualizarIntegracoes((cfg) => {
  cfg.regras = [
    regra('r1', 'USER_CREATED', 'CompleteRegistration'),
    regra('r2', 'DEPOSIT_CREATED', 'InitiateCheckout'),
    regra('r3', 'DEPOSIT_PAYMENT', 'Purchase', { eventoNoPrimeiroDeposito: 'FirstPurchase' }),
    regra('r4', 'DEPOSIT_FTD', 'FirstPurchase'),
    regra('r5', 'DEPOSIT_STD', 'SecondPurchase'),
  ];
}, 'emp_a');

const COOKIE = `${COOKIE_SESSAO}=${assinarSessao('admin', 12)}`;
async function testar(corpo, { sessao = true } = {}) {
  const headers = {
    'content-type': 'application/json',
    'x-empresa-id': 'emp_a',
    'user-agent': 'Mozilla/5.0 (teste)',
  };
  if (sessao) headers.cookie = COOKIE;
  const logOriginal = console.log;
  console.log = (...a) => {
    if (!String(a[0]).startsWith('[TESTE-WEBHOOK]')) logOriginal(...a);
  };
  try {
    const res = await rota.POST(
      new NextRequest('http://localhost:3333/api/testar-webhook', {
        method: 'POST',
        headers,
        body: JSON.stringify(corpo),
      })
    );
    return { status: res.status, corpo: await res.json().catch(() => null) };
  } finally {
    console.log = logOriginal;
  }
}
async function contando(fn) {
  const antes = chamadas.length;
  const r = await fn();
  return { r, novas: chamadas.slice(antes) };
}

/* ---------------- (d) recusas ---------------- */
console.log('\n  (d) recusas');
{
  const { r, novas } = await contando(() =>
    testar({ cenario: 'USER_CREATED', brandId: 'pixel_a', testEventCode: 'TEST1' }, { sessao: false })
  );
  ok(r.status === 401 && novas.length === 0, 'sem sessão → 401 e nada sai', `status=${r.status}`);
}
{
  const { r, novas } = await contando(() =>
    testar({ cenario: 'USER_CREATED', brandId: 'pixel_a', testEventCode: 'ABC123' })
  );
  ok(r.status === 400 && novas.length === 0, 'código que não é TEST → 400 e nada sai', `status=${r.status}`);
}
{
  const { r, novas } = await contando(() => testar({ cenario: 'NADA', brandId: 'pixel_a', testEventCode: 'TEST1' }));
  ok(r.status === 400 && novas.length === 0, 'cenário desconhecido → 400', `status=${r.status}`);
}
{
  const { r, novas } = await contando(() =>
    testar({
      cenario: 'USER_CREATED',
      brandId: 'pixel_a',
      testEventCode: 'TEST1',
      jogador: { ...j, email: 'real@gmail.com' },
    })
  );
  ok(r.status === 400 && novas.length === 0, 'jogador alterado → 400 e nada sai', `status=${r.status}`);
}
{
  const { r, novas } = await contando(() =>
    testar({ cenario: 'USER_CREATED', brandId: 'pixel_x', testEventCode: 'TEST1' })
  );
  ok(r.status === 404 && novas.length === 0, 'Pixel de fora → 404', `status=${r.status}`);
}

/* ---------------- (b)(c) a sequência da tela ---------------- */
console.log('\n  (b)(c) a sequência da tela, nome da regra e test_event_code');
const ESPERADO = {
  USER_CREATED: ['CompleteRegistration'],
  DEPOSIT_CREATED: ['InitiateCheckout'],
  DEPOSIT_PAYMENT_1: ['Purchase', 'FirstPurchase'],
  DEPOSIT_PAYMENT_2: ['Purchase'],
  DEPOSIT_FTD: ['FirstPurchase'],
  DEPOSIT_STD: ['SecondPurchase'],
};
const idsDe = {};
for (const c of wh.CENARIOS_DE_WEBHOOK) {
  const { r, novas } = await contando(() =>
    testar({ cenario: c, brandId: 'pixel_a', testEventCode: 'TEST98765', jogador: j })
  );
  const eventos = r.corpo?.eventos ?? [];
  const nomes = eventos.map((e) => e.evento);
  ok(
    r.status === 200 && r.corpo?.ok === true,
    `${c}: aceito`,
    `status=${r.status} ${r.corpo?.aviso ?? r.corpo?.erro ?? eventos.map((e) => e.erro).filter(Boolean).join(' | ')}`
  );
  ok(nomes.join(',') === ESPERADO[c].join(','), `${c}: chega como ${ESPERADO[c].join(' + ')}`, `[${nomes.join(', ')}]`);
  ok(novas.length === ESPERADO[c].length, `${c}: ${ESPERADO[c].length} chamada(s) à Graph`, `(${novas.length})`);
  ok(novas.every((n) => n.corpo?.test_event_code === 'TEST98765'), `${c}: toda chamada leva test_event_code`);
  ok(novas.every((n) => GRAPH.exec(n.url)?.[1] === PIXEL_A), `${c}: vai para o Pixel escolhido`);
  ok(
    novas.every((n, i) => n.corpo?.data?.[0]?.event_name === ESPERADO[c][i]),
    `${c}: event_name no corpo enviado à Meta`
  );
  idsDe[c] = eventos.map((e) => e.eventId);
}
const extraDoPagamento = idsDe.DEPOSIT_PAYMENT_1?.[1];
ok(
  Boolean(extraDoPagamento) && extraDoPagamento === idsDe.DEPOSIT_FTD?.[0],
  'FTD e o extra do 1º pagamento têm o mesmo event_id (dedup na Meta)',
  `${extraDoPagamento} / ${idsDe.DEPOSIT_FTD?.[0]}`
);
ok(idsDe.DEPOSIT_PAYMENT_1?.[0] !== idsDe.DEPOSIT_PAYMENT_2?.[0], 'os dois pagamentos têm event_id diferente');

/* ---------------- (e) regra em ignorar ---------------- */
console.log('\n  (e) regra em ignorar');
await cfgStore.atualizarIntegracoes((cfg) => {
  cfg.regras = cfg.regras.map((r) => (r.eventoOrigem === 'DEPOSIT_STD' ? { ...r, modo: 'ignorar' } : r));
}, 'emp_a');
{
  const { r, novas } = await contando(() =>
    testar({ cenario: 'DEPOSIT_STD', brandId: 'pixel_a', testEventCode: 'TEST98765', jogador: j })
  );
  ok(
    r.status === 200 && r.corpo?.eventos?.length === 0 && Boolean(r.corpo?.aviso),
    'regra em ignorar → aviso, nenhum evento',
    r.corpo?.aviso ?? ''
  );
  ok(novas.length === 0, 'regra em ignorar → nada sai');
}

/* ---------------- (f) nada no histórico ---------------- */
console.log('\n  (f) nada no histórico nem rede fora da Graph');
const emLogs = fs.readdirSync(path.join(tmp, 'logs'));
ok(emLogs.length === 0, 'logs/ continua vazia', `[${emLogs.join(', ')}]`);
ok(recusadas.length === 0, 'nenhuma chamada fora da Graph API', `[${recusadas.join(', ')}]`);

console.log(falhas ? `\n  ${falhas} falha(s)\n` : '\n  tudo certo\n');
encerrar(falhas ? 1 : 0);
