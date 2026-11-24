'use client';

/**
 * "Eventos que chegaram" (pedido do dono, 24/11/2026): um cartão por evento
 * da Meta que chegou no período, do maior para o menor.
 *
 *  - Fonte: `resumo.porEventoMeta` (período, só eventos reais, sem teste).
 *  - Evento com zero não ganha cartão; sem nenhum evento, o bloco some.
 *  - A barra amarela compara cada evento com o maior do período.
 *  - "aceitos pela Meta" é a régua de `qualidade.aceitos` daquele evento.
 */

import { useId } from 'react';
import { IconeDoAssunto } from '@/components/cenas';
import consoleStyles from '@/components/layout/console.module.css';
import { ListFilter, Sliders } from '@/components/ui/icones';
import type { ContagemPorEventoMeta } from '@/lib/inbox-resumo';
import { acharEventoPadrao } from '@/lib/meta-events';
import { cn } from '@/lib/utils';
import { formatarPtBr } from '@/lib/visao-geral-calculos';

/** Só os que chegaram (recebidos > 0), do maior para o menor; empate pelo nome. */
export function eventosQueChegaram(
  lista: readonly ContagemPorEventoMeta[] | undefined
): ContagemPorEventoMeta[] {
  return (lista ?? [])
    .filter((e) => Number.isFinite(e.recebidos) && e.recebidos > 0)
    .sort((a, b) => b.recebidos - a.recebidos || a.eventoMeta.localeCompare(b.eventoMeta));
}

export function EventosQueChegam({
  lista,
  className,
}: {
  lista: readonly ContagemPorEventoMeta[] | undefined;
  className?: string;
}) {
  const base = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const idTitulo = `eventos-titulo-${base}`;
  const eventos = eventosQueChegaram(lista);
  if (eventos.length === 0) return null;

  const maior = eventos[0].recebidos;
  const total = eventos.reduce((soma, e) => soma + e.recebidos, 0);

  return (
    <section aria-labelledby={idTitulo} className={cn(consoleStyles.painel, 'flex min-w-0 flex-col gap-4 p-4', className)}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 id={idTitulo} className="flex items-center gap-2 text-title font-semibold text-fg-strong">
          <IconeDoAssunto assunto="evento" icone={ListFilter} />
          Eventos que chegaram
        </h2>
        <p className="text-caption text-fg-muted">
          {eventos.length === 1 ? '1 tipo' : `${eventos.length} tipos`} · {formatarPtBr(total)} no período, do maior
          para o menor
        </p>
      </div>

      <ol className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4">
        {eventos.map((e, i) => {
          const padrao = acharEventoPadrao(e.eventoMeta);
          const Icone = padrao?.icon ?? Sliders;
          const nome = padrao?.rotuloPt ?? e.eventoMeta;
          const largura = Math.max(4, Math.round((e.recebidos / maior) * 100));
          const fatia = total > 0 ? Math.round((e.recebidos / total) * 100) : 0;
          const atraso = { animationDelay: `${Math.min(i, 8) * 60}ms` };
          return (
            <li
              key={e.eventoMeta}
              className={cn(
                'flex min-w-0 flex-col gap-2 rounded-panel border bg-surface-1 px-4 py-3',
                'animate-in fade-in slide-in-from-bottom-1 duration-500 fill-mode-backwards motion-reduce:animate-none',
                i === 0 ? 'border-line-strong' : 'border-line'
              )}
              style={atraso}
            >
              <div className="flex min-w-0 items-center gap-2">
                <Icone className="size-4 shrink-0 text-fg-muted" aria-hidden />
                <span className="truncate text-label text-fg-body" title={e.eventoMeta}>
                  {nome}
                </span>
              </div>

              <div className="flex items-baseline justify-between gap-2">
                <span className="text-data font-semibold tabular-nums text-fg-strong">{formatarPtBr(e.recebidos)}</span>
                <span className="text-caption tabular-nums text-fg-muted">{fatia}%</span>
              </div>

              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3" aria-hidden>
                <div className="h-full overflow-hidden rounded-full" style={{ width: `${largura}%` }}>
                  <div
                    className="h-full w-full rounded-full bg-papel animate-in slide-in-from-left duration-700 ease-out fill-mode-backwards motion-reduce:animate-none"
                    style={atraso}
                  />
                </div>
              </div>

              <p className="truncate text-caption text-fg-muted">
                <span className="font-mono">{e.eventoMeta}</span> · {formatarPtBr(e.aceitos)} aceitos pela Meta
              </p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
