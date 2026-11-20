/**
 * Saida para o Google (GA4 e Google Ads) por empresa, criada em 19/11/2026.
 *
 * Pedido do dono: "tudo pelo servidor, inclusive o que chega ao GA4" e "ga4 e
 * google ads". O webhook da plataforma vira, alem do evento da Meta, um evento
 * do GA4 (Measurement Protocol) e uma conversao do Google Ads (upload de
 * conversoes de clique), sem depender do navegador.
 *
 * Este arquivo e PURO (sem `server-only`): os tipos e as regras de validacao
 * sao os mesmos na tela e na rota, e os testes importam sem montar servidor.
 *
 * 🔴 Segredos: `apiSecret` do GA4 e `developerToken`, `clientSecret` e
 * `refreshToken` do Ads nunca saem para a tela, log ou URL de log. A rota
 * devolve so `mascararGoogle(...)`, e o PUT mantem o segredo atual quando o
 * campo chega vazio (`mesclarGoogle`).
 */

export interface ConfigGa4 {
  ativo: boolean;
  /** `G-XXXXXXX` do fluxo da web. */
  measurementId: string;
  /** Chave secreta do Measurement Protocol (Admin → Fluxo → Chaves secretas). */
  apiSecret: string;
  /**
   * Em teste, o evento vai so para o endpoint de validacao (`/debug/mp/collect`)
   * e nao entra nos relatorios.
   */
  modoTeste?: boolean;
  /** Evento da Meta → nome do evento no GA4 (ex.: Purchase → `pix_pago`). */
  eventos: Record<string, string>;
}

export interface ConfigGoogleAds {
  ativo: boolean;
  /** Conta de anuncios, 10 digitos, sem tracos. */
  customerId: string;
  /** Conta de administrador (MCC) por onde o acesso passa, se houver. */
  loginCustomerId?: string;
  developerToken: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  /** Versao da API (padrao `v26`). Campo para nao precisar de deploy quando a versao vencer. */
  versaoApi?: string;
  /** Em teste, a conversao vai com `validateOnly`: o Google confere e nao grava. */
  modoTeste?: boolean;
  /** Evento da Meta → id numerico da acao de conversao. */
  conversoes: Record<string, string>;
}

export interface ConfigGoogle {
  ga4?: ConfigGa4;
  ads?: ConfigGoogleAds;
}

export const VERSAO_ADS_PADRAO = 'v26';

/** O que a tela recebe: nada de segredo, so se ele existe. */
export interface ConfigGoogleMascarada {
  ga4: {
    ativo: boolean;
    measurementId: string;
    temApiSecret: boolean;
    modoTeste: boolean;
    eventos: Record<string, string>;
  };
  ads: {
    ativo: boolean;
    customerId: string;
    loginCustomerId: string;
    clientId: string;
    temDeveloperToken: boolean;
    temClientSecret: boolean;
    temRefreshToken: boolean;
    versaoApi: string;
    modoTeste: boolean;
    conversoes: Record<string, string>;
  };
}

export function mascararGoogle(g: ConfigGoogle | undefined): ConfigGoogleMascarada {
  const ga4 = g?.ga4;
  const ads = g?.ads;
  return {
    ga4: {
      ativo: Boolean(ga4?.ativo),
      measurementId: ga4?.measurementId ?? '',
      temApiSecret: Boolean(ga4?.apiSecret),
      modoTeste: Boolean(ga4?.modoTeste),
      eventos: { ...(ga4?.eventos ?? {}) },
    },
    ads: {
      ativo: Boolean(ads?.ativo),
      customerId: ads?.customerId ?? '',
      loginCustomerId: ads?.loginCustomerId ?? '',
      // O client id do OAuth nao e segredo (aparece na URL de autorizacao).
      clientId: ads?.clientId ?? '',
      temDeveloperToken: Boolean(ads?.developerToken),
      temClientSecret: Boolean(ads?.clientSecret),
      temRefreshToken: Boolean(ads?.refreshToken),
      versaoApi: ads?.versaoApi || VERSAO_ADS_PADRAO,
      modoTeste: Boolean(ads?.modoTeste),
      conversoes: { ...(ads?.conversoes ?? {}) },
    },
  };
}

/** Corpo do PUT: os segredos sao opcionais — vazio ou ausente mantem o atual. */
export interface EntradaGoogle {
  ga4?: Partial<Omit<ConfigGa4, 'apiSecret'>> & { apiSecret?: string };
  ads?: Partial<Omit<ConfigGoogleAds, 'developerToken' | 'clientSecret' | 'refreshToken'>> & {
    developerToken?: string;
    clientSecret?: string;
    refreshToken?: string;
  };
}

/** So digitos: o Google Ads mostra `123-456-7890`, a API quer `1234567890`. */
export function limparCustomerId(v: unknown): string {
  return String(v ?? '').replace(/\D+/g, '');
}

const RE_MEASUREMENT = /^G-[A-Z0-9]{4,20}$/;
const RE_NOME_GA4 = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
/** Prefixos que o GA4 reserva e descarta em silencio. */
const RESERVADOS_GA4 = ['google_', 'ga_', 'firebase_'];
const RE_VERSAO = /^v\d{2,3}$/;

function limparMapa(m: unknown): Record<string, string> {
  const saida: Record<string, string> = {};
  if (!m || typeof m !== 'object') return saida;
  for (const [k, v] of Object.entries(m as Record<string, unknown>)) {
    const chave = String(k).trim();
    const valor = String(v ?? '').trim();
    if (chave && valor) saida[chave] = valor;
  }
  return saida;
}

const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/**
 * Junta o que chegou do PUT com o que esta gravado e devolve a config nova, ou
 * a lista de erros em portugues. Segredo vazio = mantem o atual.
 */
export function mesclarGoogle(
  atual: ConfigGoogle | undefined,
  entrada: EntradaGoogle
): { google: ConfigGoogle; erros: string[] } {
  const erros: string[] = [];
  const google: ConfigGoogle = { ...(atual ?? {}) };

  if (entrada.ga4) {
    const e = entrada.ga4;
    const a = atual?.ga4;
    const ga4: ConfigGa4 = {
      ativo: e.ativo ?? a?.ativo ?? false,
      measurementId: (e.measurementId !== undefined ? texto(e.measurementId) : a?.measurementId ?? '').toUpperCase(),
      apiSecret: texto(e.apiSecret) || a?.apiSecret || '',
      modoTeste: e.modoTeste ?? a?.modoTeste ?? false,
      eventos: e.eventos !== undefined ? limparMapa(e.eventos) : { ...(a?.eventos ?? {}) },
    };
    if (ga4.measurementId && !RE_MEASUREMENT.test(ga4.measurementId)) {
      erros.push('O ID de métrica do GA4 começa com "G-" (ex.: G-ZDH70XNY3M).');
    }
    for (const [evento, nome] of Object.entries(ga4.eventos)) {
      if (!RE_NOME_GA4.test(nome)) {
        erros.push(`Nome de evento do GA4 inválido para ${evento}: use letras, números e _, começando por letra (até 40).`);
      } else if (RESERVADOS_GA4.some((p) => nome.toLowerCase().startsWith(p))) {
        erros.push(`O GA4 descarta eventos que começam com google_, ga_ ou firebase_ (${nome}).`);
      }
    }
    if (ga4.ativo && (!ga4.measurementId || !ga4.apiSecret)) {
      erros.push('Para ligar o GA4, preencha o ID de métrica e a chave secreta do Measurement Protocol.');
    }
    google.ga4 = ga4;
  }

  if (entrada.ads) {
    const e = entrada.ads;
    const a = atual?.ads;
    const ads: ConfigGoogleAds = {
      ativo: e.ativo ?? a?.ativo ?? false,
      customerId: e.customerId !== undefined ? limparCustomerId(e.customerId) : a?.customerId ?? '',
      loginCustomerId:
        e.loginCustomerId !== undefined ? limparCustomerId(e.loginCustomerId) : a?.loginCustomerId ?? '',
      clientId: e.clientId !== undefined ? texto(e.clientId) : a?.clientId ?? '',
      developerToken: texto(e.developerToken) || a?.developerToken || '',
      clientSecret: texto(e.clientSecret) || a?.clientSecret || '',
      refreshToken: texto(e.refreshToken) || a?.refreshToken || '',
      versaoApi: e.versaoApi !== undefined ? texto(e.versaoApi) || VERSAO_ADS_PADRAO : a?.versaoApi ?? VERSAO_ADS_PADRAO,
      modoTeste: e.modoTeste ?? a?.modoTeste ?? false,
      conversoes:
        e.conversoes !== undefined
          ? Object.fromEntries(Object.entries(limparMapa(e.conversoes)).map(([k, v]) => [k, v.replace(/\D+/g, '')]))
          : { ...(a?.conversoes ?? {}) },
    };
    if (ads.customerId && ads.customerId.length !== 10) {
      erros.push('O ID da conta do Google Ads tem 10 dígitos (ex.: 123-456-7890).');
    }
    if (ads.loginCustomerId && ads.loginCustomerId.length !== 10) {
      erros.push('O ID da conta de administrador (MCC) tem 10 dígitos.');
    }
    if (!RE_VERSAO.test(ads.versaoApi || '')) {
      erros.push('A versão da API do Google Ads é no formato v26.');
    }
    for (const [evento, id] of Object.entries(ads.conversoes)) {
      if (!id) erros.push(`A ação de conversão de ${evento} é o número que aparece na URL da conversão (ctId).`);
    }
    if (
      ads.ativo &&
      (!ads.customerId || !ads.developerToken || !ads.clientId || !ads.clientSecret || !ads.refreshToken)
    ) {
      erros.push(
        'Para ligar o Google Ads, preencha a conta, o developer token, o client ID, o client secret e o refresh token.'
      );
    }
    google.ads = ads;
  }

  return { google, erros };
}

/** O que o GA4 e o Ads devolvem por evento, guardado no item da caixa. */
export type StatusGoogle =
  | 'enviado'
  | 'teste-validado'
  | 'duplicado'
  | 'sem-identificador'
  | 'invalido'
  | 'erro';

export interface ResultadoGoogle {
  destino: 'ga4' | 'ads';
  /** `G-...` ou o id da conta do Ads. Nao e segredo. */
  conta: string;
  /** Evento da Meta que originou o envio. */
  evento: string;
  /** Nome no GA4 ou id da acao de conversao no Ads. */
  nome: string;
  status: StatusGoogle;
  httpStatus?: number;
  erro?: string;
  /** Por onde o envio se liga ao visitante: `cookie _ga`, `gclid`, `dados do usuário`... */
  vinculo?: string;
  modoTeste: boolean;
  em: string;
}

export const ROTULO_STATUS_GOOGLE: Record<StatusGoogle, string> = {
  enviado: 'Enviado',
  'teste-validado': 'Teste validado (não gravado)',
  duplicado: 'Já enviado antes',
  'sem-identificador': 'Sem como ligar ao anúncio',
  invalido: 'Não enviado (dado inválido)',
  erro: 'Erro',
};
