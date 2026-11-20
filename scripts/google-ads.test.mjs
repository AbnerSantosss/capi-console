#!/usr/bin/env node
/**
 * Google Ads: upload de conversoes de clique (19/11/2026).
 *
 * O que este teste segura:
 *   - gclid > gbraid > wbraid > dados do usuario, um so por conversao, e
 *     gbraid/wbraid sem userIdentifiers (o Google recusaria);
 *   - e-mail e telefone vao em SHA-256 no formato do Google;
 *   - data no formato `yyyy-mm-dd hh:mm:ss+00:00`; orderId para dedup;
 *   - sem vinculo nenhum, nada sai;
 *   - 200 com partialFailureError conta como recusa; o modo teste vai com
 *     validateOnly; os tokens nao aparecem na mensagem de erro;
 *   - a conferencia do console e uma consulta, nao um upload.
 * Nenhuma conversao e enviada ao Google: o fetch e trocado por um falso.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';
import {
  conferirAcoes,
  dataConversao,
  enviarConversao,
  hashEmailGoogle,
  hashTelefoneGoogle,
  montarConversao,
  normalizarEmailGoogle,
} from '../src/lib/google-ads.ts';

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const BASE = { customerId: '1234567890', conversionActionId: '555', eventTime: 1_763_500_000 };

test('formatos: data, e-mail e telefone', () => {
  assert.equal(dataConversao(1_763_500_000), '2025-11-18 21:06:40+00:00');
  assert.equal(normalizarEmailGoogle(' Jo.Ao@Gmail.com '), 'joao@gmail.com');
  assert.equal(normalizarEmailGoogle('jo.ao@empresa.com'), 'jo.ao@empresa.com');
  assert.equal(hashEmailGoogle('Jo.Ao@Gmail.com'), sha('joao@gmail.com'));
  assert.equal(hashTelefoneGoogle('+55 11 99999-0000'), sha('+5511999990000'));
  const ja = sha('x');
  assert.equal(hashEmailGoogle(ja), ja, 'hash pronto nao e re-hasheado');
});

test('ordem do vinculo e regras do Google', () => {
  const comGclid = montarConversao({ ...BASE, gclid: 'G1', gbraid: 'B1', email: 'a@b.com', valor: 9.999, moeda: 'BRL', orderId: 'p1' });
  assert.ok('conversao' in comGclid);
  assert.equal(comGclid.vinculo, 'gclid');
  assert.equal(comGclid.conversao.gclid, 'G1');
  assert.equal(comGclid.conversao.gbraid, undefined, 'so um click id');
  assert.equal(comGclid.conversao.userIdentifiers.length, 1);
  assert.equal(comGclid.conversao.conversionValue, 10);
  assert.equal(comGclid.conversao.currencyCode, 'BRL');
  assert.equal(comGclid.conversao.orderId, 'p1');
  assert.equal(comGclid.conversao.conversionAction, 'customers/1234567890/conversionActions/555');

  const ios = montarConversao({ ...BASE, gbraid: 'B1', email: 'a@b.com' });
  assert.ok('conversao' in ios);
  assert.equal(ios.vinculo, 'gbraid');
  assert.equal(ios.conversao.userIdentifiers, undefined, 'gbraid nao aceita userIdentifiers');

  const web = montarConversao({ ...BASE, wbraid: 'W1' });
  assert.ok('conversao' in web);
  assert.equal(web.vinculo, 'wbraid');

  const lead = montarConversao({ ...BASE, email: 'a@b.com', telefone: '+5511999990000' });
  assert.ok('conversao' in lead);
  assert.equal(lead.vinculo, 'dados do usuário');
  assert.equal(lead.conversao.userIdentifiers.length, 2);

  const semValor = montarConversao({ ...BASE, gclid: 'G1', valor: 5 });
  assert.ok('conversao' in semValor);
  assert.equal(semValor.conversao.conversionValue, undefined, 'valor sem moeda nao vai');

  assert.ok('erro' in montarConversao({ ...BASE }));
});

const CFG = {
  ativo: true,
  customerId: '1234567890',
  loginCustomerId: '9999999999',
  developerToken: 'DEV-TOKEN-SECRETO',
  clientId: 'cliente.apps.googleusercontent.com',
  clientSecret: 'CLIENT-SECRET',
  refreshToken: 'REFRESH-SECRETO',
  conversoes: { Purchase: '555' },
};

function fetchFalso(respostas, chamadas) {
  return async (url, init) => {
    chamadas.push({ url: String(url), init });
    const r = respostas.shift();
    return new Response(r.corpo === undefined ? null : JSON.stringify(r.corpo), { status: r.status });
  };
}

test('envio: validateOnly no teste, partialFailure vira recusa, headers certos', async () => {
  const original = globalThis.fetch;
  const chamadas = [];
  try {
    globalThis.fetch = fetchFalso(
      [
        { status: 200, corpo: { access_token: 'AT-1', expires_in: 3600 } },
        {
          status: 200,
          corpo: {
            partialFailureError: {
              message: 'x',
              details: [{ errors: [{ message: 'O clique e velho demais.', errorCode: { conversionUploadError: 'EXPIRED_CLICK' } }] }],
            },
          },
        },
        { status: 200, corpo: { results: [{}] } },
      ],
      chamadas
    );
    const m = montarConversao({ ...BASE, gclid: 'G1' });
    const r = await enviarConversao({ cfg: CFG, conversao: m.conversao, validar: true });
    assert.equal(r.ok, false);
    assert.equal(r.erro, 'O clique e velho demais. (EXPIRED_CLICK)');
    const up = chamadas[1];
    assert.ok(up.url.endsWith('/v26/customers/1234567890:uploadClickConversions'), up.url);
    const corpo = JSON.parse(up.init.body);
    assert.equal(corpo.validateOnly, true);
    assert.equal(corpo.partialFailure, true);
    assert.equal(up.init.headers['developer-token'], 'DEV-TOKEN-SECRETO');
    assert.equal(up.init.headers['login-customer-id'], '9999999999');
    assert.equal(up.init.headers.Authorization, 'Bearer AT-1');

    // o token fica em cache: a segunda conversao nao pede outro
    const r2 = await enviarConversao({ cfg: CFG, conversao: m.conversao, validar: false });
    assert.equal(r2.ok, true);
    assert.equal(chamadas.length, 3);
  } finally {
    globalThis.fetch = original;
  }
});

test('refresh token vencido: mensagem clara e sem segredo', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = fetchFalso([{ status: 400, corpo: { error: 'invalid_grant', error_description: 'REFRESH-SECRETO' } }], []);
    const outro = { ...CFG, refreshToken: 'OUTRO-REFRESH' };
    const m = montarConversao({ ...BASE, gclid: 'G1' });
    await assert.rejects(
      () => enviarConversao({ cfg: outro, conversao: m.conversao, validar: true }),
      (e) => {
        assert.match(e.message, /refresh token expirou/);
        for (const s of ['OUTRO-REFRESH', 'CLIENT-SECRET', 'DEV-TOKEN-SECRETO', 'REFRESH-SECRETO']) {
          assert.ok(!e.message.includes(s), s);
        }
        return true;
      }
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('conferencia do console: consulta GAQL, sem upload', async () => {
  const original = globalThis.fetch;
  const chamadas = [];
  try {
    globalThis.fetch = fetchFalso(
      [
        { status: 200, corpo: { access_token: 'AT-2', expires_in: 3600 } },
        {
          status: 200,
          corpo: { results: [{ conversionAction: { id: '555', name: 'pix_pago', status: 'ENABLED', type: 'UPLOAD_CLICKS' } }] },
        },
      ],
      chamadas
    );
    const cfg = { ...CFG, refreshToken: 'TERCEIRO' };
    const r = await conferirAcoes(cfg, ['555', 'lixo']);
    assert.equal(r.ok, true);
    assert.deepEqual(r.acoes, [{ id: '555', nome: 'pix_pago', status: 'ENABLED', tipo: 'UPLOAD_CLICKS' }]);
    const busca = chamadas[1];
    assert.ok(busca.url.endsWith('/v26/customers/1234567890/googleAds:search'));
    const q = JSON.parse(busca.init.body).query;
    assert.match(q, /FROM conversion_action WHERE conversion_action\.id IN \(555\)$/);
    assert.ok(!chamadas.some((c) => c.url.includes('uploadClickConversions')));
  } finally {
    globalThis.fetch = original;
  }
});
