'use client';

import * as React from 'react';

import { Spinner } from '@/components/common/Esqueleto';
import { Callout, Field, Section, StatusDot } from '@/components/common/primitives';
import { Recolhido } from '@/components/common/Recolhido';
import { SeletorDePixel } from '@/components/pixels/SeletorDePixel';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { AlertTriangle, CheckCircle2, Clock, Send, Square, Webhook, XCircle } from '@/components/ui/icones';
import { Input } from '@/components/ui/input';
import { ErroApi, SessaoExpirada, pedir } from '@/lib/cliente-api';
import { ehCodigoDeTeste } from '@/lib/dados-de-teste';
import {
  CENARIOS_DE_WEBHOOK,
  DESCRICAO_DO_CENARIO,
  gerarJogadorDeTeste,
  type CenarioDeWebhook,
  type JogadorDeTeste,
} from '@/lib/webhooks-de-teste';
import { useBrandStore } from '@/stores/useBrandStore';

/** Um evento da Meta saído do webhook (ver `/api/testar-webhook`). */
interface EventoDaResposta {
  evento: string;
  eventId: string | null;
  papel: 'principal' | 'extra';
  enviado: boolean;
  ok: boolean;
  httpStatus: number | null;
  fbtraceId: string | null;
  erro: string | null;
}

interface RespostaDoWebhook {
  ok: boolean;
  cenario: CenarioDeWebhook;
  payload: Record<string, unknown>;
  regra: { eventoOrigem: string; modo: string; eventoMeta: string | null } | null;
  modo: string;
  pixelNaRegra: boolean;
  eventos: EventoDaResposta[];
  aviso: string | null;
}

type Linha =
  | { estado: 'aguardando' }
  | { estado: 'enviando' }
  | { estado: 'pronto'; resposta: RespostaDoWebhook }
  | { estado: 'erro'; mensagem: string }
  | { estado: 'parado' };

const INTERVALO_MS = 1000;

async function esperar(ms: number, parar: () => boolean): Promise<void> {
  const fim = Date.now() + ms;
  while (Date.now() < fim && !parar()) {
    await new Promise((r) => window.setTimeout(r, 100));
  }
}

/**
 * Seção "Webhooks da plataforma" da aba Teste (pedido do dono, 25/11/2026).
 *
 * Simula os webhooks que a plataforma manda (cadastro, depósito criado, pago,
 * FTD, STD) com o MESMO formato dos reais, e cada um passa pela leitura, pela
 * regra e pela montagem do recebimento de verdade. O evento chega em "Testar
 * eventos" com o nome que a regra escolhe (Purchase, FirstPurchase…); só o
 * `test_event_code` diferencia do real.
 *
 * Cada rodada usa um jogador de teste novo, o mesmo em todos os cenários: o
 * FTD cai no mesmo depósito do 1º pagamento e o STD no do 2º, como no real.
 */
export function WebhooksDeTeste({ empresaId }: { empresaId: string }) {
  const marcas = useBrandStore((s) => s.marcas);
  const carregado = useBrandStore((s) => s.carregado);

  const daEmpresa = marcas.filter((m) => m.empresaId === empresaId);
  const comToken = daEmpresa.filter((m) => m.temToken);
  const [escolhido, setEscolhido] = React.useState('');
  const brandId = escolhido || (comToken.length === 1 ? comToken[0].id : '');
  const marca = daEmpresa.find((m) => m.id === brandId);

  const [codigoDigitado, setCodigoDigitado] = React.useState<string | null>(null);
  const [pixelDoCodigo, setPixelDoCodigo] = React.useState(brandId);
  if (pixelDoCodigo !== brandId) {
    setPixelDoCodigo(brandId);
    setCodigoDigitado(null);
  }
  const codigo = codigoDigitado ?? marca?.testCode?.trim() ?? '';
  const codigoInvalido = Boolean(codigo.trim()) && !ehCodigoDeTeste(codigo);

  const [marcados, setMarcados] = React.useState<ReadonlySet<CenarioDeWebhook>>(
    () => new Set(CENARIOS_DE_WEBHOOK)
  );
  const fila = CENARIOS_DE_WEBHOOK.filter((c) => marcados.has(c));

  const [linhas, setLinhas] = React.useState<Partial<Record<CenarioDeWebhook, Linha>>>({});
  const [jogador, setJogador] = React.useState<JogadorDeTeste | null>(null);
  const [rodando, setRodando] = React.useState(false);
  const [bloqueio, setBloqueio] = React.useState<null | 'sessao' | 'empresa'>(null);
  const pararRef = React.useRef(false);

  React.useEffect(
    () => () => {
      pararRef.current = true;
    },
    []
  );

  let motivo = '';
  if (!carregado) motivo = 'Carregando os Pixels…';
  else if (!marca) motivo = 'Escolha o Pixel.';
  else if (!marca.temToken) motivo = 'Falta o token deste Pixel. Complete em Pixels.';
  else if (!codigo.trim()) motivo = 'Cole o código de teste (TEST…).';
  else if (!ehCodigoDeTeste(codigo)) motivo = 'O código começa com TEST.';
  else if (fila.length === 0) motivo = 'Marque pelo menos um webhook.';
  const pode = !motivo && !rodando && !bloqueio;

  const mudarLinha = (c: CenarioDeWebhook, linha: Linha) => setLinhas((a) => ({ ...a, [c]: linha }));

  async function disparar() {
    if (!pode || !marca) return;
    // Jogador novo a cada rodada: a Meta não junta dois testes na mesma pessoa
    // nem deduplica o depósito de uma rodada com o da anterior.
    const novo = gerarJogadorDeTeste(Date.now());
    setJogador(novo);
    const cenarios = [...fila];
    const codigoDoEnvio = codigo.trim();

    pararRef.current = false;
    setRodando(true);
    setLinhas(Object.fromEntries(cenarios.map((c) => [c, { estado: 'aguardando' } as Linha])));

    let i = 0;
    for (; i < cenarios.length; i++) {
      if (pararRef.current) break;
      const c = cenarios[i];
      mudarLinha(c, { estado: 'enviando' });
      try {
        const r = await pedir<RespostaDoWebhook>('/api/testar-webhook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Empresa-Id': empresaId },
          body: JSON.stringify({ cenario: c, brandId: marca.id, testEventCode: codigoDoEnvio, jogador: novo }),
        });
        mudarLinha(c, { estado: 'pronto', resposta: r });
      } catch (e) {
        if (e instanceof SessaoExpirada) {
          setBloqueio('sessao');
          mudarLinha(c, { estado: 'erro', mensagem: 'Sua sessão venceu. Entre de novo.' });
        } else if (e instanceof ErroApi && e.status === 409) {
          setBloqueio('empresa');
          mudarLinha(c, { estado: 'erro', mensagem: 'A empresa mudou em outra aba. Recarregue a página.' });
        } else {
          mudarLinha(c, {
            estado: 'erro',
            mensagem: e instanceof ErroApi ? e.message : 'Sem resposta do console. Confira a conexão.',
          });
        }
        i++;
        break;
      }
      if (i < cenarios.length - 1) await esperar(INTERVALO_MS, () => pararRef.current);
    }

    const restantes = cenarios.slice(i);
    if (restantes.length) {
      setLinhas((atual) => {
        const nova = { ...atual };
        for (const c of restantes) if (nova[c]?.estado === 'aguardando') nova[c] = { estado: 'parado' };
        return nova;
      });
    }
    setRodando(false);
  }

  const alternar = (c: CenarioDeWebhook, marcado: boolean) =>
    setMarcados((atual) => {
      const novo = new Set(atual);
      if (marcado) novo.add(c);
      else novo.delete(c);
      return novo;
    });

  const prontos = Object.values(linhas).filter((l) => l?.estado === 'pronto') as Extract<Linha, { estado: 'pronto' }>[];
  const eventosAceitos = prontos.flatMap((l) => l.resposta.eventos).filter((e) => e.ok).length;
  const pixelForaDaRegra = prontos.some((l) => l.resposta.eventos.length > 0 && !l.resposta.pixelNaRegra);

  return (
    <Section
      id="teste-webhooks"
      title="Webhooks da plataforma"
      description="O mesmo formato dos webhooks reais, pela mesma regra. Só vai para Testar eventos."
    >
      <Callout tone="info" icon={Webhook}>
        Cada webhook chega à Meta com o nome que a regra dá a ele (ex.: Purchase, FirstPurchase). Os dados
        são de teste (e-mail @example.com); no recebimento real, dados assim seriam marcados como teste.
      </Callout>

      {bloqueio && (
        <Callout tone="danger" icon={AlertTriangle}>
          {bloqueio === 'sessao' ? 'Sua sessão venceu. Entre de novo.' : 'Esta aba é de outra empresa. Recarregue a página.'}
        </Callout>
      )}

      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <SeletorDePixel modo="unico" id="webhook-pixel" rotulo="Pixel" valor={brandId} onChange={setEscolhido} />
        <Field
          id="webhook-codigo"
          label="Código de teste"
          param="test_event_code"
          helper={
            codigoDigitado === null && marca?.testCode?.trim()
              ? 'Código de teste salvo neste Pixel. Troque se o Testar eventos mostrar outro.'
              : 'Começa com TEST. Sem código salvo no Pixel, copie em Testar eventos.'
          }
          error={codigoInvalido ? 'Começa com TEST e só tem letras e números.' : undefined}
        >
          <Input
            id="webhook-codigo"
            value={codigo}
            onChange={(e) => setCodigoDigitado(e.target.value)}
            placeholder="TEST12345"
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            aria-invalid={codigoInvalido || undefined}
          />
        </Field>
      </div>

      <ul className="min-w-0 divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface-1">
        {CENARIOS_DE_WEBHOOK.map((c) => {
          const d = DESCRICAO_DO_CENARIO[c];
          const linha = linhas[c];
          return (
            <li key={c} className="flex min-h-11 min-w-0 flex-col justify-center gap-1 px-4 py-2">
              <div className="flex min-w-0 items-center gap-3">
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                  <Checkbox
                    checked={marcados.has(c)}
                    disabled={rodando}
                    onCheckedChange={(v) => alternar(c, Boolean(v))}
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-label font-medium text-fg-strong">{d.titulo}</span>
                    <span className="truncate font-mono text-caption text-fg-muted">
                      {d.evento} · {d.detalhe}
                    </span>
                  </span>
                </label>
                <EstadoDoCenario linha={linha} />
              </div>
              {linha?.estado === 'erro' && <p className="pl-6.5 text-caption text-fg-body">{linha.mensagem}</p>}
              {linha?.estado === 'pronto' && <ResultadoDoCenario resposta={linha.resposta} />}
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center gap-2">
        <Button size="lg" className="flex-1" onClick={() => void disparar()} disabled={!pode}>
          {rodando ? (
            <>
              <Spinner />
              Enviando webhooks de teste…
            </>
          ) : (
            <>
              <Send className="size-4" aria-hidden />
              {fila.length === 1 ? 'Testar 1 webhook' : `Testar ${fila.length} webhooks`}
            </>
          )}
        </Button>
        {rodando && (
          <Button size="lg" variant="outline" onClick={() => (pararRef.current = true)}>
            <Square className="size-4" aria-hidden />
            Parar
          </Button>
        )}
      </div>
      {motivo && !rodando && <p className="text-caption text-fg-body">{motivo}</p>}

      {!rodando && prontos.length > 0 && (
        <p className="text-label text-fg-strong tabular" aria-live="polite">
          {eventosAceitos} evento(s) aceito(s) pela Meta
          {jogador && <span className="font-mono text-caption text-fg-muted"> · jogador {jogador.email}</span>}
        </p>
      )}
      {pixelForaDaRegra && (
        <Callout tone="warning" icon={AlertTriangle}>
          Este Pixel não está na regra destes eventos: no recebimento real eles iriam para outro Pixel.
        </Callout>
      )}
    </Section>
  );
}

function ResultadoDoCenario({ resposta }: { resposta: RespostaDoWebhook }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 pl-6.5 text-caption">
      {resposta.aviso && <p className="text-fg-body">{resposta.aviso}</p>}
      {resposta.eventos.map((e) => (
        <div key={`${e.papel}-${e.evento}`} className="flex min-w-0 flex-wrap items-center gap-x-2">
          <span className="font-mono font-medium text-fg-strong">{e.evento}</span>
          {e.papel === 'extra' && <span className="text-fg-muted">(primeira compra)</span>}
          {e.eventId && <span className="wrap-token font-mono text-fg-muted">event_id {e.eventId}</span>}
          <span className={e.ok ? 'text-fg-body' : 'text-fg-strong'}>
            {e.ok ? '— aceito' : e.erro ? `— ${e.erro}` : e.enviado ? '— não aceito' : '— não enviado'}
          </span>
          {!e.ok && e.fbtraceId && <span className="wrap-token font-mono text-fg-muted">fbtrace_id {e.fbtraceId}</span>}
        </div>
      ))}
      <Recolhido titulo="Payload enviado (formato da plataforma)">
        <pre className="max-h-72 overflow-auto rounded-control border border-line bg-surface-2 p-3 font-mono text-caption text-fg-body">
          {JSON.stringify(resposta.payload, null, 2)}
        </pre>
      </Recolhido>
    </div>
  );
}

function EstadoDoCenario({ linha }: { linha: Linha | undefined }) {
  if (!linha) return null;
  switch (linha.estado) {
    case 'aguardando':
      return (
        <StatusDot tone="neutral" icon={Clock} className="shrink-0">
          Aguardando
        </StatusDot>
      );
    case 'enviando':
      return (
        <span className="inline-flex shrink-0 items-center gap-1.5 text-tinta-texto">
          <Spinner className="size-3.5" />
          <span className="text-caption font-medium">Enviando…</span>
        </span>
      );
    case 'pronto': {
      const r = linha.resposta;
      if (r.eventos.length === 0)
        return (
          <StatusDot tone="neutral" className="shrink-0">
            Nada a enviar
          </StatusDot>
        );
      return r.ok ? (
        <StatusDot tone="success" icon={CheckCircle2} className="shrink-0">
          Aceito pela Meta
        </StatusDot>
      ) : (
        <StatusDot tone="danger" icon={XCircle} className="shrink-0">
          Erro
        </StatusDot>
      );
    }
    case 'erro':
      return (
        <StatusDot tone="danger" icon={XCircle} className="shrink-0">
          Erro
        </StatusDot>
      );
    case 'parado':
      return (
        <StatusDot tone="warning" className="shrink-0">
          Não enviado
        </StatusDot>
      );
  }
}

export default WebhooksDeTeste;
