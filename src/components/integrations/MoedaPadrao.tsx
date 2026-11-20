'use client';

/**
 * "Moeda quando a plataforma não manda moeda" — a moeda padrão desta empresa.
 *
 * Sem escolha, o console faz o que sempre fez: venda sem o campo `currency`
 * vale em BRL. Isso é certo para o xWinner e errado para um projeto em pesos
 * ou em euros cuja plataforma omite o campo — o valor iria à Meta como reais.
 * Criado em 19/11/2026, quando o console passou a atender projetos em outras
 * moedas.
 *
 * Mesmo `salvar` das outras abas; o PUT de /api/integracoes aceita qualquer
 * código ISO 4217 que exista. "BRL (padrão)" manda `''`, que o servidor lê
 * como "apagar" — e apagar é voltar a BRL.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { Field } from '@/components/common/primitives';
import { MOEDAS_PADRAO_SUGERIDAS } from '@/lib/moeda';

const SEM_ESCOLHA = 'brl-padrao';

const NOMES: Record<string, string> = {
  BRL: 'BRL — real',
  USD: 'USD — dólar americano',
  EUR: 'EUR — euro',
  ARS: 'ARS — peso argentino',
  MXN: 'MXN — peso mexicano',
  CLP: 'CLP — peso chileno',
  COP: 'COP — peso colombiano',
  PEN: 'PEN — sol peruano',
  UYU: 'UYU — peso uruguaio',
  PYG: 'PYG — guarani paraguaio',
  BOB: 'BOB — boliviano',
  GBP: 'GBP — libra esterlina',
  CAD: 'CAD — dólar canadense',
  AUD: 'AUD — dólar australiano',
};

export function MoedaPadrao({
  valor,
  onSalvar,
  salvando,
}: {
  valor: string | undefined;
  onSalvar: (moeda: string) => void;
  salvando: boolean;
}) {
  // BRL gravado e "nada gravado" dão no mesmo; a tela mostra os dois como o padrão.
  const salvo = valor && valor !== 'BRL' ? valor : SEM_ESCOLHA;
  const [escolha, setEscolha] = useState<string>(salvo);
  const mudou = escolha !== salvo;
  // Código válido gravado por outro caminho (API) que não está na lista sugerida.
  const opcoes: string[] = [...MOEDAS_PADRAO_SUGERIDAS.filter((c) => c !== 'BRL')];
  if (salvo !== SEM_ESCOLHA && !opcoes.includes(salvo)) opcoes.push(salvo);

  return (
    <div className="flex flex-col gap-3">
      <Field
        id="moeda-padrao"
        label="Moeda quando a plataforma não manda moeda"
        helper="Se o webhook chega sem o campo de moeda, o valor é lido nesta moeda. Projeto em outra moeda precisa escolher aqui; senão a venda vai para a Meta como se fosse em reais."
      >
        <Select value={escolha} onValueChange={(v) => v && setEscolha(String(v))}>
          <SelectTrigger id="moeda-padrao" className="w-full min-w-0 sm:max-w-sm">
            <span className="truncate text-fg-strong">
              {escolha === SEM_ESCOLHA ? 'BRL — real (padrão)' : NOMES[escolha] ?? escolha}
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={SEM_ESCOLHA}>
              <span className="text-label text-fg-body">BRL — real (padrão)</span>
            </SelectItem>
            {opcoes.map((c) => (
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
          onClick={() => onSalvar(escolha === SEM_ESCOLHA ? '' : escolha)}
        >
          Salvar moeda padrão
        </Button>
      </div>
    </div>
  );
}
