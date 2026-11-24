#!/usr/bin/env node
/**
 * Os avisos em balão da Visão geral (pedido do dono de 23/11/2026), em
 * `src/lib/avisos-da-empresa.ts`:
 *
 *   (a) empresa nova: Pixel = erro, veredito de erro, nunca "Tudo funcionando"
 *   (b) Pixel sem token: erro com o porquê e o passo a passo do token
 *   (c) tudo instalado e aceito: "Tudo funcionando"; o Domínio opcional
 *       pendente não atrapalha (fica em `info`)
 *   (d) a Meta recusando: balão de erro com porquê, como resolver e a ação;
 *       recusa que já passou (`aceitouDepois`) não avisa
 *   (e) teste interno e teste da plataforma ficam fora de "Seus eventos";
 *       eventos de outra empresa também
 *   (f) "Seus eventos": rótulo em português ao lado do nome técnico; fila sem
 *       envio automático = atenção; recusa sem aceite = erro
 *   (g) silêncio do site e da plataforma: atenção com o motivo
 *   (h) vendas esperando: atenção com "N vendas esperando você"
 *   (i) dado que não veio (resumo e lista `null`): sem quebrar e sem inventar
 *   (j) nenhum texto com palavra proibida nem "conectado"; todo link é /e/<slug>/…
 *
 * 🔴 Nenhuma rede. O `fetch` global é trocado por um falso que LANÇA antes de
 * qualquer import de src/. Sem ACCESS_TOKEN e sem PIXEL_ID. O processo roda
 * numa pasta temporária e não grava nada.
 *
 * Uso: npm run test:avisos
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/* ---------------- 0. Rede trancada, antes de qualquer import de src/ ---------------- */

globalThis.fetch = async (entrada) => {
  throw new Error(`rede bloqueada pelo teste: ${String(entrada)}`);
};
delete process.env.ACCESS_TOKEN;
delete process.env.PIXEL_ID;

const PASTA = fs.mkdtempSync(path.join(os.tmpdir(), 'avisos-da-empresa-'));
process.chdir(PASTA);

/* ---------------- Harness ---------------- */

let falhas = 0;
function ok(condicao, rotulo, detalhe = '') {
  if (condicao) {
    console.log(`  ok  ${rotulo}`);
  } else {
    falhas += 1;
    console.error(`  FALHOU  ${rotulo}${detalhe ? ` ${detalhe}` : ''}`);
  }
}
const mostra = (v) => JSON.stringify(v);

const { montarChecklist, envioAutomaticoDaEmpresa } = await import(
  new URL('../src/lib/checklist-empresa.ts', import.meta.url).href
);
const { montarAvisosDaEmpresa } = await import(new URL('../src/lib/avisos-da-empresa.ts', import.meta.url).href);

/* ---------------- Fixtures ---------------- */

const SLUG = 'gtech';
const EMPRESA = 'emp_gtech';
const AGORA = Date.parse('2026-11-23T15:00:00.000Z');
const haHoras = (h) => new Date(AGORA - h * 3_600_000).toISOString();

const PIXEL_LIGADO = { id: 'marca_a', pixelId: '1234567890', temToken: true, autoDisparo: true };
const PIXEL_DESLIGADO = { ...PIXEL_LIGADO, autoDisparo: false };
const PIXEL_SEM_TOKEN = { ...PIXEL_LIGADO, temToken: false };
const REGRA_AUTO = { modo: 'auto', ativo: true, marcas: ['marca_a'] };
const SITE = { host: 'loja.com.br' };

const ACEITO = [{ status: 'enviado', httpStatus: 200, eventsReceived: 1, modoTeste: false, marcaId: 'marca_a' }];
const RECUSADO = [{ status: 'erro', httpStatus: 400, modoTeste: false, marcaId: 'marca_a', codigoMeta: 100 }];
const SO_TESTE = [{ status: 'enviado', httpStatus: 200, eventsReceived: 1, modoTeste: true, marcaId: 'marca_a' }];

/**
 * Recorte do catálogo de `meta-events.ts`, com os mesmos rótulos. O módulo de
 * verdade não é importado: ele carrega a biblioteca de ícones inteira e o teste
 * passava de 90 s. A tela passa o `acharEventoPadrao` real.
 */
const CATALOGO = {
  Purchase: { rotuloPt: 'Compra aprovada', descricao: 'Compra concluída.' },
  PageView: { rotuloPt: 'Visita à página', descricao: 'Abriu qualquer página do site.' },
  Lead: { rotuloPt: 'Contato capturado', descricao: 'Capturou um contato.' },
  InitiateCheckout: { rotuloPt: 'Checkout iniciado', descricao: 'O comprador chegou à página de pagamento.' },
};
const catalogo = (nome) => CATALOGO[nome];

let seq = 0;
const item = (parcial = {}) => ({
  id: `i${++seq}`,
  empresaId: EMPRESA,
  recebidoEm: haHoras(1),
  status: 'novo',
  temFbc: false,
  temFbp: false,
  origem: 'webhook',
  ...parcial,
});
const compraAceita = (parcial = {}) =>
  item({ eventoMeta: 'Purchase', status: 'disparado', resultados: ACEITO, ...parcial });
const visitaAceita = (parcial = {}) =>
  item({ eventoMeta: 'PageView', origem: 'tag', status: 'disparado', resultados: ACEITO, ...parcial });

/** Monta a entrada dos avisos com o MESMO checklist que a tela usa. */
function cenario({
  pixels = [],
  dominios = [],
  regras = [],
  itens = [],
  silencios = [],
  resumo = null,
  esperando = 0,
  envio,
} = {}) {
  const checklist = montarChecklist({
    empresa: { slug: SLUG },
    pixels,
    integracoes: { dominios, regras },
    entradas: itens,
    agora: AGORA,
  });
  return {
    checklist,
    entrada: {
      slug: SLUG,
      empresaId: EMPRESA,
      checklist,
      envio: envio === undefined ? envioAutomaticoDaEmpresa(pixels, regras) : envio,
      silencios,
      resumo,
      itens,
      esperando,
      agora: AGORA,
      catalogo,
    },
  };
}

const porId = (lista, id) => lista.find((b) => b.id === id);
const textoDe = (b) =>
  [b.titulo, b.situacao, b.detalhe, b.porque, ...(b.comoResolver ?? []), b.acao?.rotulo].filter(Boolean).join(' | ');
const todos = (a) => [...a.tudoOk, ...a.eventos, ...a.instalar];

/* ---------------- (a) empresa nova ---------------- */

console.log('\n(a) empresa nova, sem nada');
{
  const { entrada } = cenario();
  const a = montarAvisosDaEmpresa(entrada);
  const pixel = porId(a.tudoOk, 'ok-pixel');
  ok(pixel?.tom === 'erro', 'Pixel e token: erro', mostra(pixel));
  ok(/Sem Pixel cadastrado/.test(pixel?.porque ?? ''), 'o porquê diz que não há Pixel', mostra(pixel?.porque));
  ok((pixel?.comoResolver?.length ?? 0) >= 3, 'e traz o passo a passo');
  ok(pixel?.acao?.href === `/e/${SLUG}/pixels`, `a ação leva a /e/${SLUG}/pixels`, mostra(pixel?.acao));
  ok(a.veredito.tom === 'erro', 'veredito de erro', mostra(a.veredito));
  ok(a.veredito.titulo !== 'Tudo funcionando', 'nunca "Tudo funcionando" numa empresa nova');
  ok(a.tudoOk[0]?.tom === 'erro', 'o erro vem primeiro na lista');
  ok(a.instalar.length === 6, 'Como instalar: seis passos');
  ok(a.instalar[0].titulo === '1. Empresa criada' && a.instalar[0].tom === 'ok', 'passo 1 feito');
  ok(porId(a.instalar, 'passo-dominio')?.tom === 'info', 'Domínio próprio pendente: info, nunca erro');
  ok(porId(a.instalar, 'passo-dominio')?.titulo.includes('(opcional)'), 'o Domínio diz que é opcional');
  ok(a.eventos.length === 1 && a.eventos[0].id === 'evento-nenhum', 'Seus eventos: "Nenhum evento chegou ainda"');
}

/* ---------------- (b) Pixel sem token ---------------- */

console.log('\n(b) Pixel sem token');
{
  const { entrada } = cenario({ pixels: [PIXEL_SEM_TOKEN], dominios: [SITE], regras: [REGRA_AUTO] });
  const a = montarAvisosDaEmpresa(entrada);
  const pixel = porId(a.tudoOk, 'ok-pixel');
  ok(pixel?.tom === 'erro', 'Pixel sem token: erro');
  ok(/token de acesso/.test(pixel?.porque ?? ''), 'o porquê fala do token de acesso', mostra(pixel?.porque));
  ok(
    (pixel?.comoResolver ?? []).some((p) => p.includes('Gerar token de acesso')),
    'o passo a passo ensina a gerar o token'
  );
  const envio = porId(a.tudoOk, 'ok-envio');
  ok(envio?.tom === 'atencao', 'envio automático: atenção');
  ok((envio?.comoResolver ?? []).some((p) => p.includes('token')), 'e o que falta é o token');
  ok(
    /^Desligado\. Falta /.test(envio?.situacao ?? '') && !/Envio automático/.test(envio?.situacao ?? ''),
    'a frase não repete o título',
    mostra(envio?.situacao)
  );
}

/* ---------------- (c) tudo funcionando ---------------- */

console.log('\n(c) tudo instalado, a Meta aceitando');
{
  const itens = [compraAceita(), visitaAceita({ recebidoEm: haHoras(0.5) })];
  const { checklist, entrada } = cenario({ pixels: [PIXEL_LIGADO], dominios: [SITE], regras: [REGRA_AUTO], itens });
  const passo = (c) => checklist.passos.find((p) => p.chave === c)?.estado;
  ok(
    ['pixel', 'tag', 'webhook', 'aceito'].every((c) => passo(c) === 'feito'),
    'o checklist da fixture tem Pixel, tag, webhook e aceito feitos',
    mostra(checklist.passos.map((p) => [p.chave, p.estado]))
  );
  const a = montarAvisosDaEmpresa(entrada);
  ok(a.veredito.titulo === 'Tudo funcionando' && a.veredito.tom === 'ok', '"Tudo funcionando"', mostra(a.veredito));
  ok(
    a.tudoOk.every((b) => b.tom === 'ok' || b.tom === 'info'),
    'nenhum balão de erro ou atenção',
    mostra(a.tudoOk.map((b) => [b.id, b.tom]))
  );
  ok(porId(a.tudoOk, 'ok-dominio')?.tom === 'info', 'o Domínio opcional pendente fica em info');
  ok(/Último: há 30 min/.test(porId(a.tudoOk, 'ok-site')?.situacao ?? ''), 'o site diz quando chegou o último', mostra(porId(a.tudoOk, 'ok-site')));
  ok(porId(a.tudoOk, 'ok-fila')?.titulo === 'Fila em dia', 'Fila em dia');
  const compra = porId(a.eventos, 'evento-Purchase');
  ok(compra?.titulo === 'Compra aprovada (Purchase)', 'rótulo em português ao lado do nome técnico', mostra(compra?.titulo));
  ok(compra?.tom === 'ok', 'a compra aceita fica ok');
  ok(/plataforma de vendas/.test(compra?.detalhe ?? ''), 'diz de onde vem', mostra(compra?.detalhe));

  // Sem nenhum aceite, não pode ser "Tudo funcionando", nem com o resto feito.
  const semAceite = cenario({
    pixels: [PIXEL_LIGADO],
    dominios: [SITE],
    regras: [REGRA_AUTO],
    itens: [item({ eventoMeta: 'Purchase' }), item({ eventoMeta: 'PageView', origem: 'tag' })],
    esperando: 0,
  });
  const b = montarAvisosDaEmpresa(semAceite.entrada);
  ok(b.veredito.titulo !== 'Tudo funcionando', 'sem evento aceito, nunca "Tudo funcionando"', mostra(b.veredito));
}

/* ---------------- (d) a Meta recusando ---------------- */

console.log('\n(d) a Meta recusando');
{
  const itens = [item({ eventoMeta: 'Purchase', status: 'carregado', resultados: RECUSADO })];
  const resumo = {
    porEventoMeta: [{ eventoMeta: 'Purchase', recebidos: 3, aceitos: 0 }],
    recusasPorPixel: [
      { marcaId: 'marca_a', recusados: 3, codigo: 190, ultimaRecusaEm: haHoras(2), aceitouDepois: false },
    ],
  };
  const { entrada } = cenario({ pixels: [PIXEL_LIGADO], dominios: [SITE], regras: [REGRA_AUTO], itens, resumo });
  const a = montarAvisosDaEmpresa(entrada);
  const recusa = porId(a.tudoOk, 'ok-meta-marca_a');
  ok(recusa?.tom === 'erro', 'balão de erro da recusa', mostra(recusa));
  ok(recusa?.titulo === 'A Meta está recusando eventos', 'título claro');
  ok(/3 envios/.test(recusa?.situacao ?? '') && /há 2 h/.test(recusa?.situacao ?? ''), 'diz quantos e quando', mostra(recusa?.situacao));
  ok((recusa?.porque ?? '').length > 10, 'tem o porquê (o erro da Meta traduzido)', mostra(recusa?.porque));
  ok((recusa?.comoResolver ?? []).some((p) => p.includes('Trocar o token')), 'ensina a trocar o token');
  ok(recusa?.acao?.rotulo === 'Trocar o token' && recusa.acao.href === `/e/${SLUG}/pixels`, 'a ação é trocar o token');
  ok(a.veredito.tom === 'erro', 'veredito de erro');
  ok(!JSON.stringify(recusa).includes('marca_a') || recusa.id === 'ok-meta-marca_a', 'o id interno do Pixel só aparece no id');
  ok(!textoDe(recusa).includes('marca_a'), 'nenhum texto de tela mostra o id interno');
  const compra = porId(a.eventos, 'evento-Purchase');
  ok(compra?.tom === 'erro', 'Seus eventos: compra só recusada = erro', mostra(compra));
  ok(/No período: 3 recebidos, 0 aceitos/.test(compra?.situacao ?? ''), 'usa a contagem do período', mostra(compra?.situacao));

  // Erro que não é de token: a ação manda ver os recusados.
  const dado = cenario({
    pixels: [PIXEL_LIGADO],
    dominios: [SITE],
    regras: [REGRA_AUTO],
    itens,
    resumo: { ...resumo, recusasPorPixel: [{ ...resumo.recusasPorPixel[0], codigo: 100 }] },
  });
  const r2 = porId(montarAvisosDaEmpresa(dado.entrada).tudoOk, 'ok-meta-marca_a');
  ok(r2?.acao?.href === `/e/${SLUG}/eventos?vista=fila`, 'erro de dado: a ação abre a Fila', mostra(r2?.acao));

  // A recusa já passou: nada de balão de recusa.
  const passou = cenario({
    pixels: [PIXEL_LIGADO],
    dominios: [SITE],
    regras: [REGRA_AUTO],
    itens: [...itens, compraAceita()],
    resumo: { ...resumo, recusasPorPixel: [{ ...resumo.recusasPorPixel[0], aceitouDepois: true }] },
  });
  const c = montarAvisosDaEmpresa(passou.entrada);
  ok(!c.tudoOk.some((b) => b.id.startsWith('ok-meta-')), 'recusa com aceite depois não avisa');
}

/* ---------------- (e) teste interno fora ---------------- */

console.log('\n(e) teste interno, teste da plataforma e outra empresa ficam fora');
{
  const itens = [
    compraAceita({ testeInterno: true }),
    compraAceita({ testePlataforma: true }),
    compraAceita({ empresaId: 'outra' }),
  ];
  const { entrada } = cenario({ pixels: [PIXEL_LIGADO], dominios: [SITE], regras: [REGRA_AUTO], itens });
  const a = montarAvisosDaEmpresa(entrada);
  ok(a.eventos.length === 1 && a.eventos[0].id === 'evento-nenhum', 'Seus eventos vazio', mostra(a.eventos.map((b) => b.id)));
  ok(a.veredito.titulo !== 'Tudo funcionando', 'teste interno não faz "Tudo funcionando"');

  // Empresa padrão: item sem empresaId conta como 'default'.
  const padrao = cenario({ itens: [compraAceita({ empresaId: undefined })] });
  const p = montarAvisosDaEmpresa({ ...padrao.entrada, empresaId: 'default' });
  ok(p.eventos.some((b) => b.id === 'evento-Purchase'), 'item sem empresaId é da empresa padrão');
}

/* ---------------- (f) Seus eventos ---------------- */

console.log('\n(f) Seus eventos');
{
  const itens = [
    item({ eventoMeta: 'Purchase' }),
    item({ eventoMeta: 'Purchase' }),
    item({ eventoMeta: 'Lead', status: 'ignorado' }),
    item({ eventoMeta: 'InitiateCheckout', status: 'disparado', resultados: SO_TESTE }),
    visitaAceita({ recebidoEm: haHoras(30) }),
    item({ evento: 'evento_custom_x' }),
  ];
  const { entrada } = cenario({ pixels: [PIXEL_DESLIGADO], dominios: [SITE], regras: [REGRA_AUTO], itens });
  const a = montarAvisosDaEmpresa(entrada);
  const compra = porId(a.eventos, 'evento-Purchase');
  ok(compra?.tom === 'atencao', 'compra na Fila sem envio automático: atenção', mostra(compra));
  ok(/envio automático não está ligado/.test(compra?.porque ?? ''), 'o porquê é o envio automático', mostra(compra?.porque));
  ok(porId(a.eventos, 'evento-Lead')?.tom === 'info', 'evento só ignorado: info');
  ok(porId(a.eventos, 'evento-InitiateCheckout')?.tom === 'atencao', 'só em teste: atenção');
  ok(
    /código de teste/.test(porId(a.eventos, 'evento-InitiateCheckout')?.porque ?? ''),
    'e explica o código de teste'
  );
  const visita = porId(a.eventos, 'evento-PageView');
  ok(visita?.tom === 'info' && /24 h/.test(visita?.porque ?? ''), 'aceito, mas parado há mais de 24 h: info', mostra(visita));
  ok(/do site/.test(visita?.detalhe ?? ''), 'a visita vem do site');
  ok(
    porId(a.eventos, 'evento-evento_custom_x')?.titulo === 'Evento próprio (evento_custom_x)',
    'evento fora do catálogo: "Evento próprio" e o nome técnico',
    mostra(porId(a.eventos, 'evento-evento_custom_x')?.titulo)
  );
  const ordem = a.eventos.map((b) => b.tom);
  const peso = { erro: 0, atencao: 1, ok: 2, info: 3 };
  ok(
    ordem.every((t, i) => i === 0 || peso[ordem[i - 1]] <= peso[t]),
    'ordem: erro, atenção, ok, info',
    mostra(ordem)
  );
}

/* ---------------- (f2) parte aceita, parte não ---------------- */

console.log('\n(f2) parte aceita, parte não; nome da plataforma; visita parada');
{
  const itens = [
    compraAceita(),
    compraAceita(),
    compraAceita(),
    item({ eventoMeta: 'Purchase', status: 'disparado', resultados: RECUSADO }),
    item({ eventoMeta: 'Purchase' }),
    item({ evento: 'checkout_abandoned', status: 'ignorado', recebidoEm: haHoras(48) }),
    item({ eventoMeta: 'PageView', status: 'disparado', resultados: ACEITO, recebidoEm: haHoras(48) }),
    item({ eventoMeta: 'Lead', status: 'disparado', resultados: ACEITO, recebidoEm: haHoras(48) }),
    item({ eventoMeta: 'Lead', status: 'ignorado', recebidoEm: haHoras(48) }),
  ];
  const { entrada } = cenario({ pixels: [PIXEL_DESLIGADO], dominios: [SITE], regras: [REGRA_AUTO], itens });
  const a = montarAvisosDaEmpresa(entrada);

  const compra = porId(a.eventos, 'evento-Purchase');
  ok(compra?.tom === 'atencao', 'compra com parte recusada e parte na Fila: atenção', mostra(compra));
  ok(
    /2 de 5 não foram aceitos: 1 recusado pela Meta, 1 esperando na Fila\. Os outros foram aceitos\./.test(compra?.porque ?? ''),
    'o porquê diz quantos e por quê',
    mostra(compra?.porque)
  );
  ok(
    (compra?.comoResolver ?? []).some((p) => /motivo/.test(p)) && (compra?.comoResolver ?? []).some((p) => /Fila/.test(p)),
    'os passos mandam ler o motivo e enviar da Fila',
    mostra(compra?.comoResolver)
  );
  ok(compra?.acao?.rotulo === 'Ver os recusados', 'a ação abre os recusados', mostra(compra?.acao));

  const carrinho = porId(a.eventos, 'evento-checkout_abandoned');
  ok(
    carrinho?.titulo === 'Carrinho abandonado (checkout_abandoned)',
    'nome da plataforma em português',
    mostra(carrinho?.titulo)
  );

  const visita = porId(a.eventos, 'evento-PageView');
  ok(!/numa venda/.test(visita?.porque ?? ''), 'visita parada não fala em venda', mostra(visita?.porque));

  const lead = porId(a.eventos, 'evento-Lead');
  ok(lead?.tom === 'info', 'lead parado com um ignorado: info', mostra(lead));
  ok(
    /1 de 2 não foi aceito: 1 ignorado por uma regra\./.test(lead?.porque ?? ''),
    'e explica o ignorado sem pedir ação',
    mostra(lead?.porque)
  );
}

/* ---------------- (g) silêncio ---------------- */

console.log('\n(g) nada chega pelo site ou pela plataforma');
{
  const itens = [compraAceita({ recebidoEm: haHoras(30) }), visitaAceita({ recebidoEm: haHoras(30) })];
  const silencios = [
    { origem: 'site', horas: 30, titulo: 'Nada chega pelo site há 30 h', corpo: 'x' },
    { origem: 'plataforma', horas: 30, titulo: 'Nada chega pela plataforma há 30 h', corpo: 'x' },
  ];
  const { entrada } = cenario({ pixels: [PIXEL_LIGADO], dominios: [SITE], regras: [REGRA_AUTO], itens, silencios });
  const a = montarAvisosDaEmpresa(entrada);
  const site = porId(a.tudoOk, 'ok-site');
  const plataforma = porId(a.tudoOk, 'ok-plataforma');
  ok(site?.tom === 'atencao' && site.situacao === 'Nada chega pelo site há 30 h', 'site: atenção com o título do silêncio');
  ok(/tag saiu do site/.test(site?.porque ?? ''), 'site: o porquê');
  ok(site?.acao?.href === `/e/${SLUG}/fontes`, 'site: abre a Instalação');
  ok(plataforma?.tom === 'atencao' && /webhook/.test(plataforma?.porque ?? ''), 'plataforma: atenção com o porquê');
  ok(
    (plataforma?.comoResolver ?? []).some((p) => p.includes('nada precisa ser feito')),
    'plataforma: diz que sem venda nada precisa ser feito'
  );
  ok(a.veredito.tom === 'atencao', 'só atenção: veredito de atenção', mostra(a.veredito));
}

/* ---------------- (h) vendas esperando ---------------- */

console.log('\n(h) vendas esperando');
{
  const itens = [compraAceita()];
  const { entrada } = cenario({ pixels: [PIXEL_LIGADO], dominios: [SITE], regras: [REGRA_AUTO], itens, esperando: 3 });
  const fila = porId(montarAvisosDaEmpresa(entrada).tudoOk, 'ok-fila');
  ok(fila?.tom === 'atencao' && fila.titulo === '3 vendas esperando você', '"3 vendas esperando você"', mostra(fila));
  ok(fila?.acao?.href === `/e/${SLUG}/eventos?vista=fila`, 'abre a Fila');
}

/* ---------------- (i) dado que não veio ---------------- */

console.log('\n(i) resumo e lista que não vieram');
{
  const { entrada } = cenario({ pixels: [PIXEL_LIGADO], dominios: [SITE], regras: [REGRA_AUTO] });
  const a = montarAvisosDaEmpresa({ ...entrada, resumo: null, itens: null, esperando: null, envio: null });
  ok(a.eventos.length === 0, 'Seus eventos: nada (a tela diz que está carregando)');
  ok(!a.tudoOk.some((b) => b.id === 'ok-fila'), 'sem a lista, nenhum balão da Fila');
  ok(!a.tudoOk.some((b) => b.id === 'ok-envio'), 'sem os Pixels lidos, nenhum balão do envio');
}

/* ---------------- (j) vocabulário e links ---------------- */

console.log('\n(j) vocabulário e links em todos os cenários');
{
  const A = '(?<![\\p{L}\\p{N}_])';
  const Z = '(?![\\p{L}\\p{N}_])';
  const termo = (f) => new RegExp(`${A}(?:${f})${Z}`, 'iu');
  const PROIBIDAS = [
    termo('caixa de entrada'),
    new RegExp(`${A}dispar(?!idade)[\\p{L}]*`, 'iu'),
    termo('marcas?'),
    termo('destinos?'),
    termo('fontes? de dados'),
    termo('roteamentos?'),
    termo('domínios? autorizados?'),
    termo('retornos'),
    termo('testes? da equipe'),
    termo('integrações'),
    /sobrevive ao Safari/iu,
    new RegExp(`${A}criptograf[\\p{L}]*`, 'iu'),
    termo('conectad[oa]s?'),
  ];
  const cenarios = [
    cenario(),
    cenario({ pixels: [PIXEL_SEM_TOKEN] }),
    cenario({ pixels: [PIXEL_DESLIGADO], dominios: [SITE], itens: [item({ eventoMeta: 'Purchase' })], esperando: 1 }),
    cenario({
      pixels: [PIXEL_LIGADO],
      dominios: [SITE],
      regras: [REGRA_AUTO],
      itens: [compraAceita(), visitaAceita()],
      silencios: [{ origem: 'site', horas: 30, titulo: 'Nada chega pelo site há 30 h', corpo: 'x' }],
      resumo: {
        porEventoMeta: [],
        recusasPorPixel: [{ marcaId: 'marca_a', recusados: 1, codigo: 200, ultimaRecusaEm: haHoras(1), aceitouDepois: false }],
      },
    }),
  ];
  const ruins = [];
  const linksRuins = [];
  for (const { entrada } of cenarios) {
    const a = montarAvisosDaEmpresa(entrada);
    for (const b of todos(a)) {
      const t = textoDe(b);
      for (const re of PROIBIDAS) if (re.test(t)) ruins.push(`${b.id}: ${re} em "${t}"`);
      if (b.acao && !b.acao.href.startsWith(`/e/${SLUG}`)) linksRuins.push(`${b.id}: ${b.acao.href}`);
    }
    for (const re of PROIBIDAS) if (re.test(`${a.veredito.titulo} ${a.veredito.frase}`)) ruins.push(`veredito: ${re}`);
  }
  ok(ruins.length === 0, 'nenhuma palavra proibida nem "conectado"', ruins.join('\n'));
  ok(linksRuins.length === 0, `todo link leva a /e/${SLUG}/…`, linksRuins.join('\n'));
  ok(
    cenarios.every(({ entrada }) => montarAvisosDaEmpresa(entrada).tudoOk.every((b) => b.tom === 'ok' || b.tom === 'info' || (b.porque && b.comoResolver?.length))),
    'todo balão de erro ou atenção tem o porquê e como resolver'
  );
}

/* ---------------- Fim ---------------- */

process.chdir(os.tmpdir()); // no Windows, a pasta em uso não sai
fs.rmSync(PASTA, { recursive: true, force: true });
if (falhas > 0) {
  console.error(`\nAvisos da empresa: ${falhas} falha(s).`);
  process.exit(1);
}
console.log('\nAvisos da empresa: tudo certo.');
