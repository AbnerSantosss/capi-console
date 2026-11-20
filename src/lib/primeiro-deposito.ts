/**
 * Evento extra no PRIMEIRO depósito (FTD), criado em 19/11/2026.
 *
 * O caso que motivou: no Duelo (Globaltech), todo `DEPOSIT_PAYMENT` vira
 * Purchase pela regra, e o FTD e o redepósito chegavam iguais na Meta. A
 * plataforma já diz qual é qual (`approved_deposits` conta o depósito corrente:
 * 1 = primeiro), só ninguém lia isso para o envio.
 *
 * Decisão do dono: o Purchase continua saindo em TODO depósito (o ROAS fica
 * completo) e, no primeiro, sai TAMBÉM o evento escolhido na regra
 * (`eventoNoPrimeiroDeposito`, normalmente `FirstDeposit`), para a campanha
 * poder otimizar por FTD.
 *
 * Este módulo só DECIDE. Quem envia é `dispararItem`, que chama o mesmo
 * caminho do evento principal: as travas de teste, suspeita, Pixel e
 * deduplicação valem igual para o extra.
 */
import { ehPrimeiroDeposito } from './leitura-generica';

export interface RegraComPrimeiroDeposito {
  eventoMeta: string;
  modo?: string;
  eventoNoPrimeiroDeposito?: string;
}

/**
 * O evento extra que este disparo deve levar junto, ou `undefined`.
 *
 * Só existe quando as três coisas batem:
 *  1. a regra do item pede um evento no primeiro depósito;
 *  2. o evento sendo enviado é o da própria regra. No botão "Disparar agora" o
 *     operador pode trocar o evento; aí a regra não fala mais por ele;
 *  3. o payload diz que é o primeiro depósito. Sem a marca, nada extra sai: não
 *     existe FTD por palpite.
 */
export function eventoExtraDoPrimeiroDeposito(params: {
  regra: RegraComPrimeiroDeposito | undefined;
  eventoMeta: string;
  payload: unknown;
}): string | undefined {
  const { regra, eventoMeta, payload } = params;
  const extra = regra?.eventoNoPrimeiroDeposito?.trim();
  if (!regra || !extra) return undefined;
  if (regra.modo === 'ignorar') return undefined;
  if (extra === eventoMeta) return undefined;
  if (regra.eventoMeta !== eventoMeta) return undefined;
  return ehPrimeiroDeposito(payload) === true ? extra : undefined;
}

/**
 * `event_id` do evento extra: o do principal com um sufixo do nome do evento.
 *
 * Precisa ser estável (o reenvio da plataforma tem que deduplicar, não
 * duplicar) e diferente do principal (são dois eventos). Sem `event_id` no
 * principal, o extra também vai sem, e a deduplicação fica com o `order_id`.
 */
export function eventIdDoExtra(eventId: string | undefined, evento: string): string | undefined {
  const base = eventId?.trim();
  if (!base) return undefined;
  const sufixo = evento.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
  return `${base}_${sufixo || 'extra'}`;
}
