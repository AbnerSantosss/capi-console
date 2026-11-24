'use client';

/**
 * A Visão geral da empresa (`/e/<slug>`, V5 do plano v7), bloco a bloco como a
 * spec descreve (`INSTRUCOES-PARA-IA.md` :20-27):
 *
 *  1. cabeçalho: "Visão geral", o período (Hoje · Ontem · Últimos 7 dias...) e
 *     o botão Exportar; abaixo do seletor, o intervalo EFETIVO que o servidor
 *     usou (`resumo.janela`), por extenso e em horário de Brasília, o único fuso
 *     que existe no console;
 *  2. os 4 KPIs numa faixa só, com a trilha Site → Pixel → CAPI → Meta no
 *     rodapé dela (redesenho de 18/11/2026, D-R1: os números vêm primeiro);
 *  3. "Precisa de você": vendas paradas na Fila, avisos da instalação e a
 *     linha "Configuração x de 6" enquanto faltar passo, uma linha cada;
 *  4. funil (60%, com o selo "Amostra parcial" da R5) + receita por dia (40%);
 *  5. últimas conversões + qualidade do rastreamento.
 *
 * Os quatro estados da página inteira (spec :107):
 *  - carregando: um esqueleto no lugar de cada bloco;
 *  - sem resposta: "Sem resposta do servidor. Tente de novo." com o botão;
 *  - sem permissão (401): "Sessão expirada", com o link para entrar de novo
 *    (o `pedir` já leva ao login sozinho; o texto fica enquanto isso);
 *  - vazio (`base = 0`): cada bloco mostra o seu "—" e a tela diz o próximo passo.
 *
 * Só dado real. Resposta de outra empresa (T2) ou de outro período é
 * descartada: a tela nunca mostra número de uma janela com o rótulo de outra.
 *
 * O checklist, o envio automático e os sinais do fluxo vêm prontos do servidor
 * (`checklist-do-servidor.ts`): nenhum segredo desce para cá.
 */

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import consoleStyles from '@/components/layout/console.module.css';
import { ConsolePageHeader } from '@/components/layout/ConsolePageHeader';
import { Esqueleto, RegiaoDeEspera } from '@/components/common/Esqueleto';
import { EstadoVazio } from '@/components/common/EstadoVazio';
import {
  PERIODO_PADRAO,
  SeletorDePeriodo,
  buscaDoPeriodo,
  respostaEhDoPeriodo,
  rotuloDoPeriodo,
  type PeriodoEscolhido,
} from '@/components/common/SeletorDePeriodo';
import { Button, buttonVariants } from '@/components/ui/button';
import { Gauge } from '@/components/ui/icones';
import { ErroApi, SessaoExpirada, pedir } from '@/lib/cliente-api';
import { montarAvisosDaEmpresa } from '@/lib/avisos-da-empresa';
import type { ChecklistDaEmpresa, EnvioAutomatico, EstadoDaEmpresa } from '@/lib/checklist-empresa';
import type { ResumoInbox } from '@/lib/inbox-resumo';
import { acharEventoPadrao } from '@/lib/meta-events';
import type { AvisoDeSilencio } from '@/lib/recebimentos-calculo';
import { enderecoDaAba } from '@/lib/abas-empresa';
import { vendasEsperando } from '@/lib/vendas-esperando';
import {
  SEM_DADO,
  dataHoraDeBrasilia,
  intervaloPorExtenso,
  numerosDaVisaoGeral,
  ultimasConversoes,
  type ItemDaAtividade,
  type LinhaDeConversao,
} from '@/lib/visao-geral-calculos';

import { AtividadeRecente } from './AtividadeRecente';
import { AvisosEmBalao } from './AvisosEmBalao';
import { ChecklistEmpresa } from './ChecklistEmpresa';
import { EventosQueChegam } from './EventosQueChegam';
import { ExportarCsv } from './ExportarCsv';
import { FluxoDoEvento } from './FluxoDoEvento';
import { Funil } from './Funil';
import { Kpis } from './Kpis';
import { LinhaDeAviso, PrecisaDeVoce } from './PrecisaDeVoce';
import { Qualidade } from './Qualidade';
import { Receita } from './Receita';
import { VendasEsperando } from './VendasEsperando';
import { publicarEstadoNoCabecalho } from './estado-no-cabecalho';

/** O mesmo teto da amostra do resumo (`AMOSTRA` da rota): a mesma memória. */
const LIMITE_DAS_CONVERSOES = 1000;

/** Vídeos curtos com voz de cada vista dos balões (HyperFrames, aprovados pelo dono em 24/11/2026). */
const VIDEOS_DOS_AVISOS = {
  tudoOk: '/videos/avisos-tudo-ok.mp4',
  eventos: '/videos/avisos-eventos.mp4',
  instalar: '/videos/avisos-instalar.mp4',
} as const;

type Falha =
  | { tipo: 'sessao' }
  | { tipo: 'rede' }
  | { tipo: 'servidor'; mensagem: string }
  | { tipo: 'outra-empresa' };

/** Uma leitura do servidor, presa à escolha (período + tentativa) que a pediu. */
interface Leitura {
  chave: string;
  resumo: ResumoInbox | null;
  falha: Falha | null;
  /** `null` quando a lista das últimas conversões não veio. */
  linhas: LinhaDeConversao[] | null;
  /** Vendas paradas na Fila, de qualquer data (T-M08). `null` quando a lista não veio. */
  esperando: number | null;
  /** A lista crua da Fila, para os balões de "Seus eventos". `null` quando não veio. */
  itens: ItemDaAtividade[] | null;
  /** Quando a leitura chegou: o "há X" dos balões conta a partir daqui. */
  agora: number;
}

function falhaDe(e: unknown): Falha {
  if (e instanceof SessaoExpirada) return { tipo: 'sessao' };
  if (e instanceof ErroApi) return { tipo: 'servidor', mensagem: e.message };
  // `fetch` que nem chegou ao servidor (rede caída, servidor parado).
  return { tipo: 'rede' };
}

export function VisaoGeral({
  empresaId,
  slug,
  nome,
  checklist,
  estado,
  envio,
  avisos,
}: {
  empresaId: string;
  slug: string;
  nome: string;
  checklist: ChecklistDaEmpresa;
  estado: EstadoDaEmpresa;
  /** `null` quando os Pixels não puderam ser lidos. */
  envio: EnvioAutomatico | null;
  /** M-02: "nada chega há N h" (vem do servidor; vazio = tudo chegando). */
  avisos?: readonly AvisoDeSilencio[];
}) {
  const [periodo, setPeriodo] = useState<PeriodoEscolhido>(PERIODO_PADRAO);
  const [tentativa, setTentativa] = useState(0);
  const [leitura, setLeitura] = useState<Leitura | null>(null);

  // String, e não o objeto: dependência de efeito comparada por identidade
  // refaria a busca a cada render.
  const busca = buscaDoPeriodo(periodo);
  const chave = `${busca}#${tentativa}`;

  // O cabeçalho do console mostra o estado desta empresa e o verbo do próximo
  // passo. Ele mora no layout; quem mede é esta tela.
  const proximo = checklist.proximo;
  useEffect(() => {
    publicarEstadoNoCabecalho({ slug, estado, proximo });
  }, [slug, estado, proximo]);

  /**
   * O resumo do período e a lista das últimas conversões, lidos JUNTOS: os dois
   * saem da mesma memória, e lidos no mesmo instante a lista não mostra uma
   * venda que o KPI ainda não contou (nem o contrário).
   *
   * Todo `setState` vem depois do `await` (a regra `set-state-in-effect`), e
   * `vivo` descarta a resposta de uma escolha que já foi trocada.
   * `X-Empresa-Id` explícito: a empresa é a do ENDEREÇO, não a do store.
   */
  useEffect(() => {
    let vivo = true;
    const cabecalhos = { 'X-Empresa-Id': empresaId };
    void (async () => {
      const [resumo, atividade] = await Promise.allSettled([
        pedir<{ resumo: ResumoInbox; empresaId?: string }>(`/api/inbox/resumo?${busca}&comparar=1`, {
          cache: 'no-store',
          headers: cabecalhos,
        }),
        pedir<{ itens: ItemDaAtividade[] }>(`/api/inbox?limite=${LIMITE_DAS_CONVERSOES}`, {
          cache: 'no-store',
          headers: cabecalhos,
        }),
      ]);
      if (!vivo) return;
      const agora = Date.now();

      if (resumo.status === 'rejected') {
        setLeitura({
          chave,
          resumo: null,
          falha: falhaDe(resumo.reason),
          linhas: null,
          esperando: null,
          itens: null,
          agora,
        });
        return;
      }
      // T2: a resposta é de outra empresa? Então não é desta tela.
      if (resumo.value.empresaId !== empresaId) {
        setLeitura({
          chave,
          resumo: null,
          falha: { tipo: 'outra-empresa' },
          linhas: null,
          esperando: null,
          itens: null,
          agora,
        });
        return;
      }
      const doPeriodo = resumo.value.resumo;
      const linhas =
        atividade.status === 'fulfilled' && Array.isArray(atividade.value.itens)
          ? ultimasConversoes(atividade.value.itens, doPeriodo.janela, empresaId)
          : null;
      // T-M08: a mesma lista responde quantas vendas estão paradas na Fila
      // (de qualquer data, não só do período). Nenhuma leitura a mais.
      const esperando =
        atividade.status === 'fulfilled' && Array.isArray(atividade.value.itens)
          ? vendasEsperando(atividade.value.itens, empresaId)
          : null;
      const itens =
        atividade.status === 'fulfilled' && Array.isArray(atividade.value.itens) ? atividade.value.itens : null;
      setLeitura({ chave, resumo: doPeriodo, falha: null, linhas, esperando, itens, agora });
    })();
    return () => {
      vivo = false;
    };
  }, [busca, chave, empresaId]);

  // A leitura só vale para a escolha que está na tela (período + tentativa) e
  // para o período que o servidor diz ter respondido.
  const atual = leitura?.chave === chave ? leitura : null;
  const carregando = atual === null;
  const resumo = atual?.resumo && respostaEhDoPeriodo(atual.resumo.periodo, periodo) ? atual.resumo : null;
  const falha = atual?.falha ?? null;
  const linhas = resumo ? (atual?.linhas ?? null) : null;
  // T-M08: lê de `leitura`, e não de `atual`, de propósito. A Fila não tem
  // período, então o aviso não pisca quando a pessoa troca o período.
  const esperando = leitura?.esperando ?? null;
  const numeros = useMemo(() => (resumo ? numerosDaVisaoGeral(resumo) : null), [resumo]);
  const tentarDeNovo = () => setTentativa((t) => t + 1);
  /**
   * Falta passo obrigatório: a linha "Configuração" entra no bloco "Precisa de
   * você". O Domínio próprio é opcional e não conta (23/11/2026).
   */
  const configuracaoIncompleta = !checklist.completa;
  const temFila = esperando !== null && esperando > 0;
  const listaDeAvisos = useMemo(() => avisos ?? [], [avisos]);

  // Os balões (pedido de 23/11/2026). A lista da Fila e o "agora" vêm de
  // `leitura` (como o `esperando`): não piscam quando a pessoa troca o período.
  const itens = leitura?.itens ?? null;
  const agoraDaLeitura = leitura?.agora ?? null;
  const baloes = useMemo(
    () =>
      montarAvisosDaEmpresa({
        slug,
        empresaId,
        checklist,
        envio,
        silencios: listaDeAvisos,
        resumo,
        itens,
        esperando,
        agora: agoraDaLeitura ?? 0,
        catalogo: acharEventoPadrao,
      }),
    [slug, empresaId, checklist, envio, listaDeAvisos, resumo, itens, esperando, agoraDaLeitura]
  );
  const listaDeEventos = leitura === null ? 'carregando' : itens === null ? 'falhou' : 'pronta';

  return (
    <main className={consoleStyles.page} data-area="painel">
      <ConsolePageHeader
        title="Visão geral"
        description="O que chegou e o que a Meta aceitou."
        icon={Gauge}
        action={
          <div className="flex min-w-0 flex-col items-start gap-1.5 max-sm:w-full">
            <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
              <SeletorDePeriodo
                valor={periodo}
                aoMudar={setPeriodo}
                rotuloDoGrupo="Período da Visão geral"
                className="max-sm:w-full"
              />
              <ExportarCsv empresa={{ nome, slug }} resumo={resumo} linhas={linhas} carregando={carregando} />
            </div>
            {/* O intervalo que o servidor usou de fato (`resumo.janela`), e não o
                rótulo do botão: "Últimos 7 dias" começa na hora de agora. */}
            <p className="text-caption text-fg-muted tabular-nums">
              {resumo ? intervaloPorExtenso(resumo.janela) : rotuloDoPeriodo(periodo)} · horário de Brasília
            </p>
          </div>
        }
      />

      <div className="flex min-w-0 flex-col gap-4">
        {/* D-R1: os números primeiro, com a trilha do evento no rodapé da faixa. */}
        {falha ? (
          <FalhaDaPagina falha={falha} slug={slug} aoTentarDeNovo={tentarDeNovo} />
        ) : (
          <Kpis
            numeros={carregando ? null : numeros}
            rodape={
              <FluxoDoEvento
                sinais={checklist.sinais}
                envio={envio}
                aceitosNoPeriodo={resumo ? resumo.qualidade.aceitos : null}
              />
            }
          />
        )}

        {/* Depois, o que pede a pessoa: uma linha por item e uma só ação amarela (a da 1ª linha).
            Sem venda parada, sem aviso e com a configuração completa, o bloco não aparece. */}
        <PrecisaDeVoce>
          {temFila ? <VendasEsperando slug={slug} quantas={esperando} principal /> : null}
          {listaDeAvisos.map((aviso, i) => (
            <LinhaDeAviso
              key={aviso.origem}
              titulo={aviso.titulo}
              corpo={aviso.corpo}
              href={enderecoDaAba(slug, 'fontes')}
              principal={!temFila && i === 0}
            />
          ))}
          {configuracaoIncompleta ? (
            <ChecklistEmpresa checklist={checklist} principal={!temFila && listaDeAvisos.length === 0} />
          ) : null}
        </PrecisaDeVoce>

        {/* Os balões: está tudo ok, seus eventos e como instalar, cada um com o
            motivo e como resolver. Só avisa: nada aqui segura o envio. */}
        <AvisosEmBalao avisos={baloes} listaDeEventos={listaDeEventos} videos={VIDEOS_DOS_AVISOS} />

        {falha ? null : carregando || !resumo || !numeros ? (
          <EsqueletoDaPagina />
        ) : resumo.base === 0 ? (
          <PeriodoVazio
            rotulo={rotuloDoPeriodo(periodo)}
            inicio={resumo.janela.inicio}
            terminaAgora={periodo.dias !== 'ontem' && periodo.dias !== 'livre'}
            verNoventaDias={periodo.dias === 'hoje' || periodo.dias === 'ontem'}
            aoVerNoventaDias={() => setPeriodo({ dias: '90', de: null, ate: null })}
            proximo={proximo}
            slug={slug}
          />
        ) : (
          <>
            {/* Um cartão por evento que chegou, do maior para o menor; zero não tem cartão. */}
            <EventosQueChegam lista={resumo.porEventoMeta} />
            {/* `3fr 2fr` a partir de `lg`, uma coluna embaixo (`.gradeTresDois`, V9). */}
            <div className={consoleStyles.gradeTresDois}>
              {/* A amostra incompleta (R5, `AVISO_DE_AMOSTRA`) vira o selo "Amostra parcial" dentro do funil. */}
              <Funil numeros={numeros} amostraParcial={resumo.amostraCobreJanela === false} slug={slug} />
              <Receita resumo={resumo} />
            </div>

            <div className={consoleStyles.gradeTresDois}>
              <AtividadeRecente
                slug={slug}
                busca={busca}
                linhas={linhas}
                carregando={false}
                erro={linhas === null}
                aoTentarDeNovo={tentarDeNovo}
              />
              <Qualidade numeros={numeros} envio={envio} />
            </div>
          </>
        )}
      </div>
    </main>
  );
}

/**
 * Carregando: um esqueleto no lugar de cada bloco de detalhe, na mesma grade.
 * A faixa dos números se esqueletiza sozinha (o valor vira `Esqueleto`).
 */
function EsqueletoDaPagina() {
  return (
    <RegiaoDeEspera rotulo="Carregando os números do período" className="flex min-w-0 flex-col gap-4">
      {/* As mesmas grades dos blocos de verdade, para nada pular quando os números chegam. */}
      <div className={consoleStyles.gradeTresDois}>
        <Esqueleto className="h-72" />
        <Esqueleto className="h-72" />
      </div>
      <div className={consoleStyles.gradeTresDois}>
        <Esqueleto className="h-64" />
        <Esqueleto className="h-64" />
      </div>
    </RegiaoDeEspera>
  );
}

/** Sem resposta, erro do servidor, resposta alheia ou sessão expirada: sempre com a saída. */
function FalhaDaPagina({
  falha,
  slug,
  aoTentarDeNovo,
}: {
  falha: Falha;
  slug: string;
  aoTentarDeNovo: () => void;
}) {
  if (falha.tipo === 'sessao') {
    return (
      <EstadoVazio
        cenario="erro"
        titulo="Sessão expirada"
        motivo="Entre de novo para ver os números desta empresa."
        acao={
          <Link
            href={`/login?destino=${encodeURIComponent(`/e/${slug}`)}`}
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            Entrar de novo
          </Link>
        }
      />
    );
  }
  const motivo =
    falha.tipo === 'servidor'
      ? `${falha.mensagem} Tente de novo.`
      : falha.tipo === 'outra-empresa'
        ? 'Dados de outra empresa descartados. Tente de novo.'
        : 'Sem resposta do servidor. Tente de novo.';
  return (
    <EstadoVazio
      cenario="erro"
      titulo="Os números do período não vieram"
      motivo={motivo}
      acao={
        <Button variant="outline" size="sm" onClick={aoTentarDeNovo}>
          Tentar de novo
        </Button>
      }
    />
  );
}

/**
 * Vazio (`base = 0`): a faixa dos números continua na tela, com o seu "—", e
 * esta linha diz desde quando nada chega e o que fazer (V9, com o
 * `EstadoVazio` de sempre, no tamanho `linha` desde 18/11/2026). Os blocos de
 * detalhe (funil, receita, conversões, qualidade) só aparecem com evento real. Em Hoje/Ontem, o clique mais útil é abrir os
 * últimos 90 dias (o mesmo botão da aba Eventos); senão, o próximo passo da configuração; e, com tudo
 * configurado, a aba Fontes, onde está a tag que manda os eventos.
 *
 * "Desde" só quando o período termina agora (Hoje e os últimos 7, 30 e 90
 * dias): em Ontem e no intervalo livre, "desde" mentiria sobre o que veio
 * depois do fim da janela.
 */
function PeriodoVazio({
  rotulo,
  inicio,
  terminaAgora,
  verNoventaDias,
  aoVerNoventaDias,
  proximo,
  slug,
}: {
  rotulo: string;
  /** Início da janela que o servidor usou (`resumo.janela.inicio`). */
  inicio: string;
  terminaAgora: boolean;
  verNoventaDias: boolean;
  aoVerNoventaDias: () => void;
  proximo: ChecklistDaEmpresa['proximo'];
  slug: string;
}) {
  const desde = dataHoraDeBrasilia(inicio);
  const titulo =
    terminaAgora && desde !== SEM_DADO
      ? `Nenhum evento chegou desde ${desde}`
      : `Nenhum evento chegou neste período (${rotulo.toLowerCase()})`;
  const oQueFazer = !verNoventaDias && proximo ? `Próximo passo: ${proximo.verbo.toLowerCase()}. ` : '';

  return (
    <div role="status">
      <EstadoVazio
        titulo={titulo}
        motivo={`${oQueFazer}Nada é enviado à Meta para testar: só conta evento real.`}
        tamanho="linha"
        className="px-4"
        acao={
          verNoventaDias ? (
            <Button variant="outline" size="sm" onClick={aoVerNoventaDias}>
              Ver os últimos 90 dias
            </Button>
          ) : proximo ? (
            <Link href={proximo.href} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              {proximo.verbo}
            </Link>
          ) : (
            <Link
              href={enderecoDaAba(slug, 'fontes')}
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              Abrir Instalação
            </Link>
          )
        }
      />
    </div>
  );
}
