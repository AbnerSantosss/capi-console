#!/usr/bin/env node
/**
 * FTD x redepósito (19/11/2026).
 *
 * A regra do DEPOSIT_PAYMENT manda Purchase em todo depósito e, quando pedido
 * (`eventoNoPrimeiroDeposito`), um evento a mais SÓ no primeiro. O que este
 * teste segura:
 *   - redepósito (approved_deposits >= 2) nunca leva o extra;
 *   - payload sem a marca nunca leva o extra (FTD não é palpite);
 *   - o evento escolhido à mão no "Disparar agora" não herda o extra da regra;
 *   - o event_id do extra é estável e diferente do principal.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventoExtraDoPrimeiroDeposito, eventIdDoExtra } from '../src/lib/primeiro-deposito.ts';

const regra = { eventoMeta: 'Purchase', modo: 'auto', eventoNoPrimeiroDeposito: 'FirstDeposit' };
const dep = (n) => ({ event: 'DEPOSIT_PAYMENT', data: { amount: 10, approved_deposits: n } });

test('primeiro depósito leva o FirstDeposit', () => {
  assert.equal(eventoExtraDoPrimeiroDeposito({ regra, eventoMeta: 'Purchase', payload: dep(1) }), 'FirstDeposit');
  assert.equal(eventoExtraDoPrimeiroDeposito({ regra, eventoMeta: 'Purchase', payload: dep('1') }), 'FirstDeposit');
});

test('redepósito não leva', () => {
  for (const n of [2, 3, 10]) {
    assert.equal(eventoExtraDoPrimeiroDeposito({ regra, eventoMeta: 'Purchase', payload: dep(n) }), undefined);
  }
});

test('payload sem a marca não leva', () => {
  assert.equal(eventoExtraDoPrimeiroDeposito({ regra, eventoMeta: 'Purchase', payload: { event: 'DEPOSIT_PAYMENT', amount: 5 } }), undefined);
  assert.equal(eventoExtraDoPrimeiroDeposito({ regra, eventoMeta: 'Purchase', payload: null }), undefined);
});

test('regra sem a opção, ignorada ou ausente não leva', () => {
  assert.equal(eventoExtraDoPrimeiroDeposito({ regra: { eventoMeta: 'Purchase', modo: 'auto' }, eventoMeta: 'Purchase', payload: dep(1) }), undefined);
  assert.equal(eventoExtraDoPrimeiroDeposito({ regra: { ...regra, eventoNoPrimeiroDeposito: '  ' }, eventoMeta: 'Purchase', payload: dep(1) }), undefined);
  assert.equal(eventoExtraDoPrimeiroDeposito({ regra: { ...regra, modo: 'ignorar' }, eventoMeta: 'Purchase', payload: dep(1) }), undefined);
  assert.equal(eventoExtraDoPrimeiroDeposito({ regra: undefined, eventoMeta: 'Purchase', payload: dep(1) }), undefined);
});

test('evento trocado à mão no disparo não herda o extra', () => {
  assert.equal(eventoExtraDoPrimeiroDeposito({ regra, eventoMeta: 'Lead', payload: dep(1) }), undefined);
});

test('extra igual ao principal não duplica', () => {
  const r = { ...regra, eventoNoPrimeiroDeposito: 'Purchase' };
  assert.equal(eventoExtraDoPrimeiroDeposito({ regra: r, eventoMeta: 'Purchase', payload: dep(1) }), undefined);
});

test('event_id do extra: estável e diferente do principal', () => {
  assert.equal(eventIdDoExtra('dep_123', 'FirstDeposit'), 'dep_123_firstdeposit');
  assert.equal(eventIdDoExtra('dep_123', 'FirstDeposit'), eventIdDoExtra('dep_123', 'FirstDeposit'));
  assert.notEqual(eventIdDoExtra('dep_123', 'FirstDeposit'), 'dep_123');
  assert.equal(eventIdDoExtra(undefined, 'FirstDeposit'), undefined);
  assert.equal(eventIdDoExtra('  ', 'FirstDeposit'), undefined);
});
