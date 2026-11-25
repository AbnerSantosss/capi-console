import { estadoDoProcesso } from './estado-do-processo';
import 'server-only';

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

import { parseWebhook, ehPayloadPlano, type ClassificacaoEvento, type MotivoIgnorar } from './parser';
import { qualPadraoConhecido, type MotivoDeTeste } from './deteccao-de-teste';
import { limparPayload } from './payload-sensivel';
import { normalizarMoeda } from './moeda';
import { ehCompra } from './inbox-resumo';
import { lerRecebimentos, registrarRecebimento, semearRecebimentos } from './recebimentos';
import { ehSimulacaoDoConsole, type RecebimentosDaEmpresa } from './recebimentos-calculo';
import { sinaisDoPayload } from './inbox-sinais';
import { gravarAtomico, naFila } from './arquivo-atomico';
import { EMPRESA_DEFAULT_ID } from './config-store';
import { LIMITE_POR_EMPRESA, manterUltimosPorEmpresa } from './inbox-teto';
import type { ResultadoGoogle } from './google-config';

/**
 * Caixa de entrada de webhooks.
 *
 * Por que existe: hoje o operador copia o JSON do n8n/Bitrix na mao e cola no
 * console. E o passo mais lento e e onde o fbc se perde. Com a caixa de
 * entrada, o payload chega inteiro e vira um clique.
 *
 * Persistencia: logs/inbox.jsonl (append-only, ja no .gitignore por conter
 * dados de comprador) + um buffer em memoria para a listagem e o SSE.
 */

const DIR = path.join(process.cwd(), 'logs');
const ARQ = path.join(DIR, 'inbox.jsonl');
/**
 * Status e resultados vao para um segundo arquivo, tambem append-only. Reescrever
 * o inbox.jsonl a cada mudanca de status corromperia o historico num restart no
 * meio da escrita — e sem persistir, todo item voltava a "novo" depois do deploy,
 * abrindo espaco para disparar de novo a mesma venda.
 */
const ARQ_EVENTOS = path.join(DIR, 'inbox-resultados.jsonl');
/**
 * Quantos itens da caixa ficam em memoria, POR EMPRESA (M-05).
 *
 * 1000 desde o plano do painel: a contagem dos cards e a lista aberta pelo
 * clique vem daqui, e 100 nao cobre 30 dias. Desde a M-05 o teto e de cada
 * empresa: a que recebe muita visita nao tira da memoria a venda da outra.
 * O corte em si mora em `inbox-teto.ts`.
 */
const LIMITE_MEMORIA = LIMITE_POR_EMPRESA;

export type StatusEntrada = 'novo' | 'carregado' | 'disparado' | 'ignorado';

/**
 * O resultado de um disparo, por pixel (P-12).
 *
 * `marcaId` diz QUAL cadastro deste app foi usado; `pixelId` diz PARA ONDE a
 * conversao foi. Sao coisas diferentes, e so a segunda sobrevive ao cadastro
 * ser apagado: `marca_lx8k2p` nao existe fora daqui, o ID do Pixel existe no
 * Gerenciador de Eventos da Meta.
 *
 * `pixelId` e OPCIONAL porque este tipo tambem descreve o que ja esta gravado
 * em `logs/inbox-resultados.jsonl`, escrito antes de o campo existir. Nenhuma
 * linha antiga e reescrita: a tela le a ausencia e mostra "Pixel removido" sem
 * numero. Ausencia = comportamento de hoje.
 */
export interface ResultadoPorPixel {
  marcaId: string;
  /** Ausente em registro antigo. Presente em tudo que for gravado agora. */
  pixelId?: string;
  /** Evento da Meta deste resultado (Purchase, FirstPurchase…). Ausente em registro antigo. */
  evento?: string;
  status: string;
  httpStatus?: number;
  eventsReceived?: number;
  fbtraceId?: string;
  erro?: string;
  /** Código do erro da Meta (`error.code`), só quando ela recusou. Ausente em registro antigo. */
  codigoMeta?: number;
  /** Subcódigo do erro da Meta (`error.error_subcode`). Ausente em registro antigo. */
  subcodigoMeta?: number;
  modoTeste?: boolean;
  herdados?: string[];
  emq?: number;
}

export interface ItemInbox {
  id: string;
  recebidoEm: string;
  origem: string;
  /**
   * Empresa dona da entrega, resolvida pela CREDENCIAL que chegou (o segredo
   * do webhook, a chave da tag) — nunca pela empresa aberta no navegador: do
   * outro lado de um webhook nao ha navegador nenhum.
   *
   * Opcional porque item gravado antes desta fase nao tem o campo, e a
   * ausencia significa `default`. A ausencia e resolvida na LEITURA, como a
   * de `nomeCliente`: nenhuma linha antiga e reescrita.
   */
  empresaId?: string;
  /** Nome do evento detectado pelo parser. */
  evento?: string;
  valor?: number;
  moeda?: string;
  /**
   * Nome do cliente, COMPLETO e sem mascara.
   *
   * O e-mail continua mascarado (`emailMascarado`) porque e-mail e credencial
   * de acesso; nome nao e. O operador precisa do nome inteiro para achar a
   * pessoa no backoffice antes de decidir disparar — que e exatamente a
   * pergunta que a caixa de entrada existe para responder.
   *
   * Opcional: todo item gravado antes desta fase nao tem o campo. A ausencia e
   * resolvida na leitura (ver `carregarDoDisco`), nunca reescrevendo o arquivo.
   */
  nomeCliente?: string;
  /** E-mail mascarado. O valor inteiro fica so no payload. */
  emailMascarado?: string;
  /**
   * SHA-256 (hex) do e-mail inteiro, depois de `trim` + minusculas — ver
   * `hashDoEmail`. Serve SO para contar compras do mesmo comprador
   * (`contarComprasDoEmail`).
   *
   * 🔴 Nunca vai para a tela. Todo ponto que devolve item para fora deste
   * modulo passa por `paraTela`, que tira este campo: a lista, o `acharEntrada`,
   * o retorno de `marcarStatus`/`anotarResultado`/`registrarEntrada` e o aviso
   * aos ouvintes do SSE. Ele fica na memoria e no `logs/inbox.jsonl` (que ja
   * guarda o payload inteiro, com o e-mail em claro), e em nenhum outro lugar.
   *
   * Opcional: item gravado antes desta correcao nao tem o campo e fica FORA da
   * contagem — nunca reescrevemos linha antiga para encaixa-lo (append-only).
   */
  emailHash?: string;
  orderId?: string;
  temFbc: boolean;
  temFbp: boolean;
  /**
   * Atribuicao de CLIQUE, que nao e a mesma coisa que `temFbc`/`temFbp`.
   *
   * `temFbc`/`temFbp` dizem que o cookie do navegador viajou. `temFbclid` diz
   * que existe o parametro que a Meta usa para atribuir ao criativo exato — e e
   * essa a pergunta que o operador faz antes de um disparo em lote ("estas
   * vendas vieram de anuncio?"). `temGclid` marca trafego do Google: serve para
   * conferencia de gasto e NUNCA decide disparo para a Meta.
   *
   * Opcionais pelo mesmo motivo de `nomeCliente`: item antigo nao tem.
   */
  temFbclid?: boolean;
  temGclid?: boolean;
  /** Sinal booleano do ttclid (TikTok Ads), nunca o valor. */
  temTtclid?: boolean;
  /** Sinal booleano do msclkid (Microsoft Ads), nunca o valor. */
  temMsclkid?: boolean;
  emq?: number;
  status: StatusEntrada;
  payload: unknown;
  /** Nome do evento como veio da plataforma (ex.: purchase_approved). */
  eventoOrigem?: string;
  /** Evento da Meta que a regra escolheu. */
  eventoMeta?: string;
  regraId?: string;
  /**
   * Modo que a REGRA pediu, escalar, como sempre foi.
   *
   * Continua sendo gravado — `logs/inbox.jsonl` e append-only e toda a tela
   * atual le este campo. O que ele NAO diz mais, desde a FASE 6, e o que
   * aconteceu de fato: com dois Pixels de destino, um pode ter saido sozinho e
   * o outro ter ficado na fila. Quem precisa do resultado le `modoPorMarca`.
   */
  modo?: 'auto' | 'fila' | 'ignorar';
  /**
   * Modo efetivo POR MARCA, depois de aplicar a trava do Pixel (§9.4.3).
   *
   * Aditivo: ausente em todo item gravado antes da FASE 6, e a tela trata a
   * ausencia caindo de volta em `modo`. Nunca reescrevemos linha antiga.
   */
  modoPorMarca?: Record<string, 'auto' | 'fila'>;
  /**
   * Por que a marca ficou na fila. So texto de tela: nenhuma decisao le isto.
   *
   * O vocabulario e fechado e vive em `modo-por-marca.ts` (`MotivoFila`);
   * aqui ele aparece por extenso porque `inbox.ts` descreve um formato de
   * arquivo, e um formato de arquivo nao deve importar o motor que o escreve.
   */
  motivoFila?: Record<string, 'regra-em-fila' | 'auto-do-pixel-desligado' | 'sem-token'>;
  /** false quando o nome do evento nao esta no catalogo conhecido. */
  conhecido?: boolean;
  /* --- campos de leitura: explicam a decisao, nao mudam roteamento nenhum --- */
  /** Como o parser classificou o nome do evento. */
  classificacao?: ClassificacaoEvento;
  /** Por que nada foi enviado. Separa 'regra' de 'sem equivalente' e de 'teste'. */
  motivoIgnorar?: MotivoIgnorar;
  /** true para o botao "Testar" da plataforma (ping): entrega OK, nada a enviar. */
  testePlataforma?: boolean;
  /** true quando o payload e de teste da equipe (cupom de R$ 0,01, @example.com). */
  testeInterno?: boolean;
  /**
   * Por que o console achou que isto e teste. Preenchido junto com
   * `testeInterno` e tambem — e SO ai esta a novidade — quando ele NAO e teste
   * mas ficou sob suspeita (o mesmo e-mail em varias compras).
   *
   * 🔴 Suspeita NAO e `testeInterno`. Item suspeito continua contando nas
   * metricas e continua disparavel por clique; o que ele perde e o direito de
   * sair sozinho. Fundir os dois campos faria uma venda real que so PARECE
   * teste sumir das porcentagens — e o produto existe para nao perder venda.
   */
  motivoDeTeste?: MotivoDeTeste;
  /** Frase pronta explicando a marca acima. Texto de tela, em portugues. */
  explicacaoDeTeste?: string;
  /**
   * true = o automatico foi barrado por suspeita e o item esperou clique humano.
   * Gravado no recebimento para a tela conseguir dizer POR QUE aquela venda
   * ficou na fila num dia em que o automatico estava ligado.
   */
  autoBloqueadoPorSuspeita?: boolean;
  /** Formato do payload reconhecido: A (plataforma, ex. xWinner), B (gateway) ou outro. */
  formato?: 'A' | 'B' | 'plano' | 'outro';
  /** Apelido que veio na URL. null = chegou pela URL antiga, de um segmento so. */
  rotuloRecebido?: string | null;
  /** true quando o apelido da URL difere do configurado. Nunca recusa a entrega. */
  rotuloDivergente?: boolean;
  /** O que a heuristica deduziu do nome, para nome novo. */
  eventoMetaSugerido?: string;
  /** true quando `eventoMeta` veio dessa deducao (nome fora do catalogo). */
  eventoDeduzido?: boolean;
  /** Um resultado por pixel, preenchido depois do disparo. */
  resultados?: unknown[];
  /**
   * O que o GA4 e o Google Ads responderam, um por destino e evento. Separado
   * de `resultados` de proposito: as metricas e as recusas da Meta leem
   * `resultados` e nao mudam com a saida do Google.
   */
  resultadosGoogle?: ResultadoGoogle[];
}

// Um objeto só por processo (ver `estado-do-processo.ts`): a página e as rotas
// de API leem e escrevem a MESMA memória.
const E = estadoDoProcesso('inbox', () => ({
  memoria: [] as ItemInbox[],
  carregado: false,
  leituraEmVoo: null as Promise<void> | null,
}));

type Ouvinte = (item: ItemInbox, tipo: 'novo' | 'atualizado') => void;
const ouvintes = new Set<Ouvinte>();

export function assinar(fn: Ouvinte): () => void {
  ouvintes.add(fn);
  return () => ouvintes.delete(fn);
}

/**
 * Avisa TODOS os ouvintes do SSE, sem filtro nenhum: item ignorado, teste da
 * plataforma e nome desconhecido tambem sobem para a tela. O operador pediu
 * para ver tudo o que chega — esconder o ignorado e o que faz parecer que o
 * canal morreu.
 */
function avisar(item: ItemInbox, tipo: 'novo' | 'atualizado') {
  // O SSE serializa o que recebe e manda para o navegador: o ouvinte ganha a
  // copia de tela, sem `emailHash`, e nunca o objeto da memoria.
  const limpo = paraTela(item);
  for (const fn of ouvintes) {
    try {
      fn(limpo, tipo);
    } catch {
      /* um ouvinte quebrado nao derruba o recebimento */
    }
  }
}

export function mascararEmail(email?: string): string | undefined {
  if (!email || !email.includes('@')) return undefined;
  const [usuario, dominio] = email.split('@');
  const visivel = usuario.slice(0, 2);
  return `${visivel}${'*'.repeat(Math.max(1, usuario.length - 2))}@${dominio}`;
}

/**
 * Chave de contagem por comprador: SHA-256 (hex) do e-mail INTEIRO, depois de
 * `trim` e minusculas. `undefined` quando nao ha e-mail (vazio ou sem `@`).
 *
 * Por que nao a mascara: `mascararEmail` guarda so as duas primeiras letras e o
 * tamanho do nome, entao `maria@gmail.com`, `marta@gmail.com` e
 * `mauro@gmail.com` viram todos `ma***@gmail.com` — tres pessoas contadas como
 * uma, e o automatico travado por "e-mail repetido" numa venda legitima. O
 * hash do e-mail inteiro separa as tres e junta `Maria@Gmail.com ` com
 * `maria@gmail.com`, que e a mesma pessoa.
 *
 * Usa o `node:crypto` deste modulo, de proposito sem importar `meta-capi.ts`:
 * a caixa de entrada descreve um arquivo e nao deve puxar o motor de envio.
 */
export function hashDoEmail(email?: string): string | undefined {
  const e = (email ?? '').trim().toLowerCase();
  if (!e || !e.includes('@')) return undefined;
  return crypto.createHash('sha256').update(e).digest('hex');
}

/**
 * Copia do item para sair deste modulo: tudo, menos `emailHash`.
 *
 * 🔴 Obrigatoria em todo ponto de saida (lista, `acharEntrada`, retorno de
 * `registrarEntrada`/`marcarStatus`/`anotarResultado` e aviso do SSE). A copia
 * e rasa: quem recebe nao muda a memoria trocando um campo de primeiro nivel.
 */
export function paraTela(item: ItemInbox): ItemInbox {
  const copia: ItemInbox = { ...item };
  delete copia.emailHash;
  return copia;
}

/**
 * A leitura EM VOO, para quem chegar no meio dela esperar em vez de passar reto.
 *
 * 🔴 Corrige uma corrida que só aparecia com duas chamadas simultâneas. O antigo
 * `carregado = true` ficava ANTES do `await fs.readFile`: quem entrasse no
 * mesmo tick via a trava já levantada, voltava na hora e lia `memoria` ainda
 * vazia. Com uma requisição por vez ninguém via nada; com o Painel e a caixa de
 * entrada carregando juntos na primeira tela, o Painel mostrava "0 eventos" —
 * mentira de tela, e da pior espécie, porque um F5 a desfazia.
 */

async function carregarDoDisco() {
  if (E.carregado) return;
  if (E.leituraEmVoo) return E.leituraEmVoo;
  E.leituraEmVoo = lerTudoDoDisco().finally(() => {
    E.leituraEmVoo = null;
  });
  return E.leituraEmVoo;
}

/**
 * Conserta, SO EM MEMORIA, o item gravado antes de 06/10/2026 (UX-01/02/03/14).
 *
 * O arquivo e append-only e nao e reescrito; o que muda e o que a tela e o
 * disparo enxergam:
 *
 * - o payload perde credencial, codigo do PIX e documento (`limparPayload`);
 * - a moeda gravada como `R$` vira `BRL`;
 * - o item de payload PLANO (Globaltech), que foi gravado com o valor dividido
 *   por 100 e sem identidade, e relido pelo parser de hoje: valor, moeda,
 *   pedido, nome, e-mail e cookies. E se ele so era "teste" por causa do valor
 *   errado, deixa de ser.
 *
 * 🔴 Nao mexe em `status`, `modo` nem `motivoIgnorar`: o que aconteceu com o
 * item (foi ignorado por falta de regra) e historia, e historia nao se reescreve.
 */
function reavaliarItemAntigo(item: ItemInbox): void {
  try {
    item.payload = limparPayload(item.payload);
    if (typeof item.moeda === 'string') {
      const m = normalizarMoeda(item.moeda);
      if (m.codigo && m.codigo !== item.moeda) item.moeda = m.codigo;
    }
    if (item.formato === 'plano' || !ehPayloadPlano(item.payload)) return;

    const r = parseWebhook(JSON.stringify(item.payload));
    const texto = (k: string) =>
      typeof r.fields[k] === 'string' && r.fields[k] !== '' ? (r.fields[k] as string) : undefined;

    const valor = texto('value') !== undefined ? Number(texto('value')) : undefined;
    if (valor !== undefined && Number.isFinite(valor)) item.valor = valor;
    if (texto('currency')) item.moeda = texto('currency');
    if (!item.orderId && texto('orderId')) item.orderId = texto('orderId');
    if (!item.emailMascarado) item.emailMascarado = mascararEmail(texto('email'));
    if (!item.emailHash) item.emailHash = hashDoEmail(texto('email'));
    const nome = [texto('firstName'), texto('lastName')].filter(Boolean).join(' ');
    if (!item.nomeCliente && nome) item.nomeCliente = nome;
    if (!item.temFbp && texto('fbp')) item.temFbp = true;
    if (!item.temFbc && texto('fbc')) item.temFbc = true;

    // "Teste" marcado so pelo padrao conhecido e reconferido com o valor certo.
    // O que o OPERADOR cadastrou (e-mail ou nome na lista) nao e tocado.
    if (item.testeInterno && item.motivoDeTeste === 'padrao-conhecido') {
      const ainda = qualPadraoConhecido({
        email: texto('email'),
        nome,
        valor: item.valor,
        eventId: texto('eventId'),
      });
      if (ainda === null) {
        item.testeInterno = false;
        delete item.motivoDeTeste;
        delete item.explicacaoDeTeste;
      }
    }
  } catch {
    /* item antigo que nao da para reler fica como estava */
  }
}

async function lerTudoDoDisco() {
  try {
    const txt = await fs.readFile(ARQ, 'utf8');
    E.memoria = txt
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l) as ItemInbox;
        } catch {
          return null;
        }
      })
      .filter((x): x is ItemInbox => x !== null);

    // Teto POR EMPRESA (M-05): cada empresa fica com os ultimos itens DELA.
    // O arquivo no disco nao e tocado; o corte e so do que sobe para a memoria.
    E.memoria = manterUltimosPorEmpresa(E.memoria, LIMITE_MEMORIA, EMPRESA_DEFAULT_ID);

    // Retrofit dos sinais em item antigo, SO EM MEMORIA.
    //
    // `logs/inbox.jsonl` e append-only e e o historico de vendas reais: reescrever
    // o arquivo para encaixar campo novo trocaria um beneficio de tela por um
    // risco de corromper o registro num restart no meio da escrita. O payload
    // inteiro ja esta em cada linha, entao o calculo e local e barato — e so
    // acontece uma vez por processo, porque `carregado` trava a releitura.
    //
    // `temFbclid === undefined` e o marcador de "linha de antes desta fase";
    // preenchemos apenas o que falta, para nunca sobrescrever o que o
    // recebimento ja tinha decidido.
    // Item gravado entre a FASE B (13/09) e o plano do painel ja tem
    // `temFbclid` mas NAO tem `temTtclid`: por isso o `continue` exige os dois
    // marcadores, e cada atribuicao e protegida por `=== undefined`.
    for (const item of E.memoria) reavaliarItemAntigo(item);

    for (const item of E.memoria) {
      if (item.temFbclid !== undefined && item.temTtclid !== undefined) continue;
      const sinais = sinaisDoPayload(item.payload);
      if (item.temFbclid === undefined) item.temFbclid = sinais.temFbclid;
      if (item.temGclid === undefined) item.temGclid = sinais.temGclid;
      if (item.temTtclid === undefined) item.temTtclid = sinais.temTtclid;
      if (item.temMsclkid === undefined) item.temMsclkid = sinais.temMsclkid;
      if (item.nomeCliente === undefined && sinais.nomeCliente) {
        item.nomeCliente = sinais.nomeCliente;
      }
    }
  } catch {
    E.memoria = [];
  }

  // Reaplica status e resultados gravados depois do recebimento.
  try {
    const txt = await fs.readFile(ARQ_EVENTOS, 'utf8');
    const porId = new Map(E.memoria.map((i) => [i.id, i]));
    for (const l of txt.split('\n')) {
      if (!l) continue;
      try {
        const e = JSON.parse(l) as {
          tipo: string;
          id: string;
          status?: StatusEntrada;
          resultados?: ResultadoPorPixel[];
          resultadosGoogle?: ResultadoGoogle[];
        };
        const item = porId.get(e.id);
        if (!item) continue;
        if (e.tipo === 'status' && e.status) item.status = e.status;
        if (e.tipo === 'resultado' && e.resultados) item.resultados = e.resultados;
        if (e.tipo === 'resultado-google' && e.resultadosGoogle) item.resultadosGoogle = e.resultadosGoogle;
      } catch {
        /* linha corrompida */
      }
    }
  } catch {
    /* ainda nao houve disparo nenhum */
  }

  // M-02: a hora da última entrega e a contagem, por empresa e por origem,
  // começam do que a memória já tem. `semearRecebimentos` nunca lança.
  await semearRecebimentos(E.memoria, EMPRESA_DEFAULT_ID);

  // A trava só sobe no FIM, com `memoria` já preenchida. Se a leitura lançar
  // antes daqui, `carregado` continua `false` e a próxima chamada tenta de novo
  // — melhor do que travar o processo inteiro numa caixa de entrada vazia.
  E.carregado = true;
}

async function anotar(registro: Record<string, unknown>) {
  await fs.mkdir(DIR, { recursive: true });
  await fs.appendFile(ARQ_EVENTOS, JSON.stringify({ ...registro, em: new Date().toISOString() }) + '\n', 'utf8');
}

export async function registrarEntrada(
  entrada: Omit<ItemInbox, 'id' | 'recebidoEm' | 'status'> &
    Partial<Pick<ItemInbox, 'status'>>
): Promise<ItemInbox> {
  await carregarDoDisco();

  // Espalha primeiro e deriva depois: com `...entrada` no fim, um chamador que
  // passe `status: undefined` explicitamente apagava o padrao e gravava item sem
  // status — que a tela nao sabe pintar.
  //
  // 🔴 O payload e limpo ANTES de ir para a memoria e para o disco (UX-14):
  // credencial do jogador, codigo do PIX e documento nao sao gravados.
  const item: ItemInbox = {
    ...entrada,
    payload: limparPayload(entrada.payload),
    id: crypto.randomUUID(),
    recebidoEm: new Date().toISOString(),
    status: entrada.status ?? 'novo',
  };

  E.memoria.push(item);
  // Teto POR EMPRESA (M-05): so a empresa DESTE item pode ter passado do teto,
  // e so ela perde o item mais antigo dela. As outras ficam como estavam.
  const empresaDoItem = item.empresaId ?? EMPRESA_DEFAULT_ID;
  let quantosDaEmpresa = 0;
  for (const i of E.memoria) {
    if ((i.empresaId ?? EMPRESA_DEFAULT_ID) === empresaDoItem) quantosDaEmpresa++;
  }
  if (quantosDaEmpresa > LIMITE_MEMORIA) {
    E.memoria = manterUltimosPorEmpresa(E.memoria, LIMITE_MEMORIA, EMPRESA_DEFAULT_ID);
  }

  await fs.mkdir(DIR, { recursive: true });
  await fs.appendFile(ARQ, JSON.stringify(item) + '\n', 'utf8');

  // M-02: anota a hora e soma a entrega desta empresa (plataforma ou site).
  // O teste simulado pelo console (pedido `sim_…`) não conta: não veio de fora.
  if (!ehSimulacaoDoConsole(item.orderId)) {
    await registrarRecebimento(item.empresaId ?? EMPRESA_DEFAULT_ID, item.origem, item.recebidoEm);
  }

  avisar(item, 'novo');

  return paraTela(item);
}

/** M-02: a última entrega e a contagem desta empresa, por origem (plataforma e site). */
export async function recebimentosDaEmpresa(empresaId: string): Promise<RecebimentosDaEmpresa> {
  await carregarDoDisco();
  return lerRecebimentos(empresaId);
}

/**
 * Quantas COMPRAS ja existem na caixa com este mesmo e-mail — o numero que
 * `avaliarTeste` usa para desconfiar de um checkout sendo martelado.
 *
 * 🔴 A chave e o `emailHash` (SHA-256 do e-mail inteiro, ver `hashDoEmail`),
 * e NAO a mascara. A mascara guarda so as duas primeiras letras e o tamanho do
 * nome: `maria@gmail.com`, `marta@gmail.com` e `mauro@gmail.com` davam todos
 * `ma***@gmail.com` e contavam como uma pessoa so — tres compradoras diferentes
 * e o automatico travado por "e-mail repetido" numa venda real. Com o hash,
 * cada e-mail conta so as proprias compras.
 *
 * Item sem `emailHash` (gravado antes desta correcao, ou sem e-mail) fica FORA
 * da contagem. O efeito e contar a menos por um tempo — no pior caso uma
 * suspeita que so aparece mais tarde —, o que e melhor que reescrever o
 * historico append-only para encaixar o campo.
 *
 * Nao conta o item que esta chegando: quem chama soma 1 se quiser incluir.
 */
export async function contarComprasDoEmail(
  emailHash: string | undefined,
  empresaId?: string
): Promise<number> {
  if (!emailHash) return 0;
  await carregarDoDisco();
  let n = 0;
  for (const i of E.memoria) {
    if (!i.emailHash || i.emailHash !== emailHash) continue;
    if (empresaId !== undefined && (i.empresaId ?? EMPRESA_DEFAULT_ID) !== empresaId) continue;
    // `ehCompra` olha o evento da Meta, a mesma regua do painel: duas contas de
    // "compra" diferentes no mesmo produto seriam duas respostas para a mesma
    // pergunta.
    if (ehCompra(i)) n++;
  }
  return n;
}

/**
 * A caixa, do mais novo para o mais velho.
 *
 * SEM `empresaId` devolve TUDO, de proposito: o disparo automatico e os testes
 * leem a caixa inteira, e filtrar por padrao esconderia item deles. Quem
 * desenha tela passa o `empresaId` e ve so o que e da empresa aberta.
 */
export async function listarEntradas(limite = 50, empresaId?: string): Promise<ItemInbox[]> {
  await carregarDoDisco();
  const base =
    empresaId === undefined
      ? E.memoria
      : E.memoria.filter((i) => (i.empresaId ?? EMPRESA_DEFAULT_ID) === empresaId);
  return [...base].reverse().slice(0, limite).map(paraTela);
}

/**
 * O instante em que a memória DESTA empresa começa, SE ela está no teto.
 *
 * Desde a M-05 cada empresa tem os últimos `LIMITE_MEMORIA` itens dela. Com a
 * memória da empresa no teto, antes deste instante pode faltar item dela — o
 * resumo usa isso para não mostrar "0" num dia que não leu. `null`: a empresa
 * não chegou ao teto e a memória tem tudo o que o arquivo tem dela.
 *
 * O `empresaId` é obrigatório de propósito: não existe mais "teto de todas".
 */
export async function inicioDaMemoriaNoTeto(empresaId: string): Promise<number | null> {
  await carregarDoDisco();
  let quantos = 0;
  let inicio = Number.POSITIVE_INFINITY;
  for (const i of E.memoria) {
    if ((i.empresaId ?? EMPRESA_DEFAULT_ID) !== empresaId) continue;
    quantos++;
    const t = Date.parse(i.recebidoEm);
    if (Number.isFinite(t) && t < inicio) inicio = t;
  }
  if (quantos < LIMITE_MEMORIA) return null;
  return Number.isFinite(inicio) ? inicio : null;
}

export async function acharEntrada(id: string): Promise<ItemInbox | undefined> {
  await carregarDoDisco();
  const item = E.memoria.find((i) => i.id === id);
  return item ? paraTela(item) : undefined;
}

export async function marcarStatus(id: string, status: StatusEntrada) {
  await carregarDoDisco();
  const item = E.memoria.find((i) => i.id === id);
  if (!item) return undefined;
  item.status = status;
  await anotar({ tipo: 'status', id, status }).catch(() => {});
  avisar(item, 'atualizado');
  return paraTela(item);
}

/** Guarda o resultado por pixel do disparo e avisa a tela pelo SSE. */
export async function anotarResultado(id: string, resultados: ResultadoPorPixel[]) {
  await carregarDoDisco();
  const item = E.memoria.find((i) => i.id === id);
  if (!item) return undefined;
  item.resultados = resultados;
  await anotar({ tipo: 'resultado', id, resultados }).catch(() => {});
  avisar(item, 'atualizado');
  return paraTela(item);
}

/**
 * Guarda o que o GA4 e o Google Ads responderam, sem apagar o de outro
 * destino ou evento do mesmo item (Purchase e FirstPurchase convivem).
 *
 * 🔴 Um `enviado` ja gravado nunca e trocado por outro status: e ele que
 * impede o reenvio depois de um reinicio (a deduplicacao em memoria some).
 */
export async function anotarResultadoGoogle(id: string, novos: ResultadoGoogle[]) {
  await carregarDoDisco();
  const item = E.memoria.find((i) => i.id === id);
  if (!item || !novos.length) return item ? paraTela(item) : undefined;
  const chave = (r: ResultadoGoogle) => `${r.destino}|${r.evento}`;
  const atuais = item.resultadosGoogle ?? [];
  const jaEnviados = new Set(atuais.filter((r) => r.status === 'enviado').map(chave));
  const aceitos = novos.filter((n) => !jaEnviados.has(chave(n)));
  const mantidos = atuais.filter((r) => !aceitos.some((n) => chave(n) === chave(r)));
  item.resultadosGoogle = [...mantidos, ...aceitos];
  await anotar({ tipo: 'resultado-google', id, resultadosGoogle: item.resultadosGoogle }).catch(() => {});
  avisar(item, 'atualizado');
  return paraTela(item);
}

/**
 * Esvazia a caixa.
 *
 * SEM `empresaId` e o comportamento de sempre: os dois arquivos somem.
 *
 * COM `empresaId` saem so as linhas daquela empresa. Aqui a reescrita e
 * inevitavel (o append-only nao sabe apagar), entao ela passa por
 * `gravarAtomico`: tmp + fsync + rename. Ou fica o arquivo velho inteiro ou o
 * novo inteiro — um restart no meio nunca deixa o historico de venda pela
 * metade, que e o motivo pelo qual `inbox.jsonl` evita reescrita no resto do
 * modulo.
 *
 * `inbox-resultados.jsonl` nao carrega `empresaId` (cada linha so referencia o
 * id do item), por isso a limpeza dele e pelos ids que sairam.
 *
 * 🔴 Linha corrompida NUNCA e descartada: sem conseguir ler o dono, apagar
 * seria apostar que ela era desta empresa — e o historico de outra empresa nao
 * pode pagar por um palpite.
 */
export async function limparEntradas(empresaId?: string) {
  await carregarDoDisco();

  if (empresaId === undefined) {
    E.memoria = [];
    try {
      await fs.rm(ARQ, { force: true });
      await fs.rm(ARQ_EVENTOS, { force: true });
    } catch {
      /* arquivo pode nem existir */
    }
    return;
  }

  await naFila(ARQ, async () => {
    // Le do DISCO, nao de `memoria`: a memoria guarda so os ultimos 100 itens,
    // e reescrever o arquivo a partir dela apagaria todo o resto do historico.
    let linhas: string[];
    try {
      linhas = (await fs.readFile(ARQ, 'utf8')).split('\n').filter(Boolean);
    } catch {
      return; // nada gravado ainda
    }

    const apagados = new Set<string>();
    const mantidas: string[] = [];
    for (const l of linhas) {
      let item: ItemInbox | null = null;
      try {
        item = JSON.parse(l) as ItemInbox;
      } catch {
        item = null;
      }
      if (item && (item.empresaId ?? EMPRESA_DEFAULT_ID) === empresaId) {
        apagados.add(item.id);
        continue;
      }
      mantidas.push(l);
    }
    if (!apagados.size) return;

    /**
     * Nao sobrou linha nenhuma: o arquivo SAI do disco, nao fica com zero byte.
     *
     * E o contrato que a tela e o teste C20 ja tinham antes desta fase — "e ai
     * sim os dois .jsonl foram apagados" —, e enquanto existir so a empresa
     * padrao (que e o caso da producao hoje) este e exatamente o caminho que o
     * botao de limpar percorre. Escopar a limpeza por empresa nao pode mudar,
     * de lambuja, o que o operador ve depois de confirmar.
     */
    if (!mantidas.length) {
      await fs.rm(ARQ, { force: true });
    } else {
      await gravarAtomico(ARQ, mantidas.map((l) => l + '\n').join(''));
    }

    try {
      const eventos = (await fs.readFile(ARQ_EVENTOS, 'utf8')).split('\n').filter(Boolean);
      const sobrou = eventos.filter((l) => {
        try {
          return !apagados.has((JSON.parse(l) as { id?: string }).id ?? '');
        } catch {
          return true;
        }
      });
      if (sobrou.length !== eventos.length) {
        if (!sobrou.length) {
          await fs.rm(ARQ_EVENTOS, { force: true });
        } else {
          await gravarAtomico(ARQ_EVENTOS, sobrou.map((l) => l + '\n').join(''));
        }
      }
    } catch {
      /* ainda nao houve disparo nenhum */
    }

    E.memoria = E.memoria.filter((i) => !apagados.has(i.id));
  });
}
