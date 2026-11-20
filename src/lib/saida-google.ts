import 'server-only';

/**
 * Saida do mesmo evento para o GA4 e o Google Ads (19/11/2026).
 *
 * Chamada por `dispararUmEvento` DEPOIS das travas de teste e de suspeita: o
 * que nao pode ir para a Meta tambem nao vai para o Google. Cada destino e
 * independente da Meta — um Pixel recusando nao segura o GA4, e vice-versa.
 *
 * Deduplicacao em duas camadas:
 *  1. o proprio item da caixa: se ele ja tem o destino+evento `enviado`, nao
 *     sai de novo (sobrevive a reinicio, porque o item fica no disco);
 *  2. `jaEnviado`/`marcarEnviado` com a mesma identidade da Meta (order_id,
 *     event_id ou e-mail|valor|dia), para a MESMA venda chegando em dois itens.
 *     Essa camada fica em memoria; depois de um reinicio quem segura e o
 *     `transaction_id` no GA4 e o `orderId` no Ads, que o Google deduplica.
 */
import { jaEnviado, marcarEnviado, type IdentidadeDoEvento } from './dedup';
import { enviarConversao, montarConversao } from './google-ads';
import { enviarGa4, montarCorpoGa4 } from './ga4-mp';
import type { ConfigGoogle, ResultadoGoogle } from './google-config';

export interface ParamsSaidaGoogle {
  cfg: ConfigGoogle | undefined;
  eventoMeta: string;
  /** Campos ja enriquecidos pelo perfil. */
  t: (k: string) => string | undefined;
  identidade: IdentidadeDoEvento;
  eventTime: number;
  valor?: number;
  /** Codigo ISO ja normalizado; `undefined` sem moeda. */
  moeda?: string;
  /** A moeda veio e nao foi reconhecida: nada sai, como na Meta. */
  moedaInvalida?: boolean;
  /** E.164. */
  telefone?: string;
  /** Resultados do Google ja gravados neste item. */
  anteriores?: ResultadoGoogle[];
}

/** Ha algum destino do Google ligado para este evento? */
export function googleQuer(cfg: ConfigGoogle | undefined, eventoMeta: string): boolean {
  return Boolean(
    (cfg?.ga4?.ativo && cfg.ga4.eventos?.[eventoMeta]) || (cfg?.ads?.ativo && cfg.ads.conversoes?.[eventoMeta])
  );
}

const ERRO_MOEDA =
  'A moeda não foi reconhecida (ex.: BRL, USD). Nada foi enviado: valor na moeda errada vira faturamento falso.';

export async function enviarAoGoogle(p: ParamsSaidaGoogle): Promise<ResultadoGoogle[]> {
  const saida: ResultadoGoogle[] = [];
  const em = () => new Date().toISOString();
  const jaFoi = (destino: 'ga4' | 'ads') =>
    (p.anteriores ?? []).some((r) => r.destino === destino && r.evento === p.eventoMeta && r.status === 'enviado');

  /* ------------------------------ GA4 ------------------------------ */
  const ga4 = p.cfg?.ga4;
  const nomeGa4 = ga4?.eventos?.[p.eventoMeta];
  if (ga4?.ativo && nomeGa4 && ga4.measurementId && ga4.apiSecret) {
    const modoTeste = Boolean(ga4.modoTeste);
    const base = { destino: 'ga4' as const, conta: ga4.measurementId, evento: p.eventoMeta, nome: nomeGa4, modoTeste };
    const chaveDedup = `ga4:${ga4.measurementId}`;
    if (p.moedaInvalida) {
      saida.push({ ...base, status: 'invalido', erro: ERRO_MOEDA, em: em() });
    } else if (jaFoi('ga4') || (await jaEnviado(chaveDedup, nomeGa4, p.identidade))) {
      saida.push({ ...base, status: 'duplicado', erro: 'Este evento já foi enviado ao GA4.', em: em() });
    } else {
      const montado = montarCorpoGa4({
        nome: nomeGa4,
        gaClientId: p.t('gaClientId'),
        gaSessionId: p.t('gaSessionId'),
        externalId: p.t('externalId'),
        email: p.t('email'),
        valor: p.valor,
        moeda: p.moeda,
        transactionId: p.t('orderId') || p.identidade.eventId,
        eventTime: p.eventTime,
        ip: p.t('ip'),
        userAgent: p.t('userAgent'),
      });
      if ('erro' in montado) {
        saida.push({ ...base, status: 'sem-identificador', erro: montado.erro, em: em() });
      } else {
        try {
          const r = await enviarGa4({
            measurementId: ga4.measurementId,
            apiSecret: ga4.apiSecret,
            corpo: montado.corpo,
            validar: modoTeste,
          });
          if (r.ok && !modoTeste) await marcarEnviado(chaveDedup, nomeGa4, p.identidade);
          saida.push({
            ...base,
            status: r.ok ? (modoTeste ? 'teste-validado' : 'enviado') : 'erro',
            httpStatus: r.httpStatus,
            vinculo: montado.vinculo,
            ...(r.ok ? {} : { erro: r.mensagens.join(' | ') || `O GA4 respondeu HTTP ${r.httpStatus}.` }),
            em: em(),
          });
        } catch (e) {
          // A mensagem do fetch nunca traz a URL (que tem o api_secret).
          saida.push({ ...base, status: 'erro', erro: e instanceof Error ? e.message : String(e), em: em() });
        }
      }
    }
  }

  /* --------------------------- Google Ads --------------------------- */
  const ads = p.cfg?.ads;
  const acao = ads?.conversoes?.[p.eventoMeta];
  if (
    ads?.ativo &&
    acao &&
    ads.customerId &&
    ads.developerToken &&
    ads.clientId &&
    ads.clientSecret &&
    ads.refreshToken
  ) {
    const modoTeste = Boolean(ads.modoTeste);
    const base = { destino: 'ads' as const, conta: ads.customerId, evento: p.eventoMeta, nome: acao, modoTeste };
    const chaveDedup = `ads:${ads.customerId}:${acao}`;
    if (p.moedaInvalida) {
      saida.push({ ...base, status: 'invalido', erro: ERRO_MOEDA, em: em() });
    } else if (jaFoi('ads') || (await jaEnviado(chaveDedup, p.eventoMeta, p.identidade))) {
      saida.push({ ...base, status: 'duplicado', erro: 'Esta conversão já foi enviada ao Google Ads.', em: em() });
    } else {
      const montado = montarConversao({
        customerId: ads.customerId,
        conversionActionId: acao,
        eventTime: p.eventTime,
        valor: p.valor,
        moeda: p.moeda,
        orderId: p.t('orderId') || p.identidade.eventId,
        gclid: p.t('gclid'),
        gbraid: p.t('gbraid'),
        wbraid: p.t('wbraid'),
        email: p.t('email'),
        telefone: p.telefone,
      });
      if ('erro' in montado) {
        saida.push({ ...base, status: 'sem-identificador', erro: montado.erro, em: em() });
      } else {
        try {
          const r = await enviarConversao({ cfg: ads, conversao: montado.conversao, validar: modoTeste });
          if (r.ok && !modoTeste) await marcarEnviado(chaveDedup, p.eventoMeta, p.identidade);
          saida.push({
            ...base,
            status: r.ok ? (modoTeste ? 'teste-validado' : 'enviado') : 'erro',
            httpStatus: r.httpStatus,
            vinculo: montado.vinculo,
            ...(r.erro ? { erro: r.erro } : {}),
            em: em(),
          });
        } catch (e) {
          saida.push({ ...base, status: 'erro', erro: e instanceof Error ? e.message : String(e), em: em() });
        }
      }
    }
  }

  return saida;
}
