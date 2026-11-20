#!/usr/bin/env node
/**
 * GA4 pelo Measurement Protocol e a configuracao do Google (19/11/2026).
 *
 * O que este teste segura:
 *   - com o cookie _ga capturado pela tag, o evento cai na sessao da visita
 *     (client_id e session_id do navegador);
 *   - sem _ga, o client id derivado e estavel e nao revela o e-mail;
 *   - user_id nunca e e-mail; valor sem moeda nao sai;
 *   - timestamp fora da janela de 72 h nao vai (o GA4 recusaria o evento);
 *   - o modo teste usa o endpoint de validacao e le as mensagens dele;
 *   - a tela nunca recebe segredo, e segredo vazio no PUT mantem o gravado.
 * Nenhum evento e enviado ao Google: o fetch e trocado por um falso.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientIdDerivado, clientIdValido, enviarGa4, montarCorpoGa4 } from '../src/lib/ga4-mp.ts';
import { mascararGoogle, mesclarGoogle } from '../src/lib/google-config.ts';

const AGORA = 1_763_500_000_000; // ms

test('com o cookie _ga, o evento vai na sessao do navegador', () => {
  const r = montarCorpoGa4({
    nome: 'pix_pago',
    gaClientId: '123456789.1763400000',
    gaSessionId: '1763500000',
    externalId: 'u-42',
    valor: 10.456,
    moeda: 'USD',
    transactionId: 'pedido-1',
    eventTime: AGORA / 1000 - 60,
    ip: '200.1.2.3',
    userAgent: 'Mozilla/5.0',
    agora: AGORA,
  });
  assert.ok('corpo' in r);
  assert.equal(r.vinculo, 'cookie _ga');
  assert.equal(r.corpo.client_id, '123456789.1763400000');
  assert.equal(r.corpo.user_id, 'u-42');
  const p = r.corpo.events[0].params;
  assert.equal(r.corpo.events[0].name, 'pix_pago');
  assert.equal(p.session_id, 1763500000);
  assert.equal(p.value, 10.46);
  assert.equal(p.currency, 'USD');
  assert.equal(p.transaction_id, 'pedido-1');
  assert.equal(p.engagement_time_msec, 1);
  assert.equal(r.corpo.timestamp_micros, (AGORA / 1000 - 60) * 1_000_000);
  assert.equal(r.corpo.ip_override, '200.1.2.3');
  assert.equal(r.corpo.user_agent, 'Mozilla/5.0');
});

test('sem _ga, client id derivado, estavel e sem o e-mail', () => {
  const a = montarCorpoGa4({ nome: 'cadastro', email: 'Cliente@Exemplo.com', gaSessionId: '1763500000', agora: AGORA });
  const b = montarCorpoGa4({ nome: 'cadastro', email: 'cliente@exemplo.com ', agora: AGORA });
  assert.ok('corpo' in a && 'corpo' in b);
  assert.equal(a.corpo.client_id, b.corpo.client_id);
  assert.equal(a.vinculo, 'id derivado do cliente');
  assert.ok(clientIdValido(a.corpo.client_id), a.corpo.client_id);
  assert.ok(!JSON.stringify(a.corpo).includes('exemplo'), 'o e-mail nao vai no corpo');
  assert.equal(a.corpo.user_id, undefined, 'e-mail nao vira user_id');
  assert.equal(a.corpo.events[0].params.session_id, undefined, 'sessao sem o _ga nao serve');
  assert.notEqual(clientIdDerivado('a@x.com'), clientIdDerivado('b@x.com'));
});

test('cookie _ga fora do formato e ignorado; sem nada nao sai', () => {
  const r = montarCorpoGa4({ nome: 'x', gaClientId: 'lixo', externalId: 'u-1', agora: AGORA });
  assert.ok('corpo' in r);
  assert.notEqual(r.corpo.client_id, 'lixo');
  const nada = montarCorpoGa4({ nome: 'x', agora: AGORA });
  assert.ok('erro' in nada);
});

test('user_id com @ nao vai; valor sem moeda nao vai; timestamp velho nao vai', () => {
  const r = montarCorpoGa4({
    nome: 'FTD',
    externalId: 'cliente@exemplo.com',
    valor: 50,
    eventTime: AGORA / 1000 - 80 * 3600,
    agora: AGORA,
  });
  assert.ok('corpo' in r);
  assert.equal(r.corpo.user_id, undefined);
  assert.equal(r.corpo.events[0].params.value, undefined);
  assert.equal(r.corpo.events[0].params.currency, undefined);
  assert.equal(r.corpo.timestamp_micros, undefined);
});

test('envio: modo teste usa /debug e le as mensagens; producao usa /mp/collect', async () => {
  const original = globalThis.fetch;
  const chamadas = [];
  try {
    globalThis.fetch = async (url, init) => {
      chamadas.push({ url: String(url), corpo: JSON.parse(init.body) });
      if (String(url).includes('/debug/')) {
        return new Response(
          JSON.stringify({ validationMessages: [{ fieldPath: 'events[0].name', description: 'nome invalido' }] }),
          { status: 200 }
        );
      }
      return new Response(null, { status: 204 });
    };
    const corpo = { client_id: '1.1763400000', events: [{ name: 'pix_pago', params: {} }] };
    const t = await enviarGa4({ measurementId: 'G-TESTE123', apiSecret: 'segredo-x', corpo, validar: true });
    assert.equal(t.ok, false);
    assert.deepEqual(t.mensagens, ['events[0].name: nome invalido']);
    assert.ok(chamadas[0].url.startsWith('https://www.google-analytics.com/debug/mp/collect?measurement_id=G-TESTE123'));
    const p = await enviarGa4({ measurementId: 'G-TESTE123', apiSecret: 'segredo-x', corpo, validar: false });
    assert.equal(p.ok, true);
    assert.equal(p.httpStatus, 204);
    assert.ok(chamadas[1].url.startsWith('https://www.google-analytics.com/mp/collect?'));
  } finally {
    globalThis.fetch = original;
  }
});

test('configuracao: a tela nunca recebe segredo', () => {
  const m = mascararGoogle({
    ga4: { ativo: true, measurementId: 'G-ABC123', apiSecret: 'segredo-ga4', eventos: { Purchase: 'pix_pago' } },
    ads: {
      ativo: false,
      customerId: '1234567890',
      developerToken: 'dev-token',
      clientId: 'cliente.apps.googleusercontent.com',
      clientSecret: 'cs',
      refreshToken: 'rt',
      conversoes: { Purchase: '111' },
    },
  });
  const txt = JSON.stringify(m);
  for (const s of ['segredo-ga4', 'dev-token', '"cs"', '"rt"']) assert.ok(!txt.includes(s), s);
  assert.equal(m.ga4.temApiSecret, true);
  assert.equal(m.ads.temRefreshToken, true);
  assert.equal(m.ads.versaoApi, 'v26');
});

test('configuracao: segredo vazio mantem o gravado; validacoes em portugues', () => {
  const atual = {
    ga4: { ativo: true, measurementId: 'G-ABC123', apiSecret: 'segredo-ga4', eventos: { Purchase: 'pix_pago' } },
  };
  const { google, erros } = mesclarGoogle(atual, { ga4: { apiSecret: '', eventos: { FirstDeposit: 'FTD' } } });
  assert.deepEqual(erros, []);
  assert.equal(google.ga4.apiSecret, 'segredo-ga4');
  assert.deepEqual(google.ga4.eventos, { FirstDeposit: 'FTD' });

  const ruim = mesclarGoogle(undefined, {
    ga4: { ativo: true, measurementId: 'UA-1', eventos: { Purchase: 'ga_compra', Lead: '1x' } },
    ads: { ativo: true, customerId: '123-456-789', conversoes: { Purchase: 'abc' }, versaoApi: '26' },
  });
  assert.ok(ruim.erros.some((e) => e.includes('G-')));
  assert.ok(ruim.erros.some((e) => e.includes('ga_')));
  assert.ok(ruim.erros.some((e) => e.includes('Lead')));
  assert.ok(ruim.erros.some((e) => e.includes('chave secreta')));
  assert.ok(ruim.erros.some((e) => e.includes('10 dígitos')));
  assert.ok(ruim.erros.some((e) => e.includes('v26')));
  assert.ok(ruim.erros.some((e) => e.includes('ctId')));
  assert.ok(ruim.erros.some((e) => e.includes('refresh token')));

  const ok = mesclarGoogle(undefined, { ads: { customerId: '123-456-7890', conversoes: { Purchase: ' 987 ' } } });
  assert.equal(ok.google.ads.customerId, '1234567890');
  assert.equal(ok.google.ads.conversoes.Purchase, '987');
});
