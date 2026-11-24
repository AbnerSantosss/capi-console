'use client';

/**
 * Funil do período em formato de dashboard (pedido do dono, 24/11/2026).
 *
 *  - Uma linha por etapa: nome, número, "% do topo" e uma barra do tamanho
 *    da etapa comparada com a maior. A barra fica mais amarela conforme
 *    desce; "Pago" é amarelo cheio, para a venda saltar aos olhos.
 *  - Entre duas etapas, quanto passou de uma para a outra ("da etapa
 *    anterior"). Conta eventos, não pessoas.
 *  - Depois do checkout, o ramo âmbar "Abandonou o checkout". Sem o evento
 *    de abandono assinado, ele diz "sem sinal" em vez de mostrar zero.
 *  - Tudo em CSS (nada de imagem). A animação de entrada fica parada até o
 *    Palco aparecer na tela e some com "reduzir movimento".
 *  - Leitor de tela: o desenho é uma imagem com o resumo em texto
 *    (`resumoTextualDoFunil`).
 */

import Link from 'next/link';
import { useId } from 'react';
import { IconeDoAssunto, Palco } from '@/components/cenas';
import consoleStyles from '@/components/layout/console.module.css';
import { Badge } from '@/components/ui/badge';
import { ListFilter } from '@/components/ui/icones';
import { enderecoDaAba } from '@/lib/abas-empresa';
import { cn } from '@/lib/utils';
import {
  AVISO_DE_AMOSTRA,
  SEM_DADO,
  formatarPercentual,
  formatarPtBr,
  percentual,
  resumoTextualDoFunil,
  type NumerosDaVisaoGeral,
} from '@/lib/visao-geral-calculos';

const DICA_DO_ABANDONO_SEM_SINAL = 'Assine o evento de abandono na plataforma para ver aqui.';
const DICA_DO_ABANDONO = 'Entregas da plataforma com "abandon" no nome. Conta eventos, não pessoas.';

interface Etapa {
  rotulo: string;
  valor: number | null;
  dica?: string;
}

/** Do mais claro (topo) ao mais forte; a última etapa ("Pago") é amarelo cheio. */
const TONS = ['bg-papel/25', 'bg-papel/40', 'bg-papel/55', 'bg-papel/70'] as const;

function etapasDoFunil(n: NumerosDaVisaoGeral): Etapa[] {
  const etapas: Etapa[] = [{ rotulo: 'Páginas vistas', valor: n.paginas }];
  if (n.leads !== null && n.leads > 0) etapas.push({ rotulo: 'Contato', valor: n.leads });
  etapas.push({ rotulo: 'Checkout iniciado', valor: n.checkouts });
  etapas.push({ rotulo: 'Aguardando pagamento', valor: n.pagamentos, dica: 'PIX gerado ou cartão tentado' });
  etapas.push({ rotulo: 'Pago', valor: n.compras });
  return etapas;
}

function paginaParaCompra(n: NumerosDaVisaoGeral): number | null {
  const p = percentual(n.compras, n.paginas);
  return p !== null && p <= 100 ? p : null;
}

/** Largura da barra em % da maior etapa; etapa com algum evento nunca some. */
function larguraDaBarra(valor: number | null, maior: number): number {
  if (valor === null || valor <= 0 || maior <= 0) return 0;
  return Math.max(3, Math.round((valor / maior) * 100));
}

/** "42% da etapa anterior"; acima de 100% (eventos repetidos) não vira taxa. */
function textoDaPassagem(atual: number | null, anterior: number | null): string | null {
  const p = percentual(atual, anterior);
  if (p === null) return null;
  if (p > 100) return 'mais eventos que a etapa anterior';
  return `${formatarPercentual(p)} da etapa anterior`;
}

function Barra({ largura, tom, indice, tracejada = false }: { largura: number; tom: string; indice: number; tracejada?: boolean }) {
  const atraso = { animationDelay: `${150 + indice * 120}ms` };
  return (
    <div
      className={cn(
        'h-3 w-full overflow-hidden rounded-full',
        tracejada ? 'border border-dashed border-line-strong' : 'bg-surface-3'
      )}
    >
      {largura > 0 ? (
        <div className="h-full overflow-hidden rounded-full" style={{ width: `${largura}%` }}>
          <div
            className={cn(
              'h-full w-full rounded-full animate-in slide-in-from-left duration-700 ease-out fill-mode-backwards motion-reduce:animate-none',
              tom
            )}
            style={atraso}
          />
        </div>
      ) : null}
    </div>
  );
}

export function Funil({
  numeros: n,
  amostraParcial = false,
  slug,
  className,
}: {
  numeros: NumerosDaVisaoGeral;
  amostraParcial?: boolean;
  slug?: string;
  className?: string;
}) {
  const base = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const idTitulo = `funil-titulo-${base}`;
  const idResumo = `funil-resumo-${base}`;
  const etapas = etapasDoFunil(n);
  const ultima = etapas.length - 1;
  const maior = Math.max(0, ...etapas.map((e) => e.valor ?? 0));
  const taxa = paginaParaCompra(n);
  const semPaginas = n.temDado && n.paginas === 0;
  const pctAbandono = n.abandonos === null ? null : percentual(n.abandonos, n.checkouts);

  return (
    <section aria-labelledby={idTitulo} className={cn(consoleStyles.painel, 'flex min-w-0 flex-col gap-4 p-4', className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 id={idTitulo} className="flex items-center gap-2 text-title font-semibold text-fg-strong">
            <IconeDoAssunto assunto="evento" icone={ListFilter} />
            Funil do período
          </h2>
          {amostraParcial ? (
            <Badge variant="aviso" title={AVISO_DE_AMOSTRA}>
              Amostra parcial
            </Badge>
          ) : null}
        </div>
        <p className="flex flex-col items-end text-right" title="Compras dividido por páginas vistas, não por pessoas">
          <span className="text-caption text-fg-muted">Página → compra</span>
          <span className="text-data font-semibold tabular-nums text-fg-strong">
            {taxa === null ? SEM_DADO : formatarPercentual(taxa)}
          </span>
        </p>
      </div>

      <div role="img" aria-labelledby={idTitulo} aria-describedby={idResumo} className="w-full min-w-0">
        <Palco assunto="evento" estado="ok" ciclos={1} altura="livre">
          <ol className="flex flex-col">
            {etapas.map((etapa, i) => {
              const ehUltima = i === ultima;
              const doTopo = i === 0 ? null : percentual(etapa.valor, n.paginas);
              const passagem = i === 0 ? null : textoDaPassagem(etapa.valor, etapas[i - 1].valor);
              const tom = ehUltima ? 'bg-papel' : TONS[Math.min(i, TONS.length - 1)];
              const depoisDoCheckout = etapa.rotulo === 'Checkout iniciado';
              return (
                <li key={etapa.rotulo} className="flex flex-col">
                  {passagem ? (
                    <p className="flex items-center gap-2 py-1.5 pl-3 text-caption text-fg-muted">
                      <span className="h-3 w-px bg-line-strong" aria-hidden />
                      {passagem}
                    </p>
                  ) : null}

                  <div
                    className={cn(
                      'flex flex-col gap-1.5 rounded-control px-3 py-2.5',
                      'animate-in fade-in duration-500 fill-mode-backwards motion-reduce:animate-none',
                      ehUltima ? 'bg-surface-2' : ''
                    )}
                    style={{ animationDelay: `${i * 120}ms` }}
                  >
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0">
                        <span className={cn('text-label', ehUltima ? 'font-semibold text-fg-strong' : 'text-fg-body')}>
                          {etapa.rotulo}
                        </span>
                        {etapa.dica ? <span className="block text-caption text-fg-muted">{etapa.dica}</span> : null}
                      </span>
                      <span className="flex shrink-0 items-baseline gap-2">
                        <span className="text-data font-semibold tabular-nums text-fg-strong">
                          {etapa.valor === null ? SEM_DADO : formatarPtBr(etapa.valor)}
                        </span>
                        {doTopo !== null && doTopo <= 100 ? (
                          <span className="w-14 text-right text-caption tabular-nums text-fg-muted">
                            {formatarPercentual(doTopo)}
                          </span>
                        ) : (
                          <span className="w-14" aria-hidden />
                        )}
                      </span>
                    </div>
                    <Barra largura={larguraDaBarra(etapa.valor, maior)} tom={tom} indice={i} tracejada={etapa.valor === null} />
                  </div>

                  {depoisDoCheckout ? (
                    <div
                      className="mt-1.5 ml-3 flex flex-col gap-1.5 border-l-2 border-l-warning/70 py-1 pl-3 animate-in fade-in duration-500 fill-mode-backwards motion-reduce:animate-none"
                      style={{ animationDelay: `${i * 120 + 60}ms` }}
                    >
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0">
                          <span className="text-label text-warning">Abandonou o checkout</span>
                          <span className="block text-caption text-fg-muted">
                            {n.abandonos === null ? DICA_DO_ABANDONO_SEM_SINAL : DICA_DO_ABANDONO}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-baseline gap-2">
                          <span className="text-data font-semibold tabular-nums text-fg-strong">
                            {n.abandonos === null ? 'sem sinal' : formatarPtBr(n.abandonos)}
                          </span>
                          {pctAbandono !== null && pctAbandono <= 100 ? (
                            <span className="w-14 text-right text-caption tabular-nums text-fg-muted">
                              {formatarPercentual(pctAbandono)}
                            </span>
                          ) : (
                            <span className="w-14" aria-hidden />
                          )}
                        </span>
                      </div>
                      {n.abandonos !== null ? (
                        <Barra
                          largura={larguraDaBarra(n.abandonos, maior)}
                          tom="bg-warning/70"
                          indice={i}
                        />
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </Palco>
      </div>
      <p id={idResumo} className="sr-only">
        {resumoTextualDoFunil(n)}
      </p>

      <div className="flex flex-col gap-1 text-caption text-fg-muted">
        {semPaginas && slug ? (
          <p>
            Nenhuma página vista no período.{' '}
            <Link href={enderecoDaAba(slug, 'regras')} className="font-medium text-tinta-texto underline">
              Ligar
            </Link>
          </p>
        ) : null}
        <p>% = parte das páginas vistas. Conta eventos do período, não pessoas.</p>
      </div>
    </section>
  );
}
