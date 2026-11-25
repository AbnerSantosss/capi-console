import { NextRequest, NextResponse } from 'next/server';
import { montarEvento, validar, enviarParaMeta } from '@/lib/meta-capi';
import { lerIntegracoes, listarMarcas } from '@/lib/config-store';
import { empresaParaEscrita } from '@/lib/empresa-ativa';
import { exigirSessao } from '@/lib/sessao';
import { ehCodigoDeTeste } from '@/lib/dados-de-teste';
import { erroDeRota } from '@/lib/erro-api';
import { SEM_RESPOSTA_DA_META, lerErroDaMeta, textoDoErroDaMeta } from '@/lib/erro-meta';
import { parseWebhook, eventoDeduzidoDoNome } from '@/lib/parser';
import { opcoesDeMoedaDaEmpresa } from '@/lib/moeda';
import { decidirPelaRegra } from '@/lib/decisao-da-regra';
import { montarEntradaDoDisparo, erroDeMoeda } from '@/lib/entrada-do-disparo';
import { eventoExtraDoPrimeiroDeposito, eventIdDoExtra } from '@/lib/primeiro-deposito';
import {
  CENARIOS_DE_WEBHOOK,
  ehCenarioDeWebhook,
  gerarJogadorDeTeste,
  jogadorDeTesteValido,
  payloadDoCenario,
} from '@/lib/webhooks-de-teste';

const erro = (mensagem: string, status: number) =>
  NextResponse.json({ ok: false, erro: mensagem }, { status });

/** O resultado de UM evento da Meta saído do webhook de teste. */
interface EventoDoTeste {
  evento: string;
  eventId: string | null;
  /** `principal` = o evento da regra; `extra` = o da primeira compra. */
  papel: 'principal' | 'extra';
  enviado: boolean;
  ok: boolean;
  httpStatus: number | null;
  eventsReceived: number;
  fbtraceId: string | null;
  erro: string | null;
}

/**
 * POST /api/testar-webhook — simula UM webhook da plataforma (formato da
 * Globaltech) e manda à Meta o que o recebimento real mandaria, SEMPRE em
 * modo teste.
 *
 * O caminho é o do recebimento real, com as mesmas peças:
 *  `payloadDoCenario` (mesmas chaves e tipos do webhook) → `parseWebhook` →
 *  `decidirPelaRegra` (a régua do webhook-handler) → evento extra da primeira
 *  compra (`eventoExtraDoPrimeiroDeposito`, como o `dispararItem`) →
 *  `montarEntradaDoDisparo` (a montagem do auto-dispatch) → `validar`.
 * O evento chega à Meta com o NOME que a regra escolhe (ex.: Purchase,
 * FirstPurchase); a única diferença do real é o `test_event_code`.
 *
 * O que esta rota NUNCA faz:
 *  - enviar sem `test_event_code` válido (`TEST…`): 400 e nada sai;
 *  - aceitar payload vindo de fora: o corpo só escolhe o cenário e o jogador
 *    de teste, que é conferido (`jogadorDeTesteValido`); o payload é montado
 *    aqui, com e-mail `@example.com` e dados falsos;
 *  - passar pela caixa de entrada, pelo dedup, pelo CRM, pelo histórico de
 *    disparos ou pelo enriquecimento do perfil guardado: um teste não entra
 *    nas métricas e não herda dado de cliente real;
 *  - devolver o token.
 *
 * Um cenário por chamada; a tela manda a sequência, um por vez.
 *
 * Corpo: `{ cenario, brandId, testEventCode?, jogador?, simular? }`.
 * `simular: true` monta e valida tudo e não envia nada.
 *
 * Respostas: 401 sem sessão; 409 aba e navegador em empresas diferentes;
 * 400 pedido inválido; 404 Pixel que não é da empresa ativa; 200 com o
 * resultado (cada evento diz se a Meta aceitou); 502 sem resposta da Meta.
 */
export async function POST(request: NextRequest) {
  try {
    exigirSessao(request);
    const empresaId = await empresaParaEscrita(request, 'enviar');
    const body = await request.json().catch(() => null);

    const cenario = body?.cenario;
    if (!ehCenarioDeWebhook(cenario)) {
      return erro(`Cenário desconhecido. Use um destes: ${CENARIOS_DE_WEBHOOK.join(', ')}.`, 400);
    }

    const brandId = typeof body?.brandId === 'string' ? body.brandId.trim() : '';
    if (!brandId) return erro('Escolha o Pixel.', 400);

    const marca = (await listarMarcas(empresaId)).find((m) => m.id === brandId);
    if (!marca) {
      return erro(
        'Este Pixel não existe ou não é da empresa ativa. Recarregue a página e escolha de novo.',
        404
      );
    }

    const simular = body?.simular === true;
    const pixelId = (marca.pixelId || '').trim();
    const accessToken = (marca.accessToken || '').trim();
    if (!simular && (!pixelId || !accessToken)) {
      return erro('Este Pixel não tem ID ou token de acesso. Complete o cadastro em Pixels.', 400);
    }

    const doCorpo = typeof body?.testEventCode === 'string' ? body.testEventCode.trim() : '';
    const testEventCode = doCorpo || String(marca.testCode ?? '').trim();
    if (!simular && !ehCodigoDeTeste(testEventCode)) {
      return erro(
        'Informe o código de teste. Copie em Gerenciador de Eventos → Testar eventos (começa com TEST).',
        400
      );
    }

    const agora = Date.now();
    let jogador = gerarJogadorDeTeste(agora);
    if (body?.jogador !== undefined) {
      if (!jogadorDeTesteValido(body.jogador)) {
        return erro('O jogador de teste veio alterado. Recarregue a página e comece de novo.', 400);
      }
      jogador = body.jogador;
    }

    const cfg = await lerIntegracoes(empresaId);
    const opcoesDeMoeda = opcoesDeMoedaDaEmpresa(cfg);

    // O payload, com a moeda e o domínio que ESTA empresa recebe de verdade.
    const payload = payloadDoCenario(cenario, jogador, {
      agora,
      dominio: cfg.tag?.dominios?.[0]?.host,
      moeda: opcoesDeMoeda.moedaDoCifrao ? '$' : 'R$',
      userAgent: request.headers.get('user-agent') ?? undefined,
    });

    const r = parseWebhook(JSON.stringify(payload), opcoesDeMoeda);
    const nomeOriginal = r.eventoOrigem ?? (typeof payload.event === 'string' ? payload.event : undefined);
    const decisao = decidirPelaRegra({
      cfg,
      nomeOriginal,
      evento: r.eventName,
      eventoDeduzido: eventoDeduzidoDoNome(r),
      ignorarPeloParser: r.ignorar,
      pagamentoNaoConfirmado: r.pagamentoNaoConfirmado,
    });

    const resumoDaRegra = decisao.regra
      ? {
          id: decisao.regra.id,
          eventoOrigem: decisao.regra.eventoOrigem,
          modo: decisao.regra.modo,
          eventoMeta: decisao.regra.eventoMeta ?? null,
          eventoNoPrimeiroDeposito: decisao.regra.eventoNoPrimeiroDeposito ?? null,
        }
      : null;
    const pixelNaRegra = decisao.marcas.includes(brandId);

    const base = {
      cenario,
      eventoDaOrigem: nomeOriginal ?? null,
      payload,
      regra: resumoDaRegra,
      modo: decisao.modo,
      pixelNaRegra,
      simulado: simular,
    };

    // Sem evento (ou a regra manda ignorar): o real não manda nada, o teste também não.
    if (decisao.modo === 'ignorar' || !decisao.eventoMeta) {
      const motivo = r.pagamentoNaoConfirmado
        ? 'o pagamento não está confirmado (status não pago)'
        : decisao.regra
          ? `a regra de ${decisao.regra.eventoOrigem} está em "ignorar"`
          : 'não há regra para este evento nem evento padrão da Meta';
      return NextResponse.json({
        ok: false,
        ...base,
        eventos: [] as EventoDoTeste[],
        aviso: `Nada foi enviado: ${motivo}. No recebimento real este webhook também não iria à Meta.`,
      });
    }

    // O principal e, na primeira compra, o extra — como o `dispararItem`.
    const fila: { evento: string; papel: 'principal' | 'extra'; campos: Record<string, string | boolean> }[] = [
      { evento: decisao.eventoMeta, papel: 'principal', campos: r.fields },
    ];
    const extra = eventoExtraDoPrimeiroDeposito({
      regra: decisao.regra,
      eventoMeta: decisao.eventoMeta,
      payload,
    });
    if (extra) {
      const campos = { ...r.fields };
      const idExtra = eventIdDoExtra(typeof campos.eventId === 'string' ? campos.eventId : undefined);
      if (idExtra) campos.eventId = idExtra;
      else delete campos.eventId;
      fila.push({ evento: extra, papel: 'extra', campos });
    }

    const eventos: EventoDoTeste[] = [];
    for (const item of fila) {
      const { eventInput, moeda } = montarEntradaDoDisparo({
        campos: item.campos,
        eventoMeta: item.evento,
        empresaId,
        cfg,
      });
      const evento = montarEvento(eventInput);
      const erros = validar(evento);
      const erroMoeda = erroDeMoeda(moeda, item.campos);
      if (erroMoeda) erros.push(erroMoeda);

      const linha: EventoDoTeste = {
        evento: item.evento,
        eventId: evento.event_id ? String(evento.event_id) : null,
        papel: item.papel,
        enviado: false,
        ok: false,
        httpStatus: null,
        eventsReceived: 0,
        fbtraceId: null,
        erro: erros.length ? erros.join(' · ') : null,
      };
      if (erros.length || simular) {
        eventos.push(linha);
        continue;
      }

      let resp: Awaited<ReturnType<typeof enviarParaMeta>>;
      try {
        resp = await enviarParaMeta({
          pixelId,
          accessToken,
          testEventCode,
          apiVersion: process.env.API_VERSION,
          evento,
        });
      } catch {
        eventos.push({ ...linha, erro: SEM_RESPOSTA_DA_META });
        if (eventos.every((e) => !e.enviado)) return erro(SEM_RESPOSTA_DA_META, 502);
        continue;
      }

      const resposta = resp.resposta ?? {};
      const falha = (resposta.error ?? null) as { fbtrace_id?: string } | null;
      const eventsReceived = Number(resposta.events_received ?? 0);
      const fbtraceId = String(resposta.fbtrace_id ?? falha?.fbtrace_id ?? '') || null;
      const ok = resp.httpStatus >= 200 && resp.httpStatus < 300 && eventsReceived > 0;

      // Uma linha só, sem token e sem dado de cliente (o jogador é de teste, mas o hábito fica).
      console.log(
        `[TESTE-WEBHOOK] ${cenario} -> ${item.evento} pixel=${pixelId} http=${resp.httpStatus} recebidos=${eventsReceived}` +
          (fbtraceId ? ` fbtrace=${fbtraceId}` : '')
      );

      eventos.push({
        ...linha,
        enviado: true,
        ok,
        httpStatus: resp.httpStatus,
        eventsReceived,
        fbtraceId,
        erro: ok ? null : textoDoErroDaMeta(lerErroDaMeta(resposta)),
      });
    }

    return NextResponse.json({
      ok: !simular && eventos.length > 0 && eventos.every((e) => e.ok),
      ...base,
      eventos,
      aviso: null,
    });
  } catch (e) {
    return erroDeRota(e, 'Não foi possível testar o webhook. Recarregue a página e tente de novo.');
  }
}
