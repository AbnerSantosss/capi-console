'use client';

/**
 * Os avisos em balão da Visão geral (pedido do dono de 23/11/2026): três
 * vistas num controle só, e cada assunto num balão de mensagem.
 *
 *  - "Está tudo ok?": o veredito no topo e um balão por conferência (Pixel,
 *    envio automático, site, plataforma, Meta, Fila, domínio próprio);
 *  - "Seus eventos": um balão por evento que chegou, com o nome em português,
 *    quantos chegaram, quantos a Meta aceitou e o que fazer quando não aceitou;
 *  - "Como instalar": os seis passos, cada um com o passo a passo.
 *
 * Balão com problema (erro ou atenção) já abre com o porquê e os passos; os
 * que estão ok guardam o passo a passo em "Ver como fazer". Só avisa: nada
 * aqui segura o envio à Meta (decisão do dono, "Só avisar").
 *
 * A lógica inteira mora em `@/lib/avisos-da-empresa` (pura e testada); esta
 * tela só desenha. Botões de contorno ou discretos: a ação amarela da tela é a
 * do bloco "Precisa de você".
 */

import Link from 'next/link';
import { useId, useState } from 'react';

import consoleStyles from '@/components/layout/console.module.css';
import { buttonVariants } from '@/components/ui/button';
import { CheckCircle2, ChevronDown, Info, TriangleAlert, XCircle, type Icone } from '@/components/ui/icones';
import type { AvisosDaEmpresa, BalaoDeAviso, TomDoBalao } from '@/lib/avisos-da-empresa';
import { cn } from '@/lib/utils';

export type VistaDosAvisos = 'tudoOk' | 'eventos' | 'instalar';

const VISTAS: { valor: VistaDosAvisos; rotulo: string }[] = [
  { valor: 'tudoOk', rotulo: 'Está tudo ok?' },
  { valor: 'eventos', rotulo: 'Seus eventos' },
  { valor: 'instalar', rotulo: 'Como instalar' },
];

const ICONE_DO_TOM: Record<TomDoBalao, Icone> = {
  ok: CheckCircle2,
  atencao: TriangleAlert,
  erro: XCircle,
  info: Info,
};

const COR_DO_TOM: Record<TomDoBalao, string> = {
  ok: 'text-success',
  atencao: 'text-warning',
  erro: 'text-danger',
  info: 'text-fg-muted',
};

/** O nome do tom para quem usa leitor de tela. */
const NOME_DO_TOM: Record<TomDoBalao, string> = {
  ok: 'Funcionando',
  atencao: 'Conferir',
  erro: 'Corrigir',
  info: 'Para saber',
};

export function AvisosEmBalao({
  avisos,
  listaDeEventos,
  videos,
}: {
  avisos: AvisosDaEmpresa;
  /** A lista que alimenta "Seus eventos": ainda vindo, veio ou falhou. */
  listaDeEventos: 'carregando' | 'pronta' | 'falhou';
  /** O vídeo curto de cada vista, quando já existe (`/videos/...mp4`). */
  videos?: Partial<Record<VistaDosAvisos, string>>;
}) {
  const [vista, setVista] = useState<VistaDosAvisos>('tudoOk');
  const idTitulo = useId();
  const idPainel = useId();

  const baloes = vista === 'tudoOk' ? avisos.tudoOk : vista === 'eventos' ? avisos.eventos : avisos.instalar;
  const feitos = avisos.instalar.filter((b) => b.tom === 'ok').length;
  const video = videos?.[vista];

  return (
    <section aria-labelledby={idTitulo} className={cn(consoleStyles.painel, 'flex min-w-0 flex-col gap-4 p-4')}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 id={idTitulo} className="text-label font-semibold text-fg-strong">
          Seu rastreamento
        </h2>
        <div
          role="group"
          aria-label="O que ver"
          className="flex max-w-full min-w-0 gap-0.5 overflow-x-auto rounded-control border border-line bg-surface-1 p-0.5 [scrollbar-width:none]"
        >
          {VISTAS.map((v) => {
            const ativo = v.valor === vista;
            return (
              <button
                key={v.valor}
                type="button"
                aria-pressed={ativo}
                aria-controls={idPainel}
                onClick={() => setVista(v.valor)}
                className={cn(
                  'inline-flex h-7.5 shrink-0 items-center justify-center rounded-control px-2.5 text-label font-medium whitespace-nowrap transition-colors',
                  'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-tinta-texto',
                  ativo ? 'bg-surface-3 text-fg-strong' : 'text-fg-muted hover:bg-surface-2 hover:text-fg-body'
                )}
              >
                {v.rotulo}
              </button>
            );
          })}
        </div>
      </div>

      <div id={idPainel} className="flex min-w-0 flex-col gap-3">
        {vista === 'tudoOk' ? (
          <Veredito tom={avisos.veredito.tom} titulo={avisos.veredito.titulo} frase={avisos.veredito.frase} />
        ) : vista === 'instalar' ? (
          <p className="text-body text-fg-body">
            <span className="font-semibold text-fg-strong tabular-nums">
              {feitos} de {avisos.instalar.length}
            </span>{' '}
            passos prontos. O domínio próprio é opcional.
          </p>
        ) : (
          <p className="text-body text-fg-body">
            Cada evento que chegou, quantos a Meta aceitou e o que fazer quando não aceitou. Os seus testes ficam
            fora da conta.
          </p>
        )}

        {video ? <VideoDaVista src={video} rotulo={VISTAS.find((v) => v.valor === vista)?.rotulo ?? ''} /> : null}

        {vista === 'eventos' && baloes.length === 0 ? (
          <p role="status" className="text-body text-fg-muted">
            {listaDeEventos === 'falhou'
              ? 'A lista de eventos não veio. Recarregue a página para tentar de novo.'
              : 'Carregando os eventos…'}
          </p>
        ) : (
          <ol className="flex min-w-0 flex-col gap-3" aria-live="polite">
            {baloes.map((b) => (
              <li key={b.id} className="min-w-0">
                <Balao balao={b} />
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

function Veredito({ tom, titulo, frase }: { tom: TomDoBalao; titulo: string; frase: string }) {
  const IconeDoTom = ICONE_DO_TOM[tom];
  return (
    <div role="status" className="flex min-w-0 items-start gap-3">
      <IconeDoTom aria-hidden weight="fill" className={cn('mt-0.5 size-6 shrink-0', COR_DO_TOM[tom])} />
      <div className="min-w-0">
        <p className="text-title font-semibold text-fg-strong">{titulo}</p>
        <p className="text-body text-fg-body">{frase}</p>
      </div>
    </div>
  );
}

/** Um balão de mensagem: ícone do tom ao lado, o texto dentro. */
function Balao({ balao }: { balao: BalaoDeAviso }) {
  const IconeDoTom = ICONE_DO_TOM[balao.tom];
  const temProblema = balao.tom === 'erro' || balao.tom === 'atencao';
  const passos = balao.comoResolver ?? [];
  const tituloDosPassos = temProblema ? 'Como resolver' : 'Como fazer';

  return (
    <article className="flex min-w-0 items-start gap-2.5">
      <span
        className="mt-1 inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-line bg-surface-2"
        aria-hidden
      >
        <IconeDoTom weight="fill" className={cn('size-4.5', COR_DO_TOM[balao.tom])} />
      </span>

      <div className="flex min-w-0 flex-1 flex-col gap-2 rounded-panel rounded-tl-sm border border-line bg-surface-1 px-3.5 py-3">
        <div className="min-w-0">
          <p className="text-body font-semibold text-fg-strong">
            <span className="sr-only">{NOME_DO_TOM[balao.tom]}: </span>
            {balao.titulo}
          </p>
          <p className="text-body text-fg-body">{balao.situacao}</p>
          {balao.detalhe ? <p className="text-caption text-fg-muted">{balao.detalhe}</p> : null}
        </div>

        {balao.porque ? (
          <p className="text-body text-fg-body">
            <span className="font-semibold text-fg-strong">Por quê: </span>
            {balao.porque}
          </p>
        ) : null}

        {passos.length > 0 ? (
          temProblema ? (
            <Passos titulo={tituloDosPassos} passos={passos} />
          ) : (
            <details className="group min-w-0">
              <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-control text-label font-medium text-fg-muted hover:text-fg-body focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-tinta-texto [&::-webkit-details-marker]:hidden">
                Ver como fazer
                <ChevronDown aria-hidden className="size-3.5 transition-transform group-open:rotate-180" />
              </summary>
              <div className="pt-2">
                <Passos titulo={tituloDosPassos} passos={passos} />
              </div>
            </details>
          )
        ) : null}

        {balao.acao ? (
          <div>
            <Link
              href={balao.acao.href}
              className={buttonVariants({ variant: temProblema ? 'outline' : 'ghost', size: 'sm' })}
            >
              {balao.acao.rotulo}
            </Link>
          </div>
        ) : null}
      </div>
    </article>
  );
}

function Passos({ titulo, passos }: { titulo: string; passos: readonly string[] }) {
  return (
    <div className="min-w-0">
      <p className="text-label font-semibold text-fg-strong">{titulo}</p>
      <ol className="mt-1 flex list-decimal flex-col gap-1 pl-5 text-body text-fg-body marker:text-fg-muted">
        {passos.map((p, i) => (
          <li key={i}>{p}</li>
        ))}
      </ol>
    </div>
  );
}

/** O vídeo curto da vista, fechado até a pessoa pedir (não pesa na página). */
function VideoDaVista({ src, rotulo }: { src: string; rotulo: string }) {
  return (
    <details className="group min-w-0">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-control text-label font-medium text-fg-muted hover:text-fg-body focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-tinta-texto [&::-webkit-details-marker]:hidden">
        Ver o vídeo: {rotulo}
        <ChevronDown aria-hidden className="size-3.5 transition-transform group-open:rotate-180" />
      </summary>
      <video
        src={src}
        poster={src.replace(/\.mp4$/, '.webp')}
        controls
        playsInline
        preload="none"
        className="mt-2 aspect-video w-full max-w-2xl rounded-panel border border-line bg-surface-2"
      >
        Seu navegador não toca este vídeo.
      </video>
    </details>
  );
}
