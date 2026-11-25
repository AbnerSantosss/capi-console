/**
 * Que evento da Meta, para quais Pixels e em que modo um webhook recebido vai.
 *
 * Extraído do `webhook-handler` em 25/11/2026 sem mudar nada da lógica, para a
 * seção de teste de webhooks (`/api/testar-webhook`) decidir com a MESMA régua
 * do recebimento real. Um lugar só: se a regra mudar aqui, muda nos dois.
 *
 * Módulo puro: recebe a configuração já lida.
 */
import { acharRegra, type Integracoes, type RegraRoteamento } from './config-store';

export type ModoDaDecisao = 'auto' | 'fila' | 'ignorar';

export interface EntradaDaDecisao {
  cfg: Integracoes;
  /** Nome do evento na origem (ex.: `DEPOSIT_PAYMENT`). */
  nomeOriginal: string | undefined;
  /** O evento da Meta que o parser mapeou pela tabela. */
  evento: string | undefined;
  /** O evento deduzido pelo nome, para nome novo. */
  eventoDeduzido: string | undefined;
  ignorarPeloParser: boolean;
  pagamentoNaoConfirmado: boolean;
}

export interface Decisao {
  regra: RegraRoteamento | undefined;
  modo: ModoDaDecisao;
  /** O evento que vai para a Meta. `undefined` = não há evento para enviar. */
  eventoMeta: string | undefined;
  marcas: string[];
}

/**
 * A regra decide evento da Meta, pixels e modo. Sem regra: o que o parser
 * disser — e se ele mandou ignorar, ignoramos (abandono não é conversão).
 *
 * O fallback é 'fila' por decisão de projeto (regra 3 do CLAUDE.md): não
 * existe interruptor global de automático, `cfg.entrada.modo` não é lido.
 * Ligar automático é sempre por regra nomeada, na tela de Integrações.
 *
 * 🔴 Pagamento NAO confirmado (status pendente, recusado, estornado) passa
 * por cima da regra: a regra diz "este NOME vira Purchase", e sem isto um
 * deposito ainda pendente sairia como compra (regra 1 do CLAUDE.md).
 *
 * Nome NOVO (06/10/2026, decisao do dono): quando da para deduzir o evento
 * pelo nome, o item deixa de ser ignorado e entra na FILA ja com o evento
 * padrao da Meta, esperando a aprovacao. As duas travas do automatico nao
 * mudam: so sai sozinho com regra em `auto` (a exata ou a curinga '*') e o
 * interruptor do Pixel ligado.
 */
export function decidirPelaRegra(e: EntradaDaDecisao): Decisao {
  const regra = e.nomeOriginal ? acharRegra(e.cfg, e.nomeOriginal) : undefined;
  const modoPelaRegra: ModoDaDecisao = regra
    ? regra.modo
    : e.ignorarPeloParser && !e.eventoDeduzido
      ? 'ignorar'
      : 'fila';
  const modo: ModoDaDecisao = e.pagamentoNaoConfirmado ? 'ignorar' : modoPelaRegra;
  const eventoMeta =
    !e.pagamentoNaoConfirmado && regra && regra.modo !== 'ignorar' && regra.eventoMeta
      ? regra.eventoMeta
      : (e.evento ?? e.eventoDeduzido);
  const marcas = regra?.marcas?.length ? regra.marcas : ['default'];
  return { regra, modo, eventoMeta, marcas };
}
