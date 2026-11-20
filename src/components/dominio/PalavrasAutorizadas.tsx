'use client';

/**
 * "Autorizar sozinho por palavra" (19/11/2026, pedido do Duelo).
 *
 * O cliente que gira de domínio (duelo777.net, duelo.fun, duelo.bet...) perdia
 * coleta a cada site novo até alguém cadastrar à mão. Com a palavra, o site
 * cujo NOME registrável contém ela passa sozinho e aparece na lista com a
 * marca "pela palavra". A régua (mínimo de letras, só no nome registrável) é
 * a mesma do servidor: `palavraQueAutoriza` em tag-dominios.ts.
 */

import React, { useState } from 'react';
import { toast } from 'sonner';
import { X } from '@/components/ui/icones';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/common/primitives';
import { pedir, SessaoExpirada } from '@/lib/cliente-api';
import {
  erroDaPalavra,
  MAX_PALAVRAS,
  nomeRegistravel,
  normalizarPalavra,
} from '@/lib/tag-dominios';

export interface PalavrasAutorizadasProps {
  empresaId: string;
  palavras: string[];
}

export function PalavrasAutorizadas({ empresaId, palavras: iniciais }: PalavrasAutorizadasProps) {
  const [palavras, setPalavras] = useState<string[]>(iniciais);
  const [nova, setNova] = useState('');
  const [salvando, setSalvando] = useState(false);

  const limpa = normalizarPalavra(nova);
  const repetida = palavras.includes(limpa);
  const erro = !nova
    ? null
    : (erroDaPalavra(limpa) ??
      (repetida ? 'Esta palavra já está na lista.' : null) ??
      (palavras.length >= MAX_PALAVRAS ? `Máximo de ${MAX_PALAVRAS} palavras.` : null));

  const gravar = async (lista: string[], sucesso: string): Promise<boolean> => {
    setSalvando(true);
    try {
      const d = await pedir<{ integracoes?: { tag?: { palavrasAutorizadas?: string[] } } }>(
        '/api/integracoes',
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'X-Empresa-Id': empresaId },
          body: JSON.stringify({ tag: { palavrasAutorizadas: lista }, empresaId }),
        }
      );
      setPalavras(d.integracoes?.tag?.palavrasAutorizadas ?? lista);
      toast.success(sucesso);
      return true;
    } catch (e) {
      if (e instanceof SessaoExpirada) return false;
      toast.error('Não foi possível salvar.', {
        description: e instanceof Error ? e.message : 'Erro desconhecido.',
      });
      return false;
    } finally {
      setSalvando(false);
    }
  };

  const adicionar = async () => {
    if (!limpa || erro) return;
    if (await gravar([...palavras, limpa], `Sites com "${limpa}" no nome passam sozinhos.`)) {
      setNova('');
    }
  };

  // Exemplo vivo: mostra em que parte do endereço a palavra é procurada.
  const exemplo = limpa && !erro ? `${limpa}777.net` : 'duelo777.net';

  return (
    <section className="flex flex-col gap-3" aria-labelledby="palavras-titulo">
      <div className="flex flex-col gap-0.5">
        <h2 id="palavras-titulo" className="text-label text-fg-strong">
          Autorizar sozinho por palavra
        </h2>
        <p className="text-caption text-fg-muted">
          Site cujo nome contém a palavra coleta sem cadastro e entra na lista abaixo no primeiro
          evento. Só vale o nome comprado: em {exemplo} a palavra é procurada em &quot;
          {nomeRegistravel(exemplo)}&quot;; em {limpa || 'duelo'}.qualquercoisa.xyz, não.
        </p>
      </div>

      {palavras.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Palavras que autorizam">
          {palavras.map((p) => (
            <li
              key={p}
              className="inline-flex items-center gap-1 rounded-md border border-line-control bg-surface-2 py-1 pl-3 pr-1 font-mono text-caption text-fg-strong"
            >
              {p}
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={salvando}
                aria-label={`Tirar a palavra ${p}`}
                onClick={() =>
                  void gravar(
                    palavras.filter((x) => x !== p),
                    `"${p}" não autoriza mais site novo. Os que já entraram continuam na lista.`
                  )
                }
              >
                <X className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <form
        className="flex flex-wrap items-start gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void adicionar();
        }}
      >
        <div className="min-w-0 flex-1 basis-56">
          <Field id="palavra-nova" label="Palavra" error={erro ?? undefined}>
            <Input
              id="palavra-nova"
              value={nova}
              placeholder="duelo"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setNova(e.target.value)}
              className="font-mono"
            />
          </Field>
        </div>
        <Button type="submit" variant="outline" className="mt-6" disabled={salvando || !limpa || Boolean(erro)}>
          Adicionar palavra
        </Button>
      </form>
    </section>
  );
}

export default PalavrasAutorizadas;
