/**
 * Google Ads: upload de conversoes de clique pela API (19/11/2026).
 *
 * O que liga a conversao ao anuncio, em ordem de forca:
 *  1. `gclid` (clique no Chrome/Android, ou iOS com consentimento);
 *  2. `gbraid` / `wbraid` (iOS: app e web);
 *  3. so os dados do usuario (e-mail e telefone em SHA-256) — "conversoes
 *     otimizadas para leads", que precisa estar ligado na conta.
 * Sem nenhum dos tres nada sai: conversao sem vinculo e recusada pelo Google.
 *
 * Restricoes da propria API respeitadas aqui:
 *  - `gbraid`/`wbraid` nao aceitam `userIdentifiers` junto;
 *  - so um entre `gclid`, `gbraid` e `wbraid`;
 *  - `partialFailure: true` e obrigatorio neste metodo.
 *
 * Os tokens (developer token, client secret, refresh token, access token)
 * nunca vao para log nem para a mensagem de erro devolvida.
 */
import crypto from 'crypto';

import { VERSAO_ADS_PADRAO, type ConfigGoogleAds } from './google-config';

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const RE_SHA256 = /^[a-f0-9]{64}$/;

/** E-mail do jeito que o Google pede: minusculo, sem espacos e, no Gmail, sem pontos antes do @. */
export function normalizarEmailGoogle(email: string): string {
  const e = email.trim().toLowerCase();
  const [local, dominio] = e.split('@');
  if (!local || !dominio) return e;
  if (dominio === 'gmail.com' || dominio === 'googlemail.com') return `${local.replace(/\./g, '')}@${dominio}`;
  return e;
}

export function hashEmailGoogle(email: string): string {
  const e = email.trim().toLowerCase();
  return RE_SHA256.test(e) ? e : sha(normalizarEmailGoogle(e));
}

/** Telefone ja em E.164 (com ou sem `+`) → SHA-256 do `+DDI...`. */
export function hashTelefoneGoogle(e164: string): string {
  const t = e164.trim().toLowerCase();
  if (RE_SHA256.test(t)) return t;
  const digitos = t.replace(/\D+/g, '');
  return sha('+' + digitos);
}

/** `yyyy-mm-dd hh:mm:ss+00:00`, o formato que a API aceita. */
export function dataConversao(unixSegundos: number): string {
  const d = new Date(unixSegundos * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ` +
    `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}+00:00`
  );
}

export interface DadosConversao {
  customerId: string;
  conversionActionId: string;
  eventTime: number;
  valor?: number;
  moeda?: string;
  orderId?: string;
  gclid?: string;
  gbraid?: string;
  wbraid?: string;
  email?: string;
  /** E.164. */
  telefone?: string;
}

export interface ConversaoClique {
  conversionAction: string;
  conversionDateTime: string;
  conversionValue?: number;
  currencyCode?: string;
  orderId?: string;
  gclid?: string;
  gbraid?: string;
  wbraid?: string;
  userIdentifiers?: Array<{ hashedEmail: string } | { hashedPhoneNumber: string }>;
}

const limpo = (v?: string) => (v ?? '').trim();

export function montarConversao(d: DadosConversao): { conversao: ConversaoClique; vinculo: string } | { erro: string } {
  const conversao: ConversaoClique = {
    conversionAction: `customers/${d.customerId}/conversionActions/${d.conversionActionId}`,
    conversionDateTime: dataConversao(d.eventTime),
  };
  if (typeof d.valor === 'number' && Number.isFinite(d.valor) && d.moeda) {
    conversao.conversionValue = Math.round(d.valor * 100) / 100;
    conversao.currencyCode = d.moeda;
  }
  // O `orderId` e o que impede a mesma venda de contar duas vezes no Google.
  if (limpo(d.orderId)) conversao.orderId = limpo(d.orderId).slice(0, 64);

  const identificadores: NonNullable<ConversaoClique['userIdentifiers']> = [];
  if (limpo(d.email)) identificadores.push({ hashedEmail: hashEmailGoogle(limpo(d.email)) });
  if (limpo(d.telefone)) identificadores.push({ hashedPhoneNumber: hashTelefoneGoogle(limpo(d.telefone)) });

  let vinculo: string;
  if (limpo(d.gclid)) {
    conversao.gclid = limpo(d.gclid);
    vinculo = 'gclid';
    if (identificadores.length) conversao.userIdentifiers = identificadores;
  } else if (limpo(d.gbraid)) {
    conversao.gbraid = limpo(d.gbraid);
    vinculo = 'gbraid';
  } else if (limpo(d.wbraid)) {
    conversao.wbraid = limpo(d.wbraid);
    vinculo = 'wbraid';
  } else if (identificadores.length) {
    conversao.userIdentifiers = identificadores;
    vinculo = 'dados do usuário';
  } else {
    return { erro: 'Sem gclid, gbraid, wbraid, e-mail ou telefone: o Google não tem como ligar a conversão a um anúncio.' };
  }
  return { conversao, vinculo };
}

/* ------------------------------------------------------------------ */
/* OAuth                                                               */
/* ------------------------------------------------------------------ */

const TOKENS = new Map<string, { token: string; expira: number }>();

export async function obterAccessToken(cfg: Pick<ConfigGoogleAds, 'clientId' | 'clientSecret' | 'refreshToken'>) {
  const chave = sha(`${cfg.clientId}|${cfg.refreshToken}`);
  const guardado = TOKENS.get(chave);
  if (guardado && guardado.expira > Date.now() + 60_000) return guardado.token;

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: cfg.refreshToken,
    }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  let j: { access_token?: string; expires_in?: number; error?: string; error_description?: string } = {};
  try {
    j = await resp.json();
  } catch {
    /* corpo vazio */
  }
  if (!resp.ok || !j.access_token) {
    // So o codigo do erro do Google (`invalid_grant`...), nunca o corpo inteiro.
    const motivo = j.error === 'invalid_grant'
      ? 'o refresh token expirou ou foi revogado (gere outro e cole no console)'
      : j.error || `HTTP ${resp.status}`;
    throw new ErroGoogleAds(`Falha ao autenticar no Google: ${motivo}.`, resp.status);
  }
  TOKENS.set(chave, { token: j.access_token, expira: Date.now() + (j.expires_in ?? 3600) * 1000 });
  return j.access_token;
}

// Sem "parameter property" (`public x` no construtor): os testes rodam o TS
// pelo strip do Node, que nao aceita essa sintaxe.
export class ErroGoogleAds extends Error {
  httpStatus?: number;
  constructor(message: string, httpStatus?: number) {
    super(message);
    this.httpStatus = httpStatus;
  }
}

/* ------------------------------------------------------------------ */
/* Envio                                                               */
/* ------------------------------------------------------------------ */

interface FalhaGoogle {
  message?: string;
  details?: Array<{ errors?: Array<{ message?: string; errorCode?: Record<string, string> }> }>;
}

/** Primeira mensagem legivel de uma falha do Google Ads, com o codigo. */
export function lerFalhaGoogle(f: FalhaGoogle | undefined): string | undefined {
  if (!f) return undefined;
  for (const d of f.details ?? []) {
    for (const e of d.errors ?? []) {
      const codigo = e.errorCode ? Object.values(e.errorCode)[0] : undefined;
      if (e.message) return codigo ? `${e.message} (${codigo})` : e.message;
    }
  }
  return f.message;
}

export interface RespostaAds {
  ok: boolean;
  httpStatus: number;
  erro?: string;
}

export async function enviarConversao(params: {
  cfg: ConfigGoogleAds;
  conversao: ConversaoClique;
  validar: boolean;
}): Promise<RespostaAds> {
  const { cfg } = params;
  const token = await obterAccessToken(cfg);
  const versao = cfg.versaoApi || VERSAO_ADS_PADRAO;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    'developer-token': cfg.developerToken,
  };
  if (cfg.loginCustomerId) headers['login-customer-id'] = cfg.loginCustomerId;

  const resp = await fetch(
    `https://googleads.googleapis.com/${versao}/customers/${cfg.customerId}:uploadClickConversions`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ conversions: [params.conversao], partialFailure: true, validateOnly: params.validar }),
      signal: AbortSignal.timeout(15_000),
    }
  );
  let j: { error?: FalhaGoogle; partialFailureError?: FalhaGoogle } = {};
  try {
    j = await resp.json();
  } catch {
    /* corpo vazio */
  }
  if (!resp.ok) {
    return { ok: false, httpStatus: resp.status, erro: lerFalhaGoogle(j.error) ?? `HTTP ${resp.status}` };
  }
  // 200 com `partialFailureError` = a conversao em si foi recusada.
  const parcial = lerFalhaGoogle(j.partialFailureError);
  if (parcial) return { ok: false, httpStatus: resp.status, erro: parcial };
  return { ok: true, httpStatus: resp.status };
}

/* ------------------------------------------------------------------ */
/* Conferencia (botao "Testar" do console)                             */
/* ------------------------------------------------------------------ */

export interface AcaoConversao {
  id: string;
  nome: string;
  status: string;
  tipo: string;
}

/**
 * Le as acoes de conversao pedidas, sem gravar nada: confirma de uma vez o
 * refresh token, o developer token, o acesso a conta e que cada id existe.
 * E o teste do console — nenhuma conversao falsa e enviada.
 */
export async function conferirAcoes(cfg: ConfigGoogleAds, ids: string[]): Promise<{
  ok: boolean;
  httpStatus: number;
  acoes: AcaoConversao[];
  erro?: string;
}> {
  const token = await obterAccessToken(cfg);
  const versao = cfg.versaoApi || VERSAO_ADS_PADRAO;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    'developer-token': cfg.developerToken,
  };
  if (cfg.loginCustomerId) headers['login-customer-id'] = cfg.loginCustomerId;
  const so = ids.filter((i) => /^\d+$/.test(i));
  const filtro = so.length ? ` WHERE conversion_action.id IN (${so.join(',')})` : '';
  const resp = await fetch(`https://googleads.googleapis.com/${versao}/customers/${cfg.customerId}/googleAds:search`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      query:
        'SELECT conversion_action.id, conversion_action.name, conversion_action.status, conversion_action.type ' +
        'FROM conversion_action' +
        filtro,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  let j: {
    error?: FalhaGoogle;
    results?: Array<{ conversionAction?: { id?: string; name?: string; status?: string; type?: string } }>;
  } = {};
  try {
    j = await resp.json();
  } catch {
    /* corpo vazio */
  }
  if (!resp.ok) return { ok: false, httpStatus: resp.status, acoes: [], erro: lerFalhaGoogle(j.error) ?? `HTTP ${resp.status}` };
  const acoes = (j.results ?? []).map((r) => ({
    id: String(r.conversionAction?.id ?? ''),
    nome: r.conversionAction?.name ?? '',
    status: r.conversionAction?.status ?? '',
    tipo: r.conversionAction?.type ?? '',
  }));
  return { ok: true, httpStatus: resp.status, acoes };
}
