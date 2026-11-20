#!/usr/bin/env node
/**
 * Autorização de site por palavra (19/11/2026, pedido do Duelo).
 *
 * O que este teste segura:
 *   - site cujo NOME registrável contém a palavra passa (duelo777.net, duelo.fun,
 *     tk.duelopro.com, duelo.com.br);
 *   - a palavra num subdomínio de outro dono NÃO passa (duelo.atacante.xyz,
 *     duelo.vercel.app): a chave da tag é pública, isso abriria o Pixel;
 *   - palavra curta, IP, http e localhost não viram brecha;
 *   - sem palavra, nada muda na regra antiga.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  origemPermitida,
  palavraQueAutoriza,
  nomeRegistravel,
  normalizarPalavra,
  erroDaPalavra,
} from '../src/lib/tag-dominios.ts';

const BASE = 'https://polentrack.serversdk.tech';
const P = ['duelo'];

test('nome registrável', () => {
  assert.equal(nomeRegistravel('duelo777.net'), 'duelo777');
  assert.equal(nomeRegistravel('tk.duelo.fun'), 'duelo');
  assert.equal(nomeRegistravel('m.loja.com.br'), 'loja');
  assert.equal(nomeRegistravel('duelo.atacante.xyz'), 'atacante');
  assert.equal(nomeRegistravel('localhost'), '');
});

test('domínios do Duelo passam', () => {
  for (const h of ['duelo777.net', 'duelo.fun', 'duelo.bet', 'duelopro.com', 'tk.duelo777.com', 'duelo.com.br', 'www.duelo.fun']) {
    assert.equal(origemPermitida(`https://${h}`, [], BASE, P), `https://${h}`, h);
    assert.equal(palavraQueAutoriza(h, P), 'duelo', h);
  }
});

test('palavra fora do nome comprado não passa', () => {
  for (const h of ['duelo.atacante.xyz', 'duelo.vercel.app', 'duelo777.net.invasor.io', 'gtm-msr.appspot.com', 'x.com']) {
    assert.equal(origemPermitida(`https://${h}`, [], BASE, P), null, h);
  }
});

test('http, IP, localhost e Origin torto', () => {
  assert.equal(origemPermitida('http://duelo777.net', [], BASE, P), null);
  assert.equal(origemPermitida('https://10.0.0.1', [], BASE, ['10.0']), null);
  assert.equal(origemPermitida('null', [], BASE, P), null);
  assert.equal(palavraQueAutoriza('duelo', P), null);
});

test('palavra curta ou com símbolo é ignorada e recusada', () => {
  assert.notEqual(erroDaPalavra('bet'), null);
  assert.notEqual(erroDaPalavra('du.elo'), null);
  assert.equal(erroDaPalavra(normalizarPalavra(' Duélo ')), null);
  assert.equal(normalizarPalavra(' Duélo '), 'duelo');
  // mesmo que chegue no disco, palavra curta não autoriza nada
  assert.equal(origemPermitida('https://bet365.com', [], BASE, ['bet']), null);
});

test('sem palavra a regra antiga segue igual', () => {
  const dominios = [{ id: '1', host: 'duelo777.net', criadoEm: 'x', hits: 0 }];
  assert.equal(origemPermitida('https://duelo.fun', dominios, BASE), null);
  assert.equal(origemPermitida('https://tk.duelo777.net', dominios, BASE), 'https://tk.duelo777.net');
  assert.equal(origemPermitida('https://duelo.fun', dominios, BASE, []), null);
});
