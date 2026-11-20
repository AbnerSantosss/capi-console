/**
 * Testador de webhook do Polen Track: um "Postman" local, só para esta casa.
 *
 *   npm run testar-webhook        → abre em http://127.0.0.1:4545
 *
 * Para que serve: mandar à URL de entrada de uma empresa um payload igual ao
 * das plataformas (Globaltech, xWinner, checkout B) e ver como o console lê —
 * valor, moeda, evento — sem esperar uma venda de verdade.
 *
 * 🔴 Regra do projeto: nunca disparar evento fictício para a Meta. Duas travas
 * garantem isso, e as duas ficam AQUI, no servidor, não na página (a página
 * pode ser editada no navegador; este arquivo não):
 *
 *  1. todo campo de e-mail do corpo vira `teste-webhook+<hora>@example.com`,
 *     que o console marca como teste na chegada — item de teste é ignorado
 *     pelo disparo e fica fora das porcentagens;
 *  2. antes de enviar, o corpo passa pelo MESMO parser do console
 *     (`src/lib/parser.ts`) e, se ele não sair marcado como teste
 *     (`ehTesteInterno`), o envio é recusado.
 *
 * 🔴 Segredo: a URL de entrada carrega o segredo da empresa. Ela fica só em
 * `testar-webhook/alvos.local` (fora do git pelo `*.local` e fora do pacote da
 * VPS pelo `--exclude='*.local'`), nunca é impressa no terminal nem devolvida
 * inteira para a página — a página só vê o endereço mascarado.
 */
import http from 'node:http';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { parseWebhook, ehTesteInterno } from '../src/lib/parser.ts';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const EXEMPLOS = path.join(AQUI, '..', 'scripts', 'exemplos');
const ARQ_ALVOS = path.join(AQUI, 'alvos.local');
const PORTA = Number(process.env.PORTA_TESTADOR || 4545);
const HISTORICO_MAX = 40;

/** Envios desta sessão do testador. Só em memória: some quando o servidor para. */
const historico = [];

/* ------------------------------------------------------------------ */
/* Alvos (URLs de entrada) — o segredo nunca sai daqui inteiro         */
/* ------------------------------------------------------------------ */

async function lerAlvos() {
  if (!existsSync(ARQ_ALVOS)) return [];
  try {
    const j = JSON.parse(await readFile(ARQ_ALVOS, 'utf8'));
    return Array.isArray(j) ? j : [];
  } catch {
    return [];
  }
}

async function gravarAlvos(lista) {
  await writeFile(ARQ_ALVOS, JSON.stringify(lista, null, 2), { encoding: 'utf8', mode: 0o600 });
}

/** `https://host/api/webhook/in/duelo/abcd…wxyz` → segredo trocado por bolinhas e os 4 últimos. */
function mascarar(url) {
  try {
    const u = new URL(url);
    const partes = u.pathname.split('/').map((p) =>
      p.length >= 16 ? `••••${p.slice(-4)}` : p
    );
    return `${u.origin}${partes.join('/')}${u.search ? '?…' : ''}`;
  } catch {
    return '(endereço inválido)';
  }
}

function paraPagina(alvo) {
  return { id: alvo.id, nome: alvo.nome, endereco: mascarar(alvo.url) };
}

function urlAceitavel(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'use um endereço http ou https';
    if (!u.pathname.includes('/api/webhook/in')) {
      return 'o endereço tem de ser a URL de entrada do Polen Track (…/api/webhook/in/…)';
    }
    return null;
  } catch {
    return 'não é um endereço válido';
  }
}

/* ------------------------------------------------------------------ */
/* Preparação do corpo (as travas de teste moram aqui)                 */
/* ------------------------------------------------------------------ */

const CHAVES_DE_ID = new Set([
  'deposit_id', 'event_id', 'eventId', 'order_id', 'orderId', 'purchase_id',
  'paymentId', 'sessionId', 'gateway_transaction_id', 'transaction_id', 'id',
]);
const CHAVES_DE_DATA = new Set(['created_at', 'paid_at', 'approved_at', 'occurredAt', 'updated_at']);

function idNovo(antigo, n) {
  if (typeof antigo === 'number') return 900000000 + (Date.now() % 100000000) + n;
  if (typeof antigo !== 'string' || !antigo) return antigo;
  // Mantém o prefixo que a plataforma usa (evt_preview_, b_, pay_…): o
  // `evt_preview` é, ele mesmo, uma das marcas de teste do console.
  const prefixo = antigo.match(/^[A-Za-z_]+?_(?:preview_)?/)?.[0] ?? 'teste-';
  return `${prefixo}${Date.now()}${n}`;
}

/**
 * Devolve uma CÓPIA do corpo com o e-mail de teste em todo campo de e-mail
 * e, se pedido, ids novos (o console deduplica pelo id) e datas de agora.
 */
function prepararCorpo(corpo, { emailDeTeste, idsNovos, datasAgora }) {
  let n = 0;
  let emails = 0;
  const agora = new Date().toISOString();
  const andar = (v) => {
    if (Array.isArray(v)) return v.map(andar);
    if (!v || typeof v !== 'object') return v;
    const saida = {};
    for (const [k, valor] of Object.entries(v)) {
      if (/e-?mail$/i.test(k) && (typeof valor === 'string' || valor === null)) {
        saida[k] = emailDeTeste;
        emails++;
      } else if (idsNovos && CHAVES_DE_ID.has(k) && valor !== null && typeof valor !== 'object') {
        saida[k] = idNovo(valor, n++);
      } else if (datasAgora && CHAVES_DE_DATA.has(k) && typeof valor === 'string') {
        saida[k] = agora;
      } else {
        saida[k] = andar(valor);
      }
    }
    return saida;
  };
  const pronto = andar(corpo);
  // Corpo sem nenhum campo de e-mail: põe um na raiz, que é onde o parser
  // procura no formato plano (`user_email`) e no genérico (`email`).
  if (emails === 0 && pronto && typeof pronto === 'object' && !Array.isArray(pronto)) {
    pronto.user_email = emailDeTeste;
    pronto.email = emailDeTeste;
  }
  return pronto;
}

/** Como o console vai ler este corpo. Sem a configuração da empresa: o "$" aparece como não reconhecido. */
function previa(corpo) {
  try {
    const r = parseWebhook(JSON.stringify(corpo));
    const f = r.fields;
    return {
      ok: true,
      evento: r.eventoOrigem ?? null,
      eventoMeta: r.eventName ?? null,
      classificacao: r.classificacao ?? null,
      valor: f.value ?? null,
      moeda: f.currency ?? null,
      moedaNaoReconhecida: Boolean(r.moedaNaoReconhecida),
      email: f.email ?? null,
      pedido: f.orderId ?? null,
      ehTeste: ehTesteInterno(f, typeof f.eventId === 'string' ? f.eventId : undefined),
      preenchidos: r.preenchidos ?? [],
    };
  } catch (e) {
    return { ok: false, erro: `o parser do console não leu este corpo: ${e.message}` };
  }
}

/* ------------------------------------------------------------------ */
/* HTTP                                                                */
/* ------------------------------------------------------------------ */

function responder(res, status, corpo) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(corpo));
}

async function lerCorpo(req) {
  const partes = [];
  let tamanho = 0;
  for await (const p of req) {
    tamanho += p.length;
    if (tamanho > 1_000_000) throw new Error('corpo acima de 1 MB');
    partes.push(p);
  }
  const texto = Buffer.concat(partes).toString('utf8');
  return texto ? JSON.parse(texto) : {};
}

async function listarExemplos() {
  const arquivos = (await readdir(EXEMPLOS)).filter((a) => a.endsWith('.json')).sort();
  const lista = [];
  for (const a of arquivos) {
    try {
      const corpo = JSON.parse(await readFile(path.join(EXEMPLOS, a), 'utf8'));
      const plataforma = a.startsWith('G-') ? 'Globaltech' : a.startsWith('A-') ? 'xWinner' : a.startsWith('B-') ? 'Checkout B' : 'Outro';
      lista.push({ arquivo: a, nome: a.replace(/^[A-Z]-/, '').replace(/\.json$/, ''), plataforma, corpo });
    } catch {
      /* exemplo com JSON quebrado fica de fora */
    }
  }
  return lista;
}

async function enviar(dados) {
  const alvos = await lerAlvos();
  const alvo = alvos.find((a) => a.id === dados.alvoId);
  if (!alvo) return { status: 400, corpo: { erro: 'Escolha para onde enviar (ou cadastre um endereço).' } };
  if (!dados.corpo || typeof dados.corpo !== 'object') {
    return { status: 400, corpo: { erro: 'O corpo precisa ser um objeto JSON.' } };
  }

  const emailDeTeste = `teste-webhook+${Date.now()}@example.com`;
  const pronto = prepararCorpo(dados.corpo, {
    emailDeTeste,
    idsNovos: dados.idsNovos !== false,
    datasAgora: dados.datasAgora !== false,
  });
  const leitura = previa(pronto);

  // Trava 2: o mesmo parser do console tem de ver um teste. Se não vir, não sai.
  if (!leitura.ok || !leitura.ehTeste) {
    return {
      status: 422,
      corpo: {
        erro:
          'Envio recusado: o console não marcaria este corpo como teste, e ele poderia ir para a Meta. ' +
          'Confira se o e-mail está num campo que a plataforma usa (user_email, lead.email, data.buyer.email).',
        previa: leitura,
        corpoEnviado: pronto,
      },
    };
  }

  const inicio = Date.now();
  let resposta;
  try {
    const r = await fetch(alvo.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'polen-testador-webhook/1' },
      body: JSON.stringify(pronto),
      signal: AbortSignal.timeout(15_000),
    });
    const texto = await r.text();
    let json = null;
    try {
      json = JSON.parse(texto);
    } catch {
      /* resposta que não é JSON fica como texto */
    }
    resposta = {
      status: r.status,
      statusTexto: r.statusText,
      ms: Date.now() - inicio,
      tipo: r.headers.get('content-type'),
      corpo: json ?? texto.slice(0, 4000),
    };
  } catch (e) {
    resposta = {
      status: 0,
      statusTexto: e.name === 'TimeoutError' ? 'sem resposta em 15 s' : 'falha de rede',
      ms: Date.now() - inicio,
      corpo: String(e.message || e),
    };
  }

  const registro = {
    id: randomUUID(),
    quando: new Date().toISOString(),
    alvo: alvo.nome,
    endereco: mascarar(alvo.url),
    exemplo: dados.exemplo ?? null,
    previa: leitura,
    corpoEnviado: pronto,
    resposta,
  };
  historico.unshift(registro);
  historico.length = Math.min(historico.length, HISTORICO_MAX);
  // Terminal: só o essencial, nunca a URL.
  console.log(`[enviado] ${registro.exemplo ?? 'corpo livre'} → ${alvo.nome}: ${resposta.status} em ${resposta.ms} ms`);
  return { status: 200, corpo: registro };
}

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const html = await readFile(path.join(AQUI, 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(html);
    }
    if (req.method === 'GET' && url.pathname === '/api/exemplos') return responder(res, 200, await listarExemplos());
    if (req.method === 'GET' && url.pathname === '/api/alvos') return responder(res, 200, (await lerAlvos()).map(paraPagina));
    if (req.method === 'GET' && url.pathname === '/api/historico') return responder(res, 200, historico);

    if (req.method === 'POST' && url.pathname === '/api/alvos') {
      const { nome, url: endereco } = await lerCorpo(req);
      const problema = urlAceitavel(String(endereco || '').trim());
      if (problema) return responder(res, 400, { erro: `Endereço não aceito: ${problema}.` });
      if (!String(nome || '').trim()) return responder(res, 400, { erro: 'Dê um nome ao endereço (ex.: Duelo — produção).' });
      const alvos = await lerAlvos();
      const novo = { id: randomUUID(), nome: String(nome).trim().slice(0, 60), url: String(endereco).trim() };
      alvos.push(novo);
      await gravarAlvos(alvos);
      return responder(res, 200, paraPagina(novo));
    }
    if (req.method === 'POST' && url.pathname === '/api/alvos/remover') {
      const { id } = await lerCorpo(req);
      const alvos = await lerAlvos();
      await gravarAlvos(alvos.filter((a) => a.id !== id));
      return responder(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/previa') {
      const { corpo, idsNovos, datasAgora } = await lerCorpo(req);
      const pronto = prepararCorpo(corpo, { emailDeTeste: 'teste-webhook+previa@example.com', idsNovos, datasAgora });
      return responder(res, 200, { previa: previa(pronto), corpoEnviado: pronto });
    }
    if (req.method === 'POST' && url.pathname === '/api/enviar') {
      const r = await enviar(await lerCorpo(req));
      return responder(res, r.status, r.corpo);
    }
    responder(res, 404, { erro: 'não existe' });
  } catch (e) {
    responder(res, 400, { erro: e instanceof SyntaxError ? 'JSON inválido no pedido.' : String(e.message || e) });
  }
});

// Só na própria máquina: nada de 0.0.0.0, a página manda corpos para a URL com segredo.
servidor.listen(PORTA, '127.0.0.1', () => {
  console.log(`Testador de webhook em http://127.0.0.1:${PORTA}  (Ctrl+C para parar)`);
  console.log('Todo envio sai com e-mail @example.com e é conferido pelo parser do console: nada vai para a Meta.');
});
