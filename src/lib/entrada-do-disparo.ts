/**
 * O `EventInput` de um disparo, a partir dos campos lidos do payload.
 *
 * Extraído de `dispararUmEvento` (auto-dispatch.ts) em 25/11/2026 sem mudar a
 * lógica, para a seção de teste de webhooks (`/api/testar-webhook`) montar o
 * evento EXATAMENTE como o disparo real monta. Um lugar só.
 *
 * Módulo puro: os campos já vêm enriquecidos e a configuração já lida.
 */
import type { EventInput } from './meta-capi';
import { EMPRESA_DEFAULT_ID } from './config-store';
import { normalizarTelefone } from './telefone';
import { normalizarMoeda, opcoesDeMoedaDaEmpresa, type MoedaNormalizada } from './moeda';

export function paraUnix(iso?: string): number {
  const d = iso ? new Date(iso) : new Date();
  return Number.isNaN(d.getTime()) ? Math.floor(Date.now() / 1000) : Math.floor(d.getTime() / 1000);
}

export interface EntradaDoDisparo {
  eventInput: EventInput;
  moeda: MoedaNormalizada;
  /** O telefone em E.164 (ou undefined), para o resumo do disparo. */
  telefone: string | undefined;
}

export function montarEntradaDoDisparo(params: {
  campos: Record<string, string | boolean>;
  eventoMeta: string;
  empresaId: string;
  cfg?: { moedaDoCifrao?: string; moedaPadrao?: string } | null;
}): EntradaDoDisparo {
  const { campos, eventoMeta, empresaId, cfg } = params;
  const t = (k: string) => (typeof campos[k] === 'string' ? (campos[k] as string) : undefined);

  // Telefone com o pais descoberto pelo proprio numero e pelos sinais do
  // evento (dominio da pagina, moeda). Sai em E.164 e por isso vai com
  // `addDDI: false`: a regra antiga de meta-capi colava 55 em qualquer numero
  // de 10/11 digitos, inclusive no uruguaio. Ver telefone.ts.
  const telefone = t('phone')
    ? normalizarTelefone(t('phone') as string, { url: t('sourceUrl'), moeda: t('currency') })
    : undefined;

  // A moeda vai SEMPRE em ISO 4217. `R$` vira BRL; o que o console nao
  // reconhece nao vira BRL por palpite — o envio e recusado por quem chama.
  //
  // O `$` sozinho so vira codigo quando a EMPRESA disse qual e (`moedaDoCifrao`).
  // Vale tambem para o disparo pelo formulario, que relê a moeda como veio.
  const moeda = normalizarMoeda(t('currency'), opcoesDeMoedaDaEmpresa(cfg));

  const eventInput: EventInput = {
    event_name: eventoMeta,
    event_time: paraUnix(t('eventTime')),
    event_id: t('eventId'),
    event_source_url: t('sourceUrl'),
    action_source: 'website',
    user: {
      email: t('email'),
      phone: telefone,
      addDDI: false,
      firstName: t('firstName'),
      lastName: t('lastName'),
      externalId: t('externalId'),
      fbc: t('fbc'),
      fbp: t('fbp'),
      ip: t('ip'),
      userAgent: t('userAgent'),
    },
    custom: {
      value: t('value') !== undefined ? Number(t('value')) : undefined,
      currency: moeda.codigo ?? undefined,
      orderId: t('orderId'),
      // O nome do produto padrao e da empresa padrao. Em outra empresa ele
      // carimbaria "Acesso Código Vencedor" no deposito de um cliente.
      contentName:
        t('contentName') || (empresaId === EMPRESA_DEFAULT_ID ? 'Acesso Código Vencedor' : undefined),
    },
  };
  return { eventInput, moeda, telefone };
}

/** O erro de moeda que barra o envio (o mesmo texto do disparo real). */
export function erroDeMoeda(moeda: MoedaNormalizada, campos: Record<string, string | boolean>): string | null {
  if (moeda.codigo === null && typeof campos.value === 'string') {
    return (
      `A moeda veio como "${moeda.original}", que não é um código reconhecido (ex.: BRL, USD). ` +
      'Nada foi enviado: valor na moeda errada ensina a campanha com um faturamento que não existe.'
    );
  }
  return null;
}
