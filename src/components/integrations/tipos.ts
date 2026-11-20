/**
 * Formato de `config/integracoes.json` visto pelo navegador.
 *
 * Nasceu na FASE A do plano multi-empresa: até então estas interfaces moravam
 * dentro de `IntegrationsPage.tsx`, e a tela de Instalação — que passou a ser
 * outra rota — não tinha como descrevê-las sem importar um componente de
 * cliente inteiro só para pegar um tipo. Módulo NEUTRO de propósito: nada aqui
 * importa `server-only`, então servidor e navegador usam a mesma definição.
 *
 * 🔴 Espelha `Integracoes` de `src/lib/config-store.ts`. Campo novo lá precisa
 * de campo novo aqui, senão a tela grava um objeto incompleto no PUT.
 */

import type { RegraRoteamento } from '@/lib/config-store';
import type { ConfigTag } from '@/lib/tag-dominios';
import type { ListaDeTeste } from '@/lib/deteccao-de-teste';

export type EventoRelay = 'dispatch.success' | 'dispatch.error' | 'inbox.received';

export interface Destino {
  id: string;
  nome: string;
  url: string;
  headers: Record<string, string>;
  eventos: EventoRelay[];
  ativo: boolean;
}

export interface Integracoes {
  /** `rotulo` é o apelido público da URL; o segredo continua sendo o último segmento. */
  entrada: { segredo: string; modo: 'fila' | 'auto'; rotulo?: string };
  regras: RegraRoteamento[];
  saida: Destino[];
  /** Chave publica da tag do site e dominios autorizados a usa-la. */
  tag: ConfigTag;
  /**
   * Quem e testador, na palavra do operador.
   *
   * 🔴 Opcional, e a tela TEM que tratar ausencia como lista vazia: quase toda
   * instalacao existente nunca abriu esta aba, e o bloco so aparece no arquivo
   * depois do primeiro save. `cfg.testes?.emails ?? []` em todo lugar.
   */
  testes?: ListaDeTeste;
  /** O que o `$` sozinho quer dizer nesta empresa (ex.: `USD`). `''` no save = apagar. */
  moedaDoCifrao?: string;
  /** A moeda de quando a plataforma não manda moeda (ex.: `ARS`). `''` no save = voltar a BRL. */
  moedaPadrao?: string;
}

export interface Entrega {
  id: string;
  em: string;
  destinoNome: string;
  evento: string;
  httpStatus: number;
  duracaoMs: number;
  tentativas: number;
  ok: boolean;
  erro?: string;
}
