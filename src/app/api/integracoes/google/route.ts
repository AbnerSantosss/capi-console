import { NextRequest, NextResponse } from 'next/server';

import { atualizarIntegracoes, lerIntegracoes } from '@/lib/config-store';
import { empresaDaRequisicao, empresaParaEscrita } from '@/lib/empresa-ativa';
import { exigirSessao } from '@/lib/sessao';
import { erroDeRota, respostaErro } from '@/lib/erro-api';
import { mascararGoogle, mesclarGoogle, type EntradaGoogle } from '@/lib/google-config';
import { clientIdDerivado, enviarGa4 } from '@/lib/ga4-mp';
import { conferirAcoes, ErroGoogleAds } from '@/lib/google-ads';

export const dynamic = 'force-dynamic';

/**
 * Saida para o Google (GA4 e Google Ads) da empresa ativa — 19/11/2026.
 *
 * 🔴 Esta e a UNICA rota que le e grava o bloco `google` de integracoes, e ela
 * nunca devolve segredo: o GET e o PUT respondem com `mascararGoogle`, que diz
 * so SE o segredo existe. Segredo vazio no PUT = mantem o que esta gravado.
 */
export async function GET(request: NextRequest) {
  try {
    exigirSessao(request);
    const empresaId = await empresaDaRequisicao(request);
    const cfg = await lerIntegracoes(empresaId);
    return NextResponse.json({ google: mascararGoogle(cfg.google) });
  } catch (e) {
    return erroDeRota(e, 'Não foi possível ler a configuração do Google.');
  }
}

export async function PUT(request: NextRequest) {
  try {
    exigirSessao(request);
    const empresaId = await empresaParaEscrita(request);
    const corpo = (await request.json().catch(() => null)) as (EntradaGoogle & { empresaId?: string }) | null;
    if (!corpo || typeof corpo !== 'object') return respostaErro('Corpo inválido.', 400);
    // Mesma trava do PUT de /api/integracoes (T1): os dados da tela tem de ser
    // da empresa ativa, senao a chave de uma empresa cai no arquivo de outra.
    if (corpo.empresaId && corpo.empresaId !== empresaId) {
      return respostaErro('Os dados na tela são de outra empresa. Recarregue a página.', 409);
    }
    const salva = await atualizarIntegracoes((atual) => {
      const { google, erros } = mesclarGoogle(atual.google, { ga4: corpo.ga4, ads: corpo.ads });
      if (erros.length) throw respostaErro('Nada foi salvo — confira os campos do Google.', 400, erros);
      return { ...atual, google };
    }, empresaId);
    return NextResponse.json({ google: mascararGoogle(salva.google) });
  } catch (e) {
    return erroDeRota(e, 'Não foi possível salvar a configuração do Google — nada foi alterado.', 400);
  }
}

/**
 * "Testar": confere a configuracao GRAVADA sem gravar evento nenhum.
 *  - GA4: manda um evento ao endpoint de validacao (`/debug/mp/collect`), que
 *    confere o formato e nao entra em relatorio;
 *  - Ads: le as acoes de conversao mapeadas (consulta, sem upload), o que
 *    confirma o OAuth, o developer token, o acesso a conta e cada id.
 */
export async function POST(request: NextRequest) {
  try {
    exigirSessao(request);
    const empresaId = await empresaDaRequisicao(request);
    const corpo = (await request.json().catch(() => ({}))) as { destino?: string };
    const cfg = (await lerIntegracoes(empresaId)).google;

    if (corpo.destino === 'ga4') {
      const g = cfg?.ga4;
      if (!g?.measurementId || !g.apiSecret) {
        return respostaErro('Salve primeiro o ID de métrica e a chave secreta do GA4.', 400);
      }
      const nome = Object.values(g.eventos ?? {})[0] || 'teste_conexao';
      const r = await enviarGa4({
        measurementId: g.measurementId,
        apiSecret: g.apiSecret,
        validar: true,
        corpo: {
          client_id: clientIdDerivado('teste-do-console'),
          events: [{ name: nome, params: { engagement_time_msec: 1 } }],
        },
      });
      return NextResponse.json({
        ok: r.ok,
        destino: 'ga4',
        mensagem: r.ok
          ? `O GA4 aceitou o formato do evento "${nome}". A validação não grava nada nem confere a chave secreta: a confirmação final é o evento real aparecer em Tempo real.`
          : `O GA4 recusou: ${r.mensagens.join(' | ') || `HTTP ${r.httpStatus}`}`,
      });
    }

    if (corpo.destino === 'ads') {
      const a = cfg?.ads;
      if (!a?.customerId || !a.developerToken || !a.clientId || !a.clientSecret || !a.refreshToken) {
        return respostaErro('Salve primeiro a conta, o developer token e as credenciais OAuth do Google Ads.', 400);
      }
      const ids = Object.values(a.conversoes ?? {});
      try {
        const r = await conferirAcoes(a, ids);
        if (!r.ok) return NextResponse.json({ ok: false, destino: 'ads', mensagem: `O Google Ads recusou: ${r.erro}` });
        const achadas = new Set(r.acoes.map((x) => x.id));
        const faltam = ids.filter((i) => !achadas.has(i));
        return NextResponse.json({
          ok: faltam.length === 0,
          destino: 'ads',
          acoes: r.acoes,
          mensagem: faltam.length
            ? `Acesso OK, mas estas ações de conversão não existem na conta: ${faltam.join(', ')}.`
            : `Acesso OK. Ações encontradas: ${r.acoes.map((x) => `${x.nome} (${x.id}, ${x.status})`).join('; ') || 'nenhuma mapeada ainda'}.`,
        });
      } catch (e) {
        if (e instanceof ErroGoogleAds) return NextResponse.json({ ok: false, destino: 'ads', mensagem: e.message });
        throw e;
      }
    }

    return respostaErro('Diga o que testar: "ga4" ou "ads".', 400);
  } catch (e) {
    return erroDeRota(e, 'Não foi possível testar a conexão com o Google.');
  }
}
