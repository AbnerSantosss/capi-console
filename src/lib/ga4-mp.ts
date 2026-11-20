/**
 * GA4 pelo Measurement Protocol (19/11/2026).
 *
 * A montagem do corpo e pura e testada (`scripts/ga4-mp.test.mjs`); o envio e
 * um `fetch` so. A URL leva o `api_secret` na query, por isso ela NUNCA vai
 * para log nem para mensagem de erro.
 *
 * Limites que o proprio GA4 impoe e que o operador precisa saber:
 *  - o `client_id` e o que liga o evento a sessao do navegador. Sem o cookie
 *    `_ga` capturado pela tag, o evento entra com um id derivado do usuario e
 *    a origem fica "(direct)/(not set)";
 *  - `timestamp_micros` so vale ate 72 h para tras; mais antigo que isso o
 *    evento sai com a hora do envio;
 *  - o endpoint de producao responde 204 para quase tudo, inclusive corpo
 *    errado. Quem valida de verdade e o `/debug/mp/collect`, usado no modo
 *    teste e no botao "Testar".
 */
import crypto from 'crypto';

const BASE = 'https://www.google-analytics.com';
/** Margem abaixo das 72 h do GA4, para o relogio da VPS nao derrubar o evento. */
const JANELA_TIMESTAMP_S = 71 * 3600;

export interface DadosGa4 {
  /** Nome do evento no GA4 (`pix_pago`). */
  nome: string;
  /** Client id do cookie `_ga` (`123456789.1700000000`), se a tag capturou. */
  gaClientId?: string;
  /** Sessao do cookie `_ga_<id>`, se a tag capturou. */
  gaSessionId?: string;
  /** Id do cliente na plataforma. Vai como `user_id`; nunca o e-mail. */
  externalId?: string;
  /** Usado so para derivar um client id estavel quando nao ha `_ga`. */
  email?: string;
  valor?: number;
  moeda?: string;
  transactionId?: string;
  /** Unix em segundos. */
  eventTime?: number;
  ip?: string;
  userAgent?: string;
  agora?: number;
}

export interface CorpoGa4 {
  client_id: string;
  user_id?: string;
  timestamp_micros?: number;
  ip_override?: string;
  user_agent?: string;
  events: Array<{ name: string; params: Record<string, string | number> }>;
}

const RE_CLIENT_ID = /^\d{5,12}\.\d{9,11}$/;
const RE_SESSAO = /^\d{6,12}$/;

/** Client id valido do cookie, ou `undefined`. */
export function clientIdValido(v: string | undefined): string | undefined {
  const s = (v ?? '').trim();
  return RE_CLIENT_ID.test(s) ? s : undefined;
}

/**
 * Client id estavel quando o navegador nao deixou o `_ga`: o mesmo usuario
 * sempre cai no mesmo id, entao o GA4 conta UMA pessoa e nao uma por evento.
 * Derivado de hash: o e-mail nao e recuperavel a partir dele.
 */
export function clientIdDerivado(chave: string): string {
  const h = crypto.createHash('sha256').update('cv-ga4|' + chave.trim().toLowerCase()).digest('hex');
  const a = parseInt(h.slice(0, 8), 16) % 1_000_000_000;
  const b = 1_000_000_000 + (parseInt(h.slice(8, 16), 16) % 900_000_000);
  return `${a || 1}.${b}`;
}

export function montarCorpoGa4(d: DadosGa4): { corpo: CorpoGa4; vinculo: string } | { erro: string } {
  const doCookie = clientIdValido(d.gaClientId);
  const chave = (d.externalId || d.email || '').trim();
  if (!doCookie && !chave) {
    return { erro: 'Sem cookie _ga, id do cliente ou e-mail: não há como identificar o usuário no GA4.' };
  }
  const clientId = doCookie ?? clientIdDerivado(chave);

  const params: Record<string, string | number> = {
    // Sem isto o GA4 nao conta a sessao como engajada e o evento some de
    // alguns relatorios de aquisicao.
    engagement_time_msec: 1,
  };
  const sessao = (d.gaSessionId ?? '').trim();
  if (doCookie && RE_SESSAO.test(sessao)) params.session_id = Number(sessao);
  // Valor sem moeda o GA4 descarta; moeda sem valor nao serve para nada.
  if (typeof d.valor === 'number' && Number.isFinite(d.valor) && d.moeda) {
    params.value = Math.round(d.valor * 100) / 100;
    params.currency = d.moeda;
  }
  if (d.transactionId) params.transaction_id = String(d.transactionId).slice(0, 100);

  const corpo: CorpoGa4 = { client_id: clientId, events: [{ name: d.nome, params }] };
  const userId = (d.externalId ?? '').trim();
  // `user_id` nunca e e-mail nem telefone: os termos do GA4 proibem PII ali.
  if (userId && !userId.includes('@')) corpo.user_id = userId.slice(0, 256);

  const agora = Math.floor((d.agora ?? Date.now()) / 1000);
  if (d.eventTime && d.eventTime <= agora + 60 && agora - d.eventTime <= JANELA_TIMESTAMP_S) {
    corpo.timestamp_micros = Math.floor(d.eventTime) * 1_000_000;
  }
  // IP e navegador do comprador (da tag ou do webhook): dao a cidade e o
  // aparelho no relatorio. Sem eles o GA4 usaria os da VPS.
  if (d.ip) corpo.ip_override = d.ip;
  if (d.userAgent) corpo.user_agent = d.userAgent.slice(0, 512);

  return { corpo, vinculo: doCookie ? 'cookie _ga' : 'id derivado do cliente' };
}

export interface RespostaGa4 {
  ok: boolean;
  httpStatus: number;
  /** Mensagens do endpoint de validacao, quando houver. */
  mensagens: string[];
}

export async function enviarGa4(params: {
  measurementId: string;
  apiSecret: string;
  corpo: CorpoGa4;
  validar: boolean;
  timeoutMs?: number;
}): Promise<RespostaGa4> {
  const caminho = params.validar ? '/debug/mp/collect' : '/mp/collect';
  const url =
    `${BASE}${caminho}?measurement_id=${encodeURIComponent(params.measurementId)}` +
    `&api_secret=${encodeURIComponent(params.apiSecret)}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params.corpo),
    signal: AbortSignal.timeout(params.timeoutMs ?? 10_000),
  });
  const mensagens: string[] = [];
  if (params.validar) {
    try {
      const j = (await resp.json()) as { validationMessages?: Array<{ description?: string; fieldPath?: string }> };
      for (const m of j.validationMessages ?? []) {
        mensagens.push([m.fieldPath, m.description].filter(Boolean).join(': '));
      }
    } catch {
      /* corpo vazio */
    }
  }
  return { ok: resp.ok && mensagens.length === 0, httpStatus: resp.status, mensagens };
}
