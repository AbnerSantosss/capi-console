'use client';

/**
 * "Moeda do símbolo $" — o que o `$` sozinho quer dizer para ESTA empresa.
 *
 * O console não adivinha o `$` (dólar americano, peso argentino, peso
 * mexicano…). Sem esta escolha, toda venda que chega com `"currency": "$"`
 * fica na Fila e não sai para a Meta. Foi o caso do Duelo em 19/11/2026: a
 * Globaltech manda `$` e o depósito é em dólar americano.
 *
 * Grava pelo MESMO `salvar` das outras abas (o PUT de /api/integracoes valida
 * o código). "Não definido" manda `''`, que o servidor lê como "apagar".
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { Field } from '@/components/common/primitives';
import { MOEDAS_DO_CIFRAO } from '@/lib/moeda';

const NENHUMA = 'nenhuma';

const NOMES: Record<string, string> = {
  USD: 'USD — dólar americano',
  ARS: 'ARS — peso argentino',
  MXN: 'MXN — peso mexicano',
  UYU: 'UYU — peso uruguaio',
  CLP: 'CLP — peso chileno',
  COP: 'COP — peso colombiano',
  CAD: 'CAD — dólar canadense',
  AUD: 'AUD — dólar australiano',
};

export function MoedaDoCifrao({
  valor,
  onSalvar,
  salvando,
}: {
  valor: string | undefined;
  onSalvar: (moeda: string) => void;
  salvando: boolean;
}) {
  const salvo = valor || NENHUMA;
  const [escolha, setEscolha] = useState<string>(salvo);
  const mudou = escolha !== salvo;

  return (
    <div className="flex flex-col gap-3">
      <Field
        id="moeda-do-cifrao"
        label="Moeda do símbolo $"
        helper='Quando a plataforma manda só "$", o console não sabe qual moeda é e a venda fica na Fila. Escolha a moeda real desta empresa para que ela saia sozinha com o código certo.'
      >
        <Select value={escolha} onValueChange={(v) => v && setEscolha(String(v))}>
          <SelectTrigger id="moeda-do-cifrao" className="w-full min-w-0 sm:max-w-sm">
            <span className="truncate text-fg-strong">
              {escolha === NENHUMA ? 'Não definido (o "$" fica na Fila)' : NOMES[escolha] ?? escolha}
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NENHUMA}>
              <span className="text-label text-fg-body">Não definido (o &quot;$&quot; fica na Fila)</span>
            </SelectItem>
            {MOEDAS_DO_CIFRAO.map((c) => (
              <SelectItem key={c} value={c}>
                <span className="text-label text-fg-body">{NOMES[c] ?? c}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <div>
        <Button
          type="button"
          disabled={!mudou || salvando}
          onClick={() => onSalvar(escolha === NENHUMA ? '' : escolha)}
        >
          Salvar moeda
        </Button>
      </div>
    </div>
  );
}
