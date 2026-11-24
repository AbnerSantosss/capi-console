/**
 * Os avisos em balão da Visão geral (pedido do dono de 23/11/2026): "avisos
 * como modelo de mensagem, balãozinho ou passo a passo". Três seções:
 *
 *  - "Está tudo ok?": uma conferência por parte do caminho do evento (Pixel,
 *    envio automático, site, plataforma de vendas, Meta, Fila, domínio). Cada
 *    uma diz o que foi medido; quando não está ok, diz o motivo e como resolver.
 *  - "Seus eventos": um balão por evento real que chegou para a empresa.
 *  - "Como instalar": os 6 passos, com o Domínio próprio marcado como opcional.
 *
 * Módulo puro: sem rede, sem disco e sem `Date.now()` escondido (o `agora` vem
 * de fora). Só lê o que a tela já tem: o checklist, o envio automático, os
 * avisos de silêncio, o resumo do período e a lista crua da Fila.
 *
 * Regras (plano da sessão 2026-11-23-avisos-balao-hyperframes):
 *  - só dado real: teste interno e teste da plataforma ficam fora de tudo;
 *  - "Só avisar": nada aqui bloqueia o envio à Meta;
 *  - "Tudo funcionando" só quando não há erro nem atenção, e a Meta já aceitou
 *    um evento real;
 *  - o Domínio próprio é opcional: nunca vira erro nem atenção por estar pendente.
 */
import { enderecoDaAba } from '@/lib/abas-empresa';
import type { ChecklistDaEmpresa, EnvioAutomatico, PassoDoChecklist } from '@/lib/checklist-empresa';
import { traduzirErroDaMeta } from '@/lib/erro-meta';
import type { ResumoInbox } from '@/lib/inbox-resumo';
import { haQuantoTempo, type AvisoDeSilencio } from '@/lib/recebimentos-calculo';
import { textoDeVendasEsperando } from '@/lib/vendas-esperando';
import {
  aceitoDeVerdade,
  ehTesteInterno,
  recusadoDeVerdade,
  statusDaConversao,
  type ItemDaAtividade,
} from '@/lib/visao-geral-calculos';

/* ------------------------------------------------------------------ */
/* Tipos                                                               */
/* ------------------------------------------------------------------ */

/** ok = verde · atencao = âmbar · erro = vermelho · info = neutro. */
export type TomDoBalao = 'ok' | 'atencao' | 'erro' | 'info';

export interface AcaoDoBalao {
  rotulo: string;
  href: string;
}

export interface BalaoDeAviso {
  id: string;
  tom: TomDoBalao;
  titulo: string;
  /** O que foi medido, em uma ou duas frases. */
  situacao: string;
  /** Uma linha que explica o assunto (o que é o evento, de onde ele vem). */
  detalhe?: string;
  /** Por que não está ok. Só quando não está. */
  porque?: string;
  /** Os passos para resolver (ou, em "Como instalar", para fazer). */
  comoResolver?: string[];
  acao?: AcaoDoBalao;
}

export interface CabecalhoDosAvisos {
  tom: TomDoBalao;
  titulo: string;
  frase: string;
}

export interface AvisosDaEmpresa {
  /** O veredito de "Está tudo ok?", para o topo da seção. */
  veredito: CabecalhoDosAvisos;
  tudoOk: BalaoDeAviso[];
  eventos: BalaoDeAviso[];
  instalar: BalaoDeAviso[];
}

export interface EntradaDosAvisos {
  slug: string;
  empresaId: string;
  checklist: Pick<ChecklistDaEmpresa, 'passos' | 'sinais'>;
  /** `null` quando os Pixels não puderam ser lidos. */
  envio: EnvioAutomatico | null;
  /** "Nada chega há N h", por origem (vazio = tudo chegando). */
  silencios: readonly AvisoDeSilencio[];
  /** O resumo do período. `null` enquanto carrega ou quando falhou. */
  resumo: Pick<ResumoInbox, 'porEventoMeta' | 'recusasPorPixel'> | null;
  /** A lista crua da Fila (`GET /api/inbox`). `null` quando não veio. */
  itens: readonly ItemDaAtividade[] | null;
  /** Vendas paradas na Fila. `null` quando a lista não veio. */
  esperando: number | null;
  agora: number;
  /**
   * O nome em português e a explicação de cada evento da Meta. A tela passa
   * `acharEventoPadrao` (`meta-events.ts`); vem de fora porque aquele módulo
   * carrega os ícones, e este precisa rodar no teste sem a biblioteca deles.
   * Sem ele, o balão mostra só o nome técnico.
   */
  catalogo?: (nome: string) => { rotuloPt: string; descricao: string } | undefined;
}

/* ------------------------------------------------------------------ */
/* Ajudantes                                                           */
/* ------------------------------------------------------------------ */

const HORA_MS = 3_600_000;
/** Evento que aceitava e não chega há mais que isto aparece como parado. */
const HORAS_PARA_PARADO = 24;

const ORDEM_DO_TOM: Record<TomDoBalao, number> = { erro: 0, atencao: 1, ok: 2, info: 3 };

function ordenarPorTom(baloes: BalaoDeAviso[]): BalaoDeAviso[] {
  return baloes
    .map((b, i) => ({ b, i }))
    .sort((x, y) => ORDEM_DO_TOM[x.b.tom] - ORDEM_DO_TOM[y.b.tom] || x.i - y.i)
    .map((x) => x.b);
}

function plural(n: number, um: string, varios: string): string {
  return `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;
}

/** "há 2 h" / "agora há pouco"; sem data, `null`. */
function quando(iso: string | null | undefined, agora: number): string | null {
  return haQuantoTempo(iso, agora);
}

function passo(entrada: EntradaDosAvisos, chave: PassoDoChecklist['chave']): PassoDoChecklist | undefined {
  return entrada.checklist.passos.find((p) => p.chave === chave);
}

const PASSOS_DO_WEBHOOK = [
  'Na aba Instalação, copie o endereço do webhook de vendas.',
  'Na plataforma de vendas, crie um webhook para os eventos de venda e cole o endereço (método POST, formato JSON).',
  'A plataforma deve receber a resposta 202. Se receber 401, o endereço foi copiado pela metade: copie de novo.',
  'A próxima venda aprovada aparece em Eventos, na Fila.',
];

const PASSOS_DA_TAG = [
  'Na aba Instalação, copie a tag do site.',
  'Cole a tag no <head> de todas as páginas do site (ou no Google Tag Manager, numa tag HTML personalizada que roda em todas as páginas).',
  'Abra o site num navegador: o primeiro evento aparece aqui em poucos minutos.',
];

const PASSOS_DO_TOKEN = [
  'No Gerenciador de Eventos da Meta, abra o Pixel e vá em Configurações.',
  'Na parte API de Conversões, clique em Gerar token de acesso e copie o token.',
  'Na aba Pixels, cole o token no Pixel desta empresa e salve.',
];

/* ------------------------------------------------------------------ */
/* 1. Está tudo ok?                                                    */
/* ------------------------------------------------------------------ */

function conferirPixel(e: EntradaDosAvisos): BalaoDeAviso | null {
  const p = passo(e, 'pixel');
  if (!p) return null;
  const base = { id: 'ok-pixel', titulo: 'Pixel e token', situacao: p.frase };
  if (p.estado === 'feito') return { ...base, tom: 'ok' };
  if (p.estado === 'erro') {
    return {
      ...base,
      tom: 'erro',
      porque: 'O Polen Track não conseguiu ler os Pixels desta empresa.',
      comoResolver: ['Recarregue a página.', 'Se continuar, abra a aba Pixels e confira se o Pixel aparece na lista.'],
      acao: { rotulo: p.verbo, href: p.href },
    };
  }
  const semPixel = e.checklist.sinais.pixelsCadastrados === 0;
  return {
    ...base,
    tom: 'erro',
    porque: semPixel
      ? 'Sem Pixel cadastrado, o Polen Track não tem para onde mandar os eventos.'
      : 'Sem o token de acesso, a Meta não recebe nenhum evento enviado pelo servidor.',
    comoResolver: semPixel
      ? [
          'No Gerenciador de Eventos da Meta, copie o número do Pixel (o ID do conjunto de dados).',
          'Na aba Pixels, clique em Cadastrar um Pixel e cole o número.',
          ...PASSOS_DO_TOKEN.slice(0, 2),
          'Cole o token no mesmo Pixel e salve.',
        ]
      : PASSOS_DO_TOKEN,
    acao: { rotulo: p.verbo, href: p.href },
  };
}

const PASSO_DO_QUE_FALTA: Record<string, string> = {
  'um Pixel com token': 'Cadastre o token de acesso do Pixel, na aba Pixels.',
  'ligar o envio automático do Pixel': 'Na aba Pixels, ligue o envio automático do Pixel.',
  'ler as regras desta empresa': 'Recarregue a página: as regras desta empresa não puderam ser lidas.',
  'uma regra automática para o Pixel':
    'Na aba Regras, crie uma regra automática que manda a compra aprovada para esse Pixel.',
};

function conferirEnvio(e: EntradaDosAvisos): BalaoDeAviso | null {
  const envio = e.envio;
  if (!envio) return null;
  // O título já diz "Envio automático": a frase não repete.
  const semPrefixo = envio.frase.replace(/^Envio automático:\s*/i, '');
  const frase = semPrefixo.charAt(0).toUpperCase() + semPrefixo.slice(1);
  if (envio.ligado) return { id: 'ok-envio', tom: 'ok', titulo: 'Envio automático', situacao: frase };
  const situacao =
    envio.falta.length > 0 ? `Desligado. Falta ${envio.falta.join(' e ')}.` : frase;
  const passos = envio.falta.map((f) => PASSO_DO_QUE_FALTA[f] ?? `Falta: ${f}.`);
  // Só falta a regra: o passo vai por escrito, sem botão para a aba Regras
  // (T-M21, decisão do dono: "mantém a frase, sem botão").
  const soFaltaRegra = envio.falta.includes('uma regra automática para o Pixel') && envio.falta.length === 1;
  return {
    id: 'ok-envio',
    tom: 'atencao',
    titulo: 'Envio automático',
    situacao,
    porque: 'Sem o envio automático, cada venda fica parada na Fila até alguém enviar à mão.',
    comoResolver: passos,
    ...(soFaltaRegra ? {} : { acao: { rotulo: 'Abrir os Pixels', href: enderecoDaAba(e.slug, 'pixels') } }),
  };
}

function conferirSite(e: EntradaDosAvisos): BalaoDeAviso | null {
  const p = passo(e, 'tag');
  if (!p) return null;
  const instalacao = enderecoDaAba(e.slug, 'fontes');
  const silencio = e.silencios.find((s) => s.origem === 'site');
  if (silencio) {
    return {
      id: 'ok-site',
      tom: 'atencao',
      titulo: 'Eventos do site',
      situacao: silencio.titulo,
      porque:
        'A tag mandava eventos e parou. Em geral, a tag saiu do site, o site mudou de endereço ou o novo endereço não está nos Sites permitidos.',
      comoResolver: [
        'Abra o site e confira se a tag continua no <head> de todas as páginas.',
        'Se o site mudou de endereço, cadastre o novo em Instalação, nos Sites permitidos.',
        'Se o site ficou sem visitas nesse tempo, nada precisa ser feito.',
      ],
      acao: { rotulo: 'Abrir Instalação', href: instalacao },
    };
  }
  if (p.estado === 'feito') {
    const ha = quando(e.checklist.sinais.ultimoHitDaTag, e.agora);
    return {
      id: 'ok-site',
      tom: 'ok',
      titulo: 'Eventos do site',
      situacao: ha ? `A tag está mandando eventos. Último: ${ha}.` : p.frase,
    };
  }
  if (p.estado === 'erro') {
    return {
      id: 'ok-site',
      tom: 'erro',
      titulo: 'Eventos do site',
      situacao: p.frase,
      porque: 'O Polen Track não conseguiu ler a configuração da tag desta empresa.',
      comoResolver: ['Recarregue a página.', 'Se continuar, abra a aba Instalação e confira a tag.'],
      acao: { rotulo: p.verbo, href: p.href },
    };
  }
  const semSite = p.frase.startsWith('Sem domínio');
  return {
    id: 'ok-site',
    tom: 'atencao',
    titulo: 'Eventos do site',
    situacao: p.frase,
    porque: semSite
      ? 'O Polen Track só aceita eventos de sites cadastrados. Sem nenhum, ele recusa tudo o que a tag manda.'
      : 'Sem a tag no site, a Meta não recebe as visitas e os cliques, e os anúncios aprendem com menos sinal.',
    comoResolver: semSite
      ? ['Na aba Instalação, cadastre o endereço do site em Sites permitidos.', ...PASSOS_DA_TAG]
      : PASSOS_DA_TAG,
    acao: { rotulo: p.verbo, href: p.href },
  };
}

function conferirPlataforma(e: EntradaDosAvisos): BalaoDeAviso | null {
  const p = passo(e, 'webhook');
  if (!p) return null;
  const instalacao = enderecoDaAba(e.slug, 'fontes');
  const silencio = e.silencios.find((s) => s.origem === 'plataforma');
  if (silencio) {
    return {
      id: 'ok-plataforma',
      tom: 'atencao',
      titulo: 'Vendas da plataforma',
      situacao: silencio.titulo,
      porque:
        'A plataforma de vendas mandava as vendas e parou. Em geral, o webhook foi desligado, apagado ou trocado de endereço.',
      comoResolver: [
        'Na plataforma de vendas, abra o menu de webhooks e confira se o webhook do Polen Track está ativo.',
        'Se não estiver, copie de novo o endereço em Instalação e cole na plataforma.',
        'Se não houve venda nesse tempo, nada precisa ser feito.',
      ],
      acao: { rotulo: 'Abrir Instalação', href: instalacao },
    };
  }
  if (p.estado === 'feito') {
    const ha = quando(e.checklist.sinais.ultimaEntregaDoWebhook, e.agora);
    return {
      id: 'ok-plataforma',
      tom: 'ok',
      titulo: 'Vendas da plataforma',
      situacao: ha ? `O webhook está entregando as vendas. Última entrega: ${ha}.` : p.frase,
    };
  }
  return {
    id: 'ok-plataforma',
    tom: 'atencao',
    titulo: 'Vendas da plataforma',
    situacao: p.frase,
    porque:
      'Sem o webhook, as vendas aprovadas (o PIX inclusive) não chegam ao Polen Track, e a Meta não fica sabendo delas.',
    comoResolver: PASSOS_DO_WEBHOOK,
    acao: { rotulo: p.verbo, href: p.href },
  };
}

function conferirMeta(e: EntradaDosAvisos): BalaoDeAviso[] {
  const p = passo(e, 'aceito');
  const pixels = enderecoDaAba(e.slug, 'pixels');
  const recusados = `${enderecoDaAba(e.slug, 'eventos')}?vista=fila`;
  const ativas = (e.resumo?.recusasPorPixel ?? []).filter((r) => !r.aceitouDepois && r.recusados > 0);

  if (ativas.length > 0) {
    return ativas.map((r) => {
      const t = traduzirErroDaMeta({ codigo: r.codigo, subcodigo: r.subcodigo });
      const ha = quando(r.ultimaRecusaEm, e.agora);
      const doToken = t.tipo === 'token' || t.tipo === 'permissao';
      return {
        id: `ok-meta-${r.marcaId}`,
        tom: 'erro' as const,
        titulo: 'A Meta está recusando eventos',
        situacao: `A Meta recusou ${plural(r.recusados, 'envio', 'envios')} deste Pixel no período${ha ? `; a última recusa foi ${ha}` : ''}.`,
        porque: t.frase,
        comoResolver: doToken
          ? [
              ...PASSOS_DO_TOKEN.slice(0, 2),
              'Na aba Pixels, clique em Trocar o token e cole o novo.',
              'Os eventos recusados continuam na Fila: depois da troca, envie de novo.',
            ]
          : [t.oQueFazer, 'Os eventos recusados continuam na Fila, com o motivo em cada um.'],
        acao: doToken ? { rotulo: 'Trocar o token', href: pixels } : { rotulo: 'Ver os recusados', href: recusados },
      };
    });
  }
  if (!p) return [];
  if (p.estado === 'feito') {
    const ha = quando(e.checklist.sinais.ultimoAceito, e.agora);
    return [
      {
        id: 'ok-meta',
        tom: 'ok',
        titulo: 'A Meta está aceitando',
        situacao: ha ? `A Meta aceitou um evento real ${ha}.` : p.frase,
      },
    ];
  }
  if (p.estado === 'erro') {
    return [
      {
        id: 'ok-meta',
        tom: 'erro',
        titulo: 'A Meta está recusando eventos',
        situacao: p.frase,
        porque: p.causa ?? 'A Meta respondeu, mas não aceitou os eventos enviados.',
        comoResolver: [
          'Abra a Fila e veja o motivo em cada evento recusado.',
          'Se o motivo for o token, troque o token na aba Pixels e envie de novo.',
        ],
        acao: { rotulo: p.verbo, href: p.href },
      },
    ];
  }
  if (p.semAceiteRecente) {
    return [
      {
        id: 'ok-meta',
        tom: 'atencao',
        titulo: 'Nenhum evento aceito nas últimas 24 h',
        situacao: p.frase,
        porque:
          'Pode ser só falta de venda e de visita. Se houve movimento nesse tempo, algo travou no caminho até a Meta.',
        comoResolver: [
          'Abra Eventos e veja se as vendas de hoje chegaram.',
          'Se elas estão na Fila e não saem, ligue o envio automático.',
          'Se não chegaram, confira o webhook na plataforma de vendas.',
        ],
        acao: { rotulo: 'Ver os eventos', href: enderecoDaAba(e.slug, 'eventos') },
      },
    ];
  }
  return [
    {
      id: 'ok-meta',
      tom: 'atencao',
      titulo: 'A Meta ainda não aceitou nenhum evento',
      situacao: p.frase,
      porque: 'Enquanto nenhum evento real for aceito, não dá para garantir que o caminho até a Meta funciona.',
      comoResolver: [
        'Faça os passos de Como instalar.',
        'Na aba Teste, mande um evento de teste e confira se ele aparece em Testar eventos, no Gerenciador de Eventos da Meta.',
        'O primeiro evento real aceito aparece aqui sozinho.',
      ],
      acao: { rotulo: 'Abrir o Teste', href: enderecoDaAba(e.slug, 'teste') },
    },
  ];
}

function conferirFila(e: EntradaDosAvisos): BalaoDeAviso | null {
  if (e.esperando === null) return null;
  if (e.esperando <= 0) {
    return { id: 'ok-fila', tom: 'ok', titulo: 'Fila em dia', situacao: 'Nenhuma venda parada esperando envio.' };
  }
  const automatico = e.envio?.ligado === true;
  return {
    id: 'ok-fila',
    tom: 'atencao',
    titulo: textoDeVendasEsperando(e.esperando),
    situacao: 'Chegaram e ainda não foram enviadas à Meta.',
    porque: automatico
      ? 'O envio automático está ligado, mas estas vendas ficaram de fora dele. O motivo aparece em cada uma, na Fila.'
      : 'O envio automático não está ligado: toda venda espera alguém enviar.',
    comoResolver: [
      'Abra a Fila e leia o motivo de cada venda.',
      'Envie as que estão certas.',
      ...(automatico ? [] : ['Para não acumular, ligue o envio automático (veja o balão Envio automático).']),
    ],
    acao: { rotulo: 'Abrir a Fila', href: `${enderecoDaAba(e.slug, 'eventos')}?vista=fila` },
  };
}

function conferirDominio(e: EntradaDosAvisos): BalaoDeAviso | null {
  const p = passo(e, 'dominio');
  if (!p) return null;
  const titulo = 'Domínio próprio (opcional)';
  if (p.estado === 'feito') return { id: 'ok-dominio', tom: 'ok', titulo, situacao: p.frase };
  if (p.estado === 'erro') {
    return {
      id: 'ok-dominio',
      tom: 'atencao',
      titulo,
      situacao: p.frase,
      porque: 'O Polen Track não conseguiu ler a configuração desta empresa.',
      comoResolver: ['Recarregue a página.', 'Se continuar, abra a aba Domínio.'],
      acao: { rotulo: p.verbo, href: p.href },
    };
  }
  if (p.estado === 'andamento') {
    return {
      id: 'ok-dominio',
      tom: 'info',
      titulo,
      situacao: p.frase,
      comoResolver: [
        'Espere o responsável pelo site criar o apontamento (CNAME) que a aba Domínio mostra.',
        'Depois do apontamento, o certificado é preparado sozinho.',
      ],
      acao: { rotulo: p.verbo, href: p.href },
    };
  }
  return {
    id: 'ok-dominio',
    tom: 'info',
    titulo,
    situacao: 'Opcional. Sem ele, a tag usa o endereço do Polen Track e tudo funciona.',
    detalhe:
      'Serve só para menos bloqueadores de anúncio barrarem a tag. Não aumenta o tempo do cookie no Safari.',
    comoResolver: COMO_FAZER.dominio,
    acao: { rotulo: p.verbo, href: p.href },
  };
}

function vereditoDe(baloes: readonly BalaoDeAviso[]): CabecalhoDosAvisos {
  const erros = baloes.filter((b) => b.tom === 'erro').length;
  const atencoes = baloes.filter((b) => b.tom === 'atencao').length;
  const pontos = erros + atencoes;
  if (pontos === 0) {
    return {
      tom: 'ok',
      titulo: 'Tudo funcionando',
      frase: 'O que é obrigatório está instalado e a Meta está aceitando os eventos reais.',
    };
  }
  return {
    tom: erros > 0 ? 'erro' : 'atencao',
    titulo: erros > 0 ? `${plural(pontos, 'ponto', 'pontos')} para corrigir` : `${plural(pontos, 'ponto', 'pontos')} para conferir`,
    frase: 'Cada balão abaixo diz o motivo e como resolver.',
  };
}

/* ------------------------------------------------------------------ */
/* 2. Seus eventos                                                     */
/* ------------------------------------------------------------------ */

interface GrupoDoEvento {
  nome: string;
  recebidos: number;
  aceitos: number;
  recusados: number;
  naFila: number;
  ignorados: number;
  soTeste: number;
  /** Foram à Meta, mas sem a resposta de aceite. */
  semResposta: number;
  ultimo: string | null;
  doSite: number;
  daPlataforma: number;
}

/**
 * Nomes que as plataformas mandam fora da lista padrão da Meta. Quem usa lê o
 * nome em português; o nome técnico fica entre parênteses, como nos padrões.
 */
const NOMES_DA_PLATAFORMA: Record<string, string> = {
  checkout_abandoned: 'Carrinho abandonado',
  abandoned_cart: 'Carrinho abandonado',
  cart_abandoned: 'Carrinho abandonado',
  boleto_generated: 'Boleto gerado',
  pix_generated: 'Pix gerado',
  refund: 'Reembolso',
  refunded: 'Reembolso',
  chargeback: 'Estorno',
  subscription_canceled: 'Assinatura cancelada',
  subscription_cancelled: 'Assinatura cancelada',
  first_deposit: 'Primeiro depósito',
  deposit: 'Depósito',
  sign_up: 'Cadastro',
  signup: 'Cadastro',
};

/** O título do balão: o nome em português e, entre parênteses, o técnico. */
function tituloDoEvento(nome: string, rotuloPt: string | undefined): string {
  if (rotuloPt) return `${rotuloPt} (${nome})`;
  const daPlataforma = NOMES_DA_PLATAFORMA[nome.toLowerCase()];
  return daPlataforma ? `${daPlataforma} (${nome})` : `Evento próprio (${nome})`;
}

/** "13 de 94 não foram aceitos: 10 recusados pela Meta, 3 esperando na Fila." */
function porQueNaoForamAceitos(g: GrupoDoEvento): string | null {
  const naoAceitos = g.recebidos - g.aceitos;
  if (naoAceitos <= 0) return null;
  const partes = [
    g.recusados > 0 ? `${plural(g.recusados, 'recusado', 'recusados')} pela Meta` : null,
    g.naFila > 0 ? `${g.naFila} esperando na Fila` : null,
    g.ignorados > 0 ? `${plural(g.ignorados, 'ignorado', 'ignorados')} por uma regra` : null,
    g.soTeste > 0 ? `${g.soTeste} só com o código de teste` : null,
    g.semResposta > 0 ? `${g.semResposta} sem a resposta de aceite da Meta` : null,
  ].filter((p): p is string => p !== null);
  const cabeca = `${naoAceitos} de ${g.recebidos} não ${naoAceitos === 1 ? 'foi aceito' : 'foram aceitos'}`;
  return partes.length > 0 ? `${cabeca}: ${partes.join(', ')}.` : `${cabeca}.`;
}

function nomeDoEvento(i: ItemDaAtividade): string | null {
  if (typeof i.eventoMeta === 'string' && i.eventoMeta !== '') return i.eventoMeta;
  if (typeof i.evento === 'string' && i.evento !== '') return i.evento;
  return null;
}

function agrupar(itens: readonly ItemDaAtividade[], empresaId: string): GrupoDoEvento[] {
  const grupos = new Map<string, GrupoDoEvento>();
  for (const i of itens) {
    if ((i.empresaId ?? 'default') !== empresaId) continue;
    if (ehTesteInterno(i)) continue;
    const nome = nomeDoEvento(i);
    if (!nome) continue;
    let g = grupos.get(nome);
    if (!g) {
      g = {
        nome,
        recebidos: 0,
        aceitos: 0,
        recusados: 0,
        naFila: 0,
        ignorados: 0,
        soTeste: 0,
        semResposta: 0,
        ultimo: null,
        doSite: 0,
        daPlataforma: 0,
      };
      grupos.set(nome, g);
    }
    g.recebidos += 1;
    if (aceitoDeVerdade(i)) g.aceitos += 1;
    if (recusadoDeVerdade(i)) g.recusados += 1;
    const status = statusDaConversao(i);
    if (status === 'fila') g.naFila += 1;
    if (status === 'ignorado') g.ignorados += 1;
    if (status === 'teste') g.soTeste += 1;
    if (status === 'enviado') g.semResposta += 1;
    if (i.origem === 'tag') g.doSite += 1;
    else g.daPlataforma += 1;
    if (typeof i.recebidoEm === 'string' && (g.ultimo === null || i.recebidoEm > g.ultimo)) g.ultimo = i.recebidoEm;
  }
  return [...grupos.values()];
}

function deOnde(g: GrupoDoEvento): string {
  if (g.doSite > 0 && g.daPlataforma > 0) return 'do site e da plataforma de vendas';
  return g.doSite > 0 ? 'do site (tag)' : 'da plataforma de vendas (webhook)';
}

function balaoDoEvento(g: GrupoDoEvento, e: EntradaDosAvisos): BalaoDeAviso {
  const catalogo = e.catalogo?.(g.nome);
  const titulo = tituloDoEvento(g.nome, catalogo?.rotuloPt);
  const doPeriodo = e.resumo?.porEventoMeta.find((c) => c.eventoMeta === g.nome);
  const contas = doPeriodo
    ? `No período: ${plural(doPeriodo.recebidos, 'recebido', 'recebidos')}, ${plural(doPeriodo.aceitos, 'aceito', 'aceitos')} pela Meta.`
    : `Nos últimos registros: ${plural(g.recebidos, 'recebido', 'recebidos')}, ${plural(g.aceitos, 'aceito', 'aceitos')} pela Meta.`;
  const naoAceitos = porQueNaoForamAceitos(g);
  const ha = quando(g.ultimo, e.agora);
  const situacao = `${contas}${ha ? ` Último: ${ha}.` : ''}`;
  const origem = deOnde(g);
  const detalhe = `${catalogo ? `${catalogo.descricao} ` : ''}Vem ${origem}.`;
  const base = { id: `evento-${g.nome}`, titulo, situacao, detalhe };
  const fila = `${enderecoDaAba(e.slug, 'eventos')}?vista=fila`;
  // Nada de botão para a aba Regras (T-M21): o passo diz onde, por escrito.

  if (g.recusados > 0 && g.aceitos === 0) {
    return {
      ...base,
      tom: 'erro',
      porque: 'A Meta respondeu e não aceitou estes eventos.',
      comoResolver: [
        'Abra a Fila e leia o motivo em cada evento recusado.',
        'Em Está tudo ok?, o balão da recusa mostra como resolver.',
      ],
      acao: { rotulo: 'Ver os recusados', href: fila },
    };
  }
  if (g.ignorados === g.recebidos) {
    return {
      ...base,
      tom: 'info',
      porque: 'Uma regra desta empresa manda ignorar este evento: ele não vai para a Meta.',
      comoResolver: ['Se este evento deve ir para a Meta, troque a regra dele na aba Regras.'],
    };
  }
  if (g.naFila > 0 && g.aceitos === 0) {
    const automatico = e.envio?.ligado === true;
    return {
      ...base,
      tom: 'atencao',
      porque: automatico
        ? 'Os eventos chegam, mas ficam na Fila: nenhuma regra automática manda este evento para a Meta.'
        : 'Os eventos chegam, mas ficam na Fila: o envio automático não está ligado.',
      comoResolver: automatico
        ? ['Na aba Regras, crie uma regra automática para este evento.', 'Enquanto isso, envie da Fila à mão.']
        : ['Ligue o envio automático (veja o balão Envio automático, em Está tudo ok?).', 'Enquanto isso, envie da Fila à mão.'],
      acao: { rotulo: 'Abrir a Fila', href: fila },
    };
  }
  if (g.soTeste > 0 && g.aceitos === 0) {
    return {
      ...base,
      tom: 'atencao',
      porque:
        'Estes eventos foram com o código de teste da Meta: aparecem em Testar eventos, mas não contam para os anúncios.',
      comoResolver: ['Quando terminar de testar, tire o código de teste do Pixel, na aba Pixels.'],
      acao: { rotulo: 'Abrir os Pixels', href: enderecoDaAba(e.slug, 'pixels') },
    };
  }
  // Parte aceita e parte parada na Fila ou recusada: diz quantos e por quê.
  if (naoAceitos && (g.recusados > 0 || g.naFila > 0)) {
    const passos: string[] = [];
    if (g.recusados > 0) passos.push('Abra a Fila e leia o motivo em cada evento recusado.');
    if (g.naFila > 0) passos.push('Envie da Fila os que estão certos.');
    if (g.naFila > 0 && e.envio?.ligado !== true) {
      passos.push('Para não acumular, ligue o envio automático (veja o balão Envio automático, em Está tudo ok?).');
    }
    return {
      ...base,
      tom: 'atencao',
      porque: `${naoAceitos} Os outros foram aceitos.`,
      comoResolver: passos,
      acao: { rotulo: g.recusados > 0 ? 'Ver os recusados' : 'Abrir a Fila', href: fila },
    };
  }
  const parado = g.ultimo !== null && e.agora - Date.parse(g.ultimo) > HORAS_PARA_PARADO * HORA_MS;
  // O que não foi aceito sem precisar de você (regra, teste): só explica.
  const resto = naoAceitos ? ` ${naoAceitos}` : '';
  if (parado) {
    const doSite = g.doSite > 0 && g.daPlataforma === 0;
    return {
      ...base,
      tom: 'info',
      porque: doSite
        ? `Nenhum chegou nas últimas 24 h. A tag só manda este evento quando alguém faz isso no site.${resto}`
        : `Nenhum chegou nas últimas 24 h. A plataforma de vendas só manda este evento quando isso acontece nela.${resto}`,
      comoResolver: [
        doSite
          ? 'Se houve movimento no site nesse tempo e ele não chegou, confira a tag na aba Instalação.'
          : 'Se houve movimento nesse tempo e ele não chegou, confira o webhook na plataforma de vendas.',
      ],
      acao: { rotulo: 'Abrir Instalação', href: enderecoDaAba(e.slug, 'fontes') },
    };
  }
  return naoAceitos ? { ...base, tom: 'ok', porque: naoAceitos } : { ...base, tom: 'ok' };
}

function montarEventos(e: EntradaDosAvisos): BalaoDeAviso[] {
  if (e.itens === null) return [];
  const grupos = agrupar(e.itens, e.empresaId).sort((a, b) => b.recebidos - a.recebidos);
  if (grupos.length === 0) {
    return [
      {
        id: 'evento-nenhum',
        tom: 'info',
        titulo: 'Nenhum evento chegou ainda',
        situacao: 'Assim que a tag ou o webhook mandarem o primeiro evento real, ele aparece aqui.',
        detalhe: 'Teste interno não aparece nesta lista.',
        comoResolver: ['Siga os passos de Como instalar.'],
        acao: { rotulo: 'Abrir Instalação', href: enderecoDaAba(e.slug, 'fontes') },
      },
    ];
  }
  return ordenarPorTom(grupos.map((g) => balaoDoEvento(g, e)));
}

/* ------------------------------------------------------------------ */
/* 3. Como instalar                                                    */
/* ------------------------------------------------------------------ */

const TITULO_DO_PASSO: Record<PassoDoChecklist['chave'], string> = {
  empresa: 'Empresa criada',
  pixel: 'Pixel e token',
  dominio: 'Domínio próprio (opcional)',
  tag: 'Tag no site',
  webhook: 'Webhook de vendas',
  aceito: 'Primeiro evento aceito pela Meta',
};

const COMO_FAZER: Record<PassoDoChecklist['chave'], string[]> = {
  empresa: ['A empresa já existe. Em Configurações ficam o nome e o endereço dela.'],
  pixel: [
    'No Gerenciador de Eventos da Meta, copie o número do Pixel (o ID do conjunto de dados).',
    'Na aba Pixels, cadastre o Pixel com esse número.',
    ...PASSOS_DO_TOKEN.slice(0, 2),
    'Cole o token no mesmo Pixel e salve.',
  ],
  dominio: [
    'Na aba Domínio, clique em "Adicionar domínio" e escolha o subdomínio (ex.: m).',
    'Quem cuida do DNS do site cria o CNAME que a aba mostra.',
    'Clique em "Conferir de novo" até ficar pronto.',
  ],
  tag: ['Na aba Instalação, cadastre o endereço do site em Sites permitidos.', ...PASSOS_DA_TAG],
  webhook: PASSOS_DO_WEBHOOK,
  aceito: [
    'Com o Pixel, a tag e o webhook prontos, espere o primeiro evento real (uma visita ou uma venda).',
    'Se ele ficar na Fila, envie à mão ou ligue o envio automático.',
    'Teste interno não conta: só evento real aceito pela Meta completa este passo.',
  ],
};

function tomDoPasso(p: PassoDoChecklist): TomDoBalao {
  if (p.estado === 'feito') return 'ok';
  if (p.estado === 'erro') return 'erro';
  if (p.chave === 'dominio') return 'info';
  return p.estado === 'andamento' ? 'info' : 'atencao';
}

function montarInstalar(e: EntradaDosAvisos): BalaoDeAviso[] {
  return e.checklist.passos.map((p, i) => ({
    id: `passo-${p.chave}`,
    tom: tomDoPasso(p),
    titulo: `${i + 1}. ${TITULO_DO_PASSO[p.chave]}`,
    situacao: p.frase,
    ...(p.estado === 'erro' && p.causa ? { porque: p.causa } : {}),
    comoResolver: COMO_FAZER[p.chave],
    acao: { rotulo: p.verbo, href: p.href },
  }));
}

/* ------------------------------------------------------------------ */
/* Entrada única                                                       */
/* ------------------------------------------------------------------ */

export function montarAvisosDaEmpresa(e: EntradaDosAvisos): AvisosDaEmpresa {
  const conferencias: BalaoDeAviso[] = [];
  const somar = (b: BalaoDeAviso | null) => {
    if (b) conferencias.push(b);
  };
  somar(conferirPixel(e));
  somar(conferirEnvio(e));
  somar(conferirSite(e));
  somar(conferirPlataforma(e));
  conferencias.push(...conferirMeta(e));
  somar(conferirFila(e));
  somar(conferirDominio(e));
  const tudoOk = ordenarPorTom(conferencias);
  return {
    veredito: vereditoDe(tudoOk),
    tudoOk,
    eventos: montarEventos(e),
    instalar: montarInstalar(e),
  };
}
