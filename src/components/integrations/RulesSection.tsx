'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { toast } from 'sonner';
import { Plus, RotateCcw, Save, Search, ShieldAlert, Trash2, Zap } from '@/components/ui/icones';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select';
import { Field, Callout, StatusDot } from '@/components/common/primitives';
import { SeletorDePixel } from '@/components/pixels/SeletorDePixel';
import { useBrandStore, type MarcaPublica } from '@/stores/useBrandStore';
import { useEmpresaStore } from '@/stores/useEmpresaStore';
import { EstadoVazio } from '@/components/common/EstadoVazio';
import { EVENTOS_META } from '@/lib/meta-events';
import { MAPA_EVENTOS_ORIGEM } from '@/lib/parser';
import { pedir } from '@/lib/cliente-api';
import { parMeta } from './eventos-legiveis';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { cn } from '@/lib/utils';
// Fonte unica da forma da regra (13.B). Ate aqui existia uma copia local
// identica a de config-store, livre para divergir em silencio: o servidor
// aceitava um campo que o formulario nao sabia escrever, e ninguem via.
// `import type` e apagado na compilacao, entao o `server-only` do modulo nao
// atravessa para o pacote do cliente.
import type { ModoRegra, RegraRoteamento } from '@/lib/config-store';

const MODOS: { valor: ModoRegra; rotulo: string; ajuda: string }[] = [
  { valor: 'auto', rotulo: 'Automático', ajuda: 'Sai sozinho.' },
  // O valor salvo continua 'fila'; só o nome mudou (13/10, pedido do dono):
  // "Fila" ficou só para a lista, e o modo da regra virou "Manual".
  { valor: 'fila', rotulo: 'Manual', ajuda: 'Espera você enviar.' },
  { valor: 'ignorar', rotulo: 'Ignorar', ajuda: 'Nunca sai.' },
];

const NOMES_CATALOGO = Object.keys(MAPA_EVENTOS_ORIGEM);

type TomDoEstado = 'success' | 'warning' | 'danger' | 'neutral';

/**
 * V7: o Switch de envio automático de UM Pixel, dito em palavra na regra.
 *
 * É a segunda trava do envio automático (a primeira é a regra em Automático):
 * só `autoDisparo === true` conta como ligado — nunca `!!`, `?? true` ou
 * `!== false`, a mesma regra do servidor. Sem token nada sai, esteja o Switch
 * como estiver, e a tela diz isso em vez de "Ligado".
 */
/**
 * Como está a lista de Pixels do store: ainda chegando, falhou ou chegou.
 * Só com 'pronta' dá para afirmar que um Pixel não existe nesta empresa.
 */
type LeituraDosPixels = 'carregando' | 'erro' | 'pronta';

function estadoDoSwitch(
  m: MarcaPublica | undefined,
  leitura: LeituraDosPixels
): { tom: TomDoEstado; texto: string } {
  if (!m) {
    if (leitura === 'carregando') {
      return { tom: 'neutral', texto: 'Carregando o estado do Pixel…' };
    }
    if (leitura === 'erro') {
      return { tom: 'warning', texto: 'Estado não lido. Use "Tentar de novo" no aviso acima.' };
    }
    return { tom: 'neutral', texto: 'Pixel não encontrado nesta empresa' };
  }
  if (!m.temToken) return { tom: 'danger', texto: 'Sem token — nada sai' };
  return m.autoDisparo === true
    ? { tom: 'success', texto: 'Ligado' }
    : { tom: 'warning', texto: 'Desligado — vai para a Fila' };
}

/** Os Pixels que a regra usa, com a mesma leitura do servidor (`regraApontaPara`). */
function pixelsDaRegra(r: RegraRoteamento): string[] {
  return r.marcas.length ? r.marcas : ['default'];
}

export function RulesSection({
  regras,
  onChange,
  onSalvar,
  onDescartar,
  sujas,
  salvando,
}: {
  /**
   * O rascunho que a tela mostra: o `regrasRascunho` da `IntegrationsPage`
   * (C5). Nada daqui vai ao disco sem "Salvar regras".
   */
  regras: RegraRoteamento[];
  onChange: (regras: RegraRoteamento[]) => void;
  /** O único caminho que grava regras (C5, T10). */
  onSalvar: (regras: RegraRoteamento[]) => Promise<void>;
  /** Volta ao que está gravado, sem reler o disco. */
  onDescartar: () => void;
  /** Há regra alterada que ainda não foi salva. */
  sujas: boolean;
  salvando: boolean;
}) {
  // A lista vem do store, nunca de uma leitura propria desta tela (IA-R8):
  // esta secao e a Caixa de entrada liam a mesma coisa em dois lugares, e duas
  // copias da lista de Pixel podem divergir dentro da mesma sessao.
  const marcas = useBrandStore((s) => s.marcas);
  // A lista de Pixels pode estar chegando ou ter falhado: lista vazia não
  // quer dizer "esta empresa não tem o Pixel" (T-M12).
  const marcasCarregadas = useBrandStore((s) => s.carregado);
  const marcasCarregando = useBrandStore((s) => s.carregando);
  const erroDasMarcas = useBrandStore((s) => s.erro);
  const leituraDosPixels: LeituraDosPixels =
    !marcasCarregadas || marcasCarregando ? 'carregando' : erroDasMarcas ? 'erro' : 'pronta';
  // A empresa que `pedir()` manda no header `X-Empresa-Id` — a mesma que o PUT
  // de /api/integracoes usa para conferir os Pixels da regra.
  const empresaAtivaId = useEmpresaStore((s) => s.empresaAtivaId);
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<'todas' | ModoRegra | 'desativadas'>('todas');
  const [abertas, setAbertas] = useState<string[]>([]);
  // V7: o link para ligar ou desligar o Pixel vai para a aba Pixels DA
  // empresa do endereço. Fora de `/e/<slug>` (rota antiga), a `/pixels`
  // redireciona.
  const params = useParams<{ slug?: string }>();
  const abaPixels = params?.slug ? `/e/${params.slug}/pixels` : '/pixels';

  const trocar =(i: number, mudanca: Partial<RegraRoteamento>) => {
    const novas = [...regras];
    novas[i] = { ...novas[i], ...mudanca };
    onChange(novas);
  };

  /**
   * 🔴 F2 (auditoria de 23/09/2026): com que Pixels a regra nova NASCE.
   *
   * Antes era sempre `['default']`, o Pixel do Codigo Vencedor. Numa empresa
   * nao padrao ele nem aparece no seletor, entao a regra nascia com um destino
   * invisivel e o PUT de /api/integracoes recusava o salvamento ("o Pixel
   * default e de outra empresa") sem que desse para achar o que desmarcar.
   *
   * Na empresa padrao continua `['default']`. Nas outras: o unico Pixel da
   * empresa, se ela tiver exatamente um; senao nada, e o operador escolhe. O
   * filtro por `empresaId` cobre a lista de Pixels ainda da empresa anterior
   * logo depois de uma troca.
   */
  const pixelsDaRegraNova = (): string[] => {
    if (empresaAtivaId === 'default') return ['default'];
    const daEmpresa = marcas.filter((m) => m.empresaId === empresaAtivaId);
    return daEmpresa.length === 1 ? [daEmpresa[0].id] : [];
  };

  /**
   * UX-04: o que CHEGOU pelo webhook e ainda nao tem regra.
   *
   * Antes o dono colava o webhook, os eventos chegavam e a aba Regras nao dizia
   * nada: a lista so mostra regra que existe. Aqui a tela le a caixa de entrada
   * da empresa aberta e conta, por nome, o que entrou sem regra. Falha de
   * leitura nao mostra aviso nenhum — o aviso e ajuda, nao pode virar erro.
   */
  const [chegaramSemRegra, setChegaramSemRegra] = useState<
    Array<{ nome: string; total: number; sugestao?: string }>
  >([]);
  useEffect(() => {
    let vivo = true;
    pedir<{
      itens: Array<{ eventoOrigem?: string; regraId?: string; origem?: string; eventoMetaSugerido?: string; testePlataforma?: boolean }>;
    }>('/api/inbox?limite=500')
      .then((d) => {
        if (!vivo) return;
        const porNome = new Map<string, { nome: string; total: number; sugestao?: string }>();
        for (const i of d.itens ?? []) {
          const nome = (i.eventoOrigem ?? '').trim();
          if (!nome || i.regraId || i.testePlataforma || nome.startsWith('tag.')) continue;
          const atual = porNome.get(nome) ?? { nome, total: 0, sugestao: i.eventoMetaSugerido };
          atual.total += 1;
          porNome.set(nome, atual);
        }
        setChegaramSemRegra([...porNome.values()].sort((a, b) => b.total - a.total));
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [empresaAtivaId]);

  const comRegra = new Set(regras.map((r) => r.eventoOrigem.trim()));
  const temCuringa = comRegra.has('*');
  const semRegraAgora = temCuringa ? [] : chegaramSemRegra.filter((e) => !comRegra.has(e.nome));

  // UX-21: o exemplo dos campos e um nome que ESTA empresa recebe.
  const exemploDeNome =
    semRegraAgora[0]?.nome ??
    regras.find((r) => r.eventoOrigem && r.eventoOrigem !== '*' && !r.eventoOrigem.startsWith('tag.'))
      ?.eventoOrigem ??
    'nome_do_evento';

  /** Cria a regra ja com o nome que chegou e o evento da Meta que a tabela conhece. Nasce em Manual. */
  const criarRegraPara = (nome: string, sugestao?: string) => {
    // O id sai do nome do evento (e de um contador, se ja existir um igual).
    const base = `r_${nome.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40) || 'evento'}`;
    const usados = new Set(regras.map((r) => r.id));
    let id = base;
    for (let n = 2; usados.has(id); n++) id = `${base}_${n}`;
    const eventoMeta = MAPA_EVENTOS_ORIGEM[nome] || sugestao || 'Purchase';
    onChange([
      ...regras,
      { id, eventoOrigem: nome, eventoMeta, marcas: pixelsDaRegraNova(), modo: 'fila', ativo: true },
    ]);
    setBusca('');
    setFiltro('todas');
    setAbertas((atuais) => [...new Set([...atuais, id])]);
  };

  const adicionar = () => {
    const id = `r_${Date.now().toString(36)}`;
    onChange([
      ...regras,
      {
        id,
        eventoOrigem: '',
        eventoMeta: 'Purchase',
        marcas: pixelsDaRegraNova(),
        modo: 'fila',
        ativo: true,
      },
    ]);
    setBusca('');
    setFiltro('todas');
    setAbertas((atuais) => [...new Set([...atuais, id])]);
    window.setTimeout(() => document.getElementById(`origem-${id}`)?.focus(), 0);
  };

  const salvar = async () => {
    const semNome = regras.find((r) => !r.eventoOrigem.trim());
    if (semNome) {
      setAbertas((atuais) => [...new Set([...atuais, semNome.id])]);
      window.setTimeout(
        () => document.getElementById(`origem-${semNome.id}`)?.focus(),
        0
      );
      toast.error('Há regra sem evento de origem.', {
        description: 'Preencha o nome do evento da plataforma antes de salvar.',
      });
      return;
    }
    await onSalvar(regras);
  };

  // Uma regra automática numa marca SEM código de teste manda para as métricas
  // reais da campanha. É a única combinação que gasta dinheiro sozinha.
  const marcaPorId = new Map(marcas.map((m) => [m.id, m]));
  const autoEmProducao = regras.filter(
    (r) =>
      r.ativo &&
      r.modo === 'auto' &&
      (r.marcas.length ? r.marcas : ['default']).some((id) => {
        const m = marcaPorId.get(id);
        return m ? !m.testCode?.trim() : false;
      })
  );

  const termo = busca.trim().toLocaleLowerCase('pt-BR');
  const visiveis = regras
    .map((regra, indice) => ({ regra, indice }))
    .filter(({ regra }) => {
      // Busca também pelo rótulo em português: quem opera procura por "compra",
      // não por "Purchase".
      const correspondeBusca =
        !termo ||
        regra.eventoOrigem.toLocaleLowerCase('pt-BR').includes(termo) ||
        regra.eventoMeta.toLocaleLowerCase('pt-BR').includes(termo) ||
        (parMeta(regra.eventoMeta)?.pt ?? '').toLocaleLowerCase('pt-BR').includes(termo);
      const correspondeFiltro =
        filtro === 'todas'
          ? true
          : filtro === 'desativadas'
            ? !regra.ativo
            : regra.modo === filtro;
      return correspondeBusca && correspondeFiltro;
    });

  const filtros: Array<{ value: typeof filtro; label: string }> = [
    { value: 'todas', label: 'Todas' },
    { value: 'fila', label: 'Manual' },
    { value: 'auto', label: 'Automático' },
    { value: 'ignorar', label: 'Ignorar' },
    { value: 'desativadas', label: 'Desativadas' },
  ];

  return (
    <div className="flex flex-col gap-3">
      {semRegraAgora.length > 0 && (
        <Callout
          tone="warning"
          icon={ShieldAlert}
          title={`Chegaram eventos de ${semRegraAgora.length} tipo${semRegraAgora.length === 1 ? '' : 's'} sem regra`}
        >
          <p>Sem regra, o evento espera na Fila.</p>
          <ul className="mt-2 flex flex-col gap-2">
            {semRegraAgora.slice(0, 8).map((e) => (
              <li key={e.nome} className="flex flex-wrap items-center gap-2">
                <code className="font-mono text-caption">{e.nome}</code>
                <span className="text-caption text-fg-muted">
                  {e.total} recebido{e.total === 1 ? '' : 's'}
                </span>
                <Button variant="outline" size="sm" onClick={() => criarRegraPara(e.nome, e.sugestao)}>
                  <Plus className="size-4" aria-hidden />
                  Criar regra
                </Button>
              </li>
            ))}
          </ul>
        </Callout>
      )}
      {/* E6a: o título já diz o risco; o corpo fica só com os eventos que
          estão saindo sozinhos para a Meta. */}
      {autoEmProducao.length > 0 && (
        <Callout tone="danger" icon={Zap} title="Há regras automáticas em PRODUÇÃO">
          {autoEmProducao.map((r) => r.eventoOrigem).join(', ')}
        </Callout>
      )}

      {/* Busca, filtros e as duas ações numa linha só, sem caixa em volta. Só um
          botão amarelo por vez: "Nova regra" até haver regra alterada; depois
          o amarelo passa para "Salvar regras" (C5, T10). */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <label className="relative min-w-48 flex-1 basis-64">
          <span className="sr-only">Buscar regra</span>
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
            aria-hidden
          />
          <Input
            value={busca}
            onChange={(event) => setBusca(event.target.value)}
            placeholder={`Buscar por ${exemploDeNome}, Purchase ou compra`}
            className="w-full pl-9"
          />
        </label>
        {/* No celular, uma linha só que rola de lado. */}
        <div
          className="-mx-3 flex max-w-full gap-1.5 overflow-x-auto px-3 [scrollbar-width:none] lg:mx-0 lg:overflow-visible lg:px-0"
          role="group"
          aria-label="Filtrar regras"
        >
          {filtros.map((item) => (
            <button
              key={item.value}
              type="button"
              aria-pressed={filtro === item.value}
              onClick={() => setFiltro(item.value)}
              className={cn(
                'min-h-control-md shrink-0 rounded-control border px-3 text-caption font-medium whitespace-nowrap transition-colors',
                filtro === item.value
                  ? 'border-line border-b-2 border-b-fg-strong bg-surface-3 text-fg-strong'
                  : 'border-line text-fg-muted hover:border-line-control hover:text-fg-body'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant={sujas ? 'outline' : 'default'} onClick={adicionar}>
            <Plus className="size-4" aria-hidden />
            Nova regra
          </Button>
          {/* C5 (T10): com regra alterada, o botão vira o destaque da barra e o
              aviso diz que nada foi gravado ainda — os "Salvar" das outras
              abas não levam regras junto. */}
          <Button variant={sujas ? 'default' : 'outline'} onClick={salvar} disabled={salvando}>
            <Save className="size-4" aria-hidden />
            {salvando ? 'Salvando…' : 'Salvar regras'}
          </Button>
        </div>
      </div>
      {sujas && (
        <div className="flex flex-wrap items-center gap-3">
          <StatusDot tone="warning">Regras alteradas, não salvas</StatusDot>
          <Button variant="ghost" size="sm" onClick={onDescartar} disabled={salvando}>
            <RotateCcw className="size-4" aria-hidden />
            Descartar alterações
          </Button>
        </div>
      )}

      {visiveis.length === 0 ? (
        /* C-12: lista vazia e lista filtrada sao perguntas diferentes. Sem a
           separacao, quem nunca criou regra recebia "remova os filtros" — um
           conselho sobre filtros que ele nunca aplicou. */
        regras.length === 0 ? (
          <EstadoVazio
            icone={Zap}
            titulo="Nenhuma regra ainda"
            motivo="Sem regra, o evento espera na Fila."
            acao={
              <Button variant="outline" onClick={adicionar}>
                <Plus className="size-4" aria-hidden />
                Criar regra
              </Button>
            }
          />
        ) : (
          <EstadoVazio
            cenario="filtrado"
            titulo="Nenhuma regra encontrada"
            motivo={`As ${regras.length} regras existentes não casam com a busca ou com o filtro atual.`}
            acao={
              <Button
                variant="outline"
                onClick={() => {
                  setBusca('');
                  setFiltro('todas');
                }}
              >
                Limpar filtros
              </Button>
            }
          />
        )
      ) : (
      <Accordion
        multiple
        value={abertas}
        onValueChange={(value) => setAbertas(value as string[])}
        className="overflow-hidden rounded-panel border border-line bg-surface-1"
      >
        {visiveis.map(({ regra: r, indice: i }) => {
          const foraDoCatalogo =
            r.eventoOrigem.trim() !== '' &&
            r.eventoOrigem !== '*' &&
            // `tag.*` e nome do proprio console (UX-06).
            !r.eventoOrigem.startsWith('tag.') &&
            !NOMES_CATALOGO.includes(r.eventoOrigem);
          const par = r.modo === 'ignorar' ? null : parMeta(r.eventoMeta);
          const personalizado = r.modo !== 'ignorar' && r.eventoMeta !== '' && par?.padrao === false;
          // E6a: o cabeçalho é uma linha só, "{plataforma} → {Meta} · {modo}"
          // (≤ 12 palavras). A explicação longa do par saiu: o nome técnico
          // continua ao lado, e o formulário aberto diz o resto.
          // V7: o estado das duas travas já no cabeçalho, sem abrir a regra.
          const pixelsDestaRegra = pixelsDaRegra(r);
          const pixelsLigados = pixelsDestaRegra.filter((id) => {
            const m = marcaPorId.get(id);
            return Boolean(m?.temToken) && m?.autoDisparo === true;
          }).length;
          // T-M12: Pixel que ainda não está na lista NÃO conta como desligado
          // enquanto a lista não chegou.
          const pixelsSemLeitura = pixelsDestaRegra.filter((id) => !marcaPorId.has(id)).length;

          return (
            <AccordionItem
              key={r.id}
              value={r.id}
            >
              <AccordionTrigger className="min-h-11 items-center rounded-none px-4 py-2 hover:no-underline">
                <span className="flex min-w-0 flex-1 flex-col gap-1 pr-3 text-left">
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <StatusDot tone={r.ativo ? 'success' : 'neutral'}>
                      {r.ativo ? 'Ativa' : 'Desativada'}
                    </StatusDot>
                    <span className="min-w-0 break-words font-mono text-label font-semibold text-fg-strong">
                      {r.eventoOrigem || 'Nova regra'}
                    </span>
                    <span className="text-fg-muted" aria-hidden>
                      →
                    </span>
                    {par ? (
                      <>
                        <span className="text-label font-semibold text-fg-strong">{par.pt}</span>
                        <span className="break-words font-mono text-caption text-fg-body">
                          {par.tecnico}
                        </span>
                      </>
                    ) : (
                      <span className="text-label font-semibold text-fg-muted">
                        {r.modo === 'ignorar' ? 'Não enviar' : 'Sem evento da Meta'}
                      </span>
                    )}
                    <span className="text-fg-muted" aria-hidden>
                      ·
                    </span>
                    <Badge className="w-fit">
                      {MODOS.find((m) => m.valor === r.modo)?.rotulo}
                    </Badge>
                    {r.modo === 'auto' && r.ativo &&
                      (leituraDosPixels !== 'pronta' && pixelsSemLeitura > 0 ? (
                        <StatusDot tone="neutral">
                          {leituraDosPixels === 'carregando' ? 'Conferindo os Pixels…' : 'Pixels não lidos'}
                        </StatusDot>
                      ) : pixelsLigados === pixelsDestaRegra.length ? (
                        <StatusDot tone="success">
                          {pixelsDestaRegra.length === 1 ? 'Pixel ligado' : 'Pixels ligados'}: sai sozinho
                        </StatusDot>
                      ) : pixelsLigados === 0 ? (
                        <StatusDot tone="warning">
                          {pixelsDestaRegra.length === 1 ? 'Pixel desligado' : 'Pixels desligados'}: vai para a Fila
                        </StatusDot>
                      ) : (
                        <StatusDot tone="warning">
                          {pixelsLigados} de {pixelsDestaRegra.length} Pixels ligados
                        </StatusDot>
                      ))}
                  </span>
                </span>
              </AccordionTrigger>
              <AccordionContent className="border-t border-line px-4 pt-4 pb-4">
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2.5">
                    <Checkbox
                      checked={r.ativo}
                      onCheckedChange={(v) => trocar(i, { ativo: Boolean(v) })}
                      aria-label={`Regra ${r.eventoOrigem || 'nova'} ativa`}
                    />
                    <StatusDot tone={r.ativo ? 'success' : 'neutral'}>
                      {r.ativo ? 'Ativa' : 'Desativada'}
                    </StatusDot>
                  </label>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remover a regra ${r.eventoOrigem || 'nova'}`}
                    onClick={() => onChange(regras.filter((x) => x.id !== r.id))}
                  >
                    <Trash2 className="size-3.5 text-danger" aria-hidden />
                  </Button>
                </div>

                <div className="grid gap-4 lg:grid-cols-3">
                  <Field
                    id={`origem-${r.id}`}
                    label="Nome do evento na plataforma"
                    helper={
                      foraDoCatalogo
                        ? 'Nome fora do catálogo conhecido.'
                        : 'Nome como a plataforma manda. * vale para qualquer outro.'
                    }
                  >
                    <Input
                      id={`origem-${r.id}`}
                      list="eventos-origem"
                      value={r.eventoOrigem}
                      placeholder={exemploDeNome}
                      onChange={(e) => trocar(i, { eventoOrigem: e.target.value.trim() })}
                      className="font-mono"
                    />
                  </Field>

                  <Field
                    id={`meta-${r.id}`}
                    label="Vira qual evento padrão da Meta"
                    helper={
                      r.modo === 'ignorar'
                        ? 'Esta regra não envia nada.'
                        : personalizado
                          ? 'Fora dos padrões da Meta: não otimiza campanha.'
                          : 'O evento que a Meta vai receber.'
                    }
                  >
                    <Select
                      value={r.modo === 'ignorar' ? '' : r.eventoMeta}
                      onValueChange={(v) => v && trocar(i, { eventoMeta: String(v) })}
                    >
                      <SelectTrigger id={`meta-${r.id}`} className="w-full">
                        <span className="flex min-w-0 items-baseline gap-2">
                          {r.modo === 'ignorar' ? (
                            <span className="text-fg-muted">— não envia</span>
                          ) : par ? (
                            <>
                              <span className="truncate text-fg-strong">{par.pt}</span>
                              <span className="font-mono text-caption text-fg-muted">
                                {par.tecnico}
                              </span>
                            </>
                          ) : (
                            <span className="text-fg-muted">escolher</span>
                          )}
                        </span>
                      </SelectTrigger>
                      <SelectContent className="max-h-80">
                        {EVENTOS_META.filter((e) => e.value !== 'Custom').map((e) => (
                          <SelectItem key={e.value} value={e.value}>
                            <span className="flex min-w-0 items-start gap-2">
                              <e.icon className="mt-0.5 size-4 shrink-0 text-fg-muted" aria-hidden />
                              <span className="flex min-w-0 flex-col">
                                <span className="text-label font-medium text-fg-body">
                                  {e.rotuloPt}{' '}
                                  <span className="font-mono text-caption text-fg-muted">
                                    {e.value}
                                  </span>
                                </span>
                                <span className="text-caption text-fg-muted">
                                  {'somenteManual' in e && e.somenteManual
                                    ? 'A plataforma não manda este evento hoje — só para uso manual.'
                                    : e.descricao}
                                </span>
                              </span>
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>

                  <Field
                    id={`modo-${r.id}`}
                    label="Modo"
                    helper={MODOS.find((m) => m.valor === r.modo)?.ajuda}
                  >
                    <Select
                      value={r.modo}
                      onValueChange={(v) => v && trocar(i, { modo: v as ModoRegra })}
                    >
                      <SelectTrigger id={`modo-${r.id}`} className="w-full">
                        <span className="text-fg-strong">
                          {MODOS.find((m) => m.valor === r.modo)?.rotulo}
                        </span>
                      </SelectTrigger>
                      <SelectContent>
                        {MODOS.map((m) => (
                          <SelectItem key={m.valor} value={m.valor}>
                            <span className="flex min-w-0 flex-col">
                              <span className="text-label font-medium text-fg-body">
                                {m.rotulo}
                              </span>
                              <span className="text-caption text-fg-muted">{m.ajuda}</span>
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>

                {/* 19/11/2026: FTD x redepósito. O Purchase continua em todo
                    depósito; no primeiro sai também o FirstPurchase (25/11: era FirstDeposit). Só aparece
                    para Purchase, que é o evento de depósito. */}
                {r.modo !== 'ignorar' && r.eventoMeta === 'Purchase' && (
                  <label className="flex cursor-pointer items-start gap-2.5">
                    <Checkbox
                      className="mt-0.5"
                      checked={Boolean(r.eventoNoPrimeiroDeposito)}
                      onCheckedChange={(v) =>
                        trocar(i, { eventoNoPrimeiroDeposito: v ? 'FirstPurchase' : undefined })
                      }
                      aria-label={`No primeiro depósito da regra ${r.eventoOrigem || 'nova'}, enviar também a primeira compra (${r.eventoNoPrimeiroDeposito || 'FirstPurchase'})`}
                    />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-label font-medium text-fg-body">
                        Na primeira compra, enviar também{' '}
                        <span className="font-mono">{r.eventoNoPrimeiroDeposito || 'FirstPurchase'}</span>
                      </span>
                      <span className="text-caption text-fg-muted">
                        Toda compra continua indo como Compra. Quando a plataforma indica a primeira
                        (ex.: approved_deposits = 1), sai também o FirstPurchase, para otimizar a
                        campanha pela primeira compra. Se o site já manda esse evento pelo navegador,
                        pause lá para não contar duas vezes.
                      </span>
                    </span>
                  </label>
                )}

                {r.modo !== 'ignorar' && (
                  <SeletorDePixel
                    modo="varios"
                    rotulo="Enviar para os pixels"
                    valor={r.marcas}
                    onChange={(ids) => trocar(i, { marcas: ids })}
                  />
                )}

                {/* V7: as DUAS travas do envio automático, juntas e em
                    palavra — a regra (aqui) e o Switch de cada Pixel (na aba
                    Pixels). Quem olha só a regra achava que "Automático"
                    bastava. */}
                {r.modo === 'auto' && (
                  <div className="flex flex-col gap-2 border-t border-line pt-3">
                    <p className="text-label font-semibold text-fg-strong">
                      Só sai sozinho quando as duas estão ligadas
                    </p>
                    <ul className="flex flex-col gap-1.5">
                      <li className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-caption text-fg-body">Esta regra</span>
                        <StatusDot tone={r.ativo ? 'success' : 'warning'}>
                          {r.ativo ? 'Ligada, em Automático' : 'Desativada — nada sai'}
                        </StatusDot>
                      </li>
                      {pixelsDaRegra(r).map((id) => {
                        const m = marcaPorId.get(id);
                        const estado = estadoDoSwitch(m, leituraDosPixels);
                        return (
                          <li key={id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="text-caption text-fg-body">
                              Pixel {m?.nome ?? id}
                            </span>
                            <StatusDot tone={estado.tom}>{estado.texto}</StatusDot>
                          </li>
                        );
                      })}
                    </ul>
                    <Link
                      href={abaPixels}
                      className="self-start text-caption font-medium text-fg-strong underline underline-offset-4"
                    >
                      Ligar ou desligar o Pixel em Pixels
                    </Link>
                  </div>
                )}
              </div>
              </AccordionContent>
            </AccordionItem>
          );
        })}
      </Accordion>
      )}

      <datalist id="eventos-origem">
        {NOMES_CATALOGO.map((n) => (
          <option key={n} value={n} />
        ))}
        <option value="*" />
      </datalist>

      <p className="text-caption text-fg-muted">
        {visiveis.length !== regras.length && `${visiveis.length} de `}
        {regras.length} regra{regras.length === 1 ? '' : 's'} ·{' '}
        {regras.filter((r) => r.ativo && r.modo === 'auto').length} automática
        {regras.filter((r) => r.ativo && r.modo === 'auto').length === 1 ? '' : 's'}
      </p>
    </div>
  );
}

export default RulesSection;
