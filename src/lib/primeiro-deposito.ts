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
 * (`eventoNoPrimeiroDeposito`, normalmente `FirstPurchase`), para a campanha
 * poder otimizar pela primeira compra.
 *
 * 25/11/2026: o nome padrão passou de `FirstDeposit` para `FirstPurchase` (e
 * `SecondPurchase` para o segundo), para o projeto servir a qualquer negócio,
 * não só a cassino. O `event_id` do extra deixou de depender do nome: assim o
 * webhook dedicado de primeira compra (ex.: `DEPOSIT_FTD` da Globaltech) gera
 * o mesmo id sem saber qual nome a regra escolheu.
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
/** Nome padrão do evento de primeira compra (evento personalizado da Meta). */
export const EVENTO_PRIMEIRA_COMPRA = 'FirstPurchase';
/** Nome padrão do evento de segunda compra (evento personalizado da Meta). */
export const EVENTO_SEGUNDA_COMPRA = 'SecondPurchase';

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
 * `event_id` do evento extra: o do principal com o sufixo fixo `_firstpurchase`.
 *
 * Precisa ser estável (o reenvio da plataforma tem que deduplicar, não
 * duplicar) e diferente do principal (são dois eventos). O sufixo NÃO depende
 * do nome escolhido na regra: o webhook dedicado de primeira compra calcula o
 * mesmo id sem conhecer a regra. Sem `event_id` no principal, o extra também
 * vai sem, e a deduplicação fica com o `order_id`.
 */
export function eventIdDoExtra(eventId: string | undefined): string | undefined {
  const base = eventId?.trim();
  if (!base) return undefined;
  return `${base}_firstpurchase`;
}
