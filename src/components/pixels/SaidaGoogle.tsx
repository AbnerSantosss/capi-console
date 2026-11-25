'use client';

/**
 * Saida para o Google — GA4 (Measurement Protocol) e Google Ads (upload de
 * conversoes) — da empresa ativa (19/11/2026).
 *
 * Os segredos nunca voltam do servidor: a tela recebe so `tem...` e mostra
 * "já salvo". Campo de segredo vazio no Salvar mantem o que esta gravado.
 *
 * O mapeamento e por evento da Meta: o mesmo evento que a regra manda para o
 * Pixel sai tambem para o GA4 (com o nome daqui) e para o Ads (para a acao de
 * conversao daqui). Evento sem nome/id nao sai para o Google.
 */

import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Callout, Field, Panel } from '@/components/common/primitives';
import { Recolhido } from '@/components/common/Recolhido';
import { ErroApi, pedir, SessaoExpirada } from '@/lib/cliente-api';
import type { ConfigGoogleMascarada } from '@/lib/google-config';

/** Eventos que costumam ir ao Google; os que ja estao no mapa entram tambem. */
const EVENTOS_BASE = ['CompleteRegistration', 'Lead', 'InitiateCheckout', 'Purchase', 'FirstPurchase', 'SecondPurchase'];

function eventosDaTela(...mapas: Array<Record<string, string>>): string[] {
  const todos = new Set(EVENTOS_BASE);
  for (const m of mapas) for (const k of Object.keys(m)) todos.add(k);
  return [...todos];
}

function mensagemDeErro(e: unknown): { titulo: string; detalhe?: string } {
  if (e instanceof ErroApi) return { titulo: e.message, detalhe: e.erros.join(' ') || undefined };
  return { titulo: e instanceof Error ? e.message : 'Erro desconhecido.' };
}

function Marcador({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-label text-fg-body">
      <Checkbox checked={checked} onCheckedChange={(v) => onChange(Boolean(v))} />
      {children}
    </label>
  );
}

export function SaidaGoogle({ empresaId }: { empresaId: string }) {
  const [cfg, setCfg] = useState<ConfigGoogleMascarada | null>(null);
  const [erroCarga, setErroCarga] = useState<string | null>(null);

  // Rascunho do formulario. Segredos comecam vazios: vazio = manter.
  const [ga4, setGa4] = useState({ ativo: false, modoTeste: true, measurementId: '', apiSecret: '', eventos: {} as Record<string, string> });
  const [ads, setAds] = useState({
    ativo: false,
    modoTeste: true,
    customerId: '',
    loginCustomerId: '',
    clientId: '',
    developerToken: '',
    clientSecret: '',
    refreshToken: '',
    versaoApi: 'v26',
    conversoes: {} as Record<string, string>,
  });
  const [salvando, setSalvando] = useState<'ga4' | 'ads' | null>(null);
  const [testando, setTestando] = useState<'ga4' | 'ads' | null>(null);
  const [resultadoTeste, setResultadoTeste] = useState<{ destino: 'ga4' | 'ads'; ok: boolean; mensagem: string } | null>(null);

  const aplicar = (g: ConfigGoogleMascarada) => {
    setCfg(g);
    setGa4({ ativo: g.ga4.ativo, modoTeste: g.ga4.modoTeste, measurementId: g.ga4.measurementId, apiSecret: '', eventos: { ...g.ga4.eventos } });
    setAds({
      ativo: g.ads.ativo,
      modoTeste: g.ads.modoTeste,
      customerId: g.ads.customerId,
      loginCustomerId: g.ads.loginCustomerId,
      clientId: g.ads.clientId,
      developerToken: '',
      clientSecret: '',
      refreshToken: '',
      versaoApi: g.ads.versaoApi,
      conversoes: { ...g.ads.conversoes },
    });
  };

  useEffect(() => {
    let vivo = true;
    pedir<{ google: ConfigGoogleMascarada }>('/api/integracoes/google', { headers: { 'X-Empresa-Id': empresaId } })
      .then((d) => vivo && aplicar(d.google))
      .catch((e) => {
        if (!vivo || e instanceof SessaoExpirada) return;
        setErroCarga(mensagemDeErro(e).titulo);
      });
    return () => {
      vivo = false;
    };
  }, [empresaId]);

  const salvar = async (destino: 'ga4' | 'ads') => {
    setSalvando(destino);
    try {
      const corpo = destino === 'ga4' ? { ga4, empresaId } : { ads, empresaId };
      const d = await pedir<{ google: ConfigGoogleMascarada }>('/api/integracoes/google', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Empresa-Id': empresaId },
        body: JSON.stringify(corpo),
      });
      aplicar(d.google);
      setResultadoTeste(null);
      toast.success(destino === 'ga4' ? 'GA4 salvo.' : 'Google Ads salvo.');
    } catch (e) {
      if (e instanceof SessaoExpirada) return;
      const m = mensagemDeErro(e);
      toast.error(m.titulo, { description: m.detalhe });
    } finally {
      setSalvando(null);
    }
  };

  const testar = async (destino: 'ga4' | 'ads') => {
    setTestando(destino);
    setResultadoTeste(null);
    try {
      const d = await pedir<{ ok: boolean; mensagem: string }>('/api/integracoes/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Empresa-Id': empresaId },
        body: JSON.stringify({ destino }),
      });
      setResultadoTeste({ destino, ok: d.ok, mensagem: d.mensagem });
    } catch (e) {
      if (e instanceof SessaoExpirada) return;
      setResultadoTeste({ destino, ok: false, mensagem: mensagemDeErro(e).titulo });
    } finally {
      setTestando(null);
    }
  };

  if (erroCarga) {
    return (
      <Callout tone="danger" title="Não foi possível ler a configuração do Google.">
        {erroCarga}
      </Callout>
    );
  }
  if (!cfg) return <p className="text-caption text-fg-muted">Carregando a configuração do Google…</p>;

  const eventos = eventosDaTela(ga4.eventos, ads.conversoes);
  const salvo = 'Já salvo — deixe vazio para manter';
  const avisoTeste = (destino: 'ga4' | 'ads') =>
    resultadoTeste?.destino === destino ? (
      <Callout tone={resultadoTeste.ok ? 'success' : 'warning'}>{resultadoTeste.mensagem}</Callout>
    ) : null;

  return (
    <section className="flex flex-col gap-4" aria-labelledby="google-titulo">
      <div className="flex flex-col gap-0.5">
        <h2 id="google-titulo" className="text-label text-fg-strong">
          Google (GA4 e Google Ads)
        </h2>
        <p className="text-caption text-fg-muted">
          O mesmo evento que vai para o Pixel sai também para o Google, pelo servidor. Evento sem nome
          ou sem ação de conversão aqui não sai para o Google. Teste e suspeita de teste nunca saem.
        </p>
      </div>

      {/* ------------------------------ GA4 ------------------------------ */}
      <Panel title="GA4 — Measurement Protocol">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void salvar('ga4');
          }}
        >
          <div className="flex flex-wrap gap-x-6">
            <Marcador checked={ga4.ativo} onChange={(v) => setGa4({ ...ga4, ativo: v })}>
              Enviar ao GA4
            </Marcador>
            <Marcador checked={ga4.modoTeste} onChange={(v) => setGa4({ ...ga4, modoTeste: v })}>
              Modo teste (só valida, não grava)
            </Marcador>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="ga4-id" label="ID de métrica" helper="Admin → Fluxos de dados → o fluxo da web.">
              <Input
                id="ga4-id"
                value={ga4.measurementId}
                placeholder="G-XXXXXXXXXX"
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
                onChange={(e) => setGa4({ ...ga4, measurementId: e.target.value })}
              />
            </Field>
            <Field
              id="ga4-segredo"
              label="Chave secreta"
              helper="No mesmo fluxo: Chaves secretas do Measurement Protocol."
            >
              <Input
                id="ga4-segredo"
                type="password"
                value={ga4.apiSecret}
                placeholder={cfg.ga4.temApiSecret ? salvo : 'Cole a chave'}
                autoComplete="new-password"
                spellCheck={false}
                className="font-mono"
                onChange={(e) => setGa4({ ...ga4, apiSecret: e.target.value })}
              />
            </Field>
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-label font-medium text-fg-body">Nome do evento no GA4</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {eventos.map((ev) => (
                <Field key={ev} id={`ga4-ev-${ev}`} label={ev}>
                  <Input
                    id={`ga4-ev-${ev}`}
                    value={ga4.eventos[ev] ?? ''}
                    placeholder="não envia"
                    autoComplete="off"
                    spellCheck={false}
                    className="font-mono"
                    onChange={(e) => setGa4({ ...ga4, eventos: { ...ga4.eventos, [ev]: e.target.value } })}
                  />
                </Field>
              ))}
            </div>
          </fieldset>

          {avisoTeste('ga4')}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" ocupado={salvando === 'ga4'} disabled={salvando !== null}>
              Salvar GA4
            </Button>
            <Button
              type="button"
              variant="outline"
              ocupado={testando === 'ga4'}
              disabled={testando !== null || !cfg.ga4.temApiSecret}
              onClick={() => void testar('ga4')}
            >
              Testar
            </Button>
          </div>
          <Recolhido titulo="O que o GA4 recebe">
            <p className="text-caption text-fg-muted">
              Com o cookie <code>_ga</code> que a tag lê na visita, o evento entra na mesma sessão e com a
              origem da visita. Sem ele, entra com um ID estável do cliente e a origem aparece como
              (direct). O Testar usa o endpoint de validação do Google: confere o formato e não grava
              nada. A confirmação final é o evento real aparecer em Tempo real.
            </p>
          </Recolhido>
        </form>
      </Panel>

      {/* --------------------------- Google Ads --------------------------- */}
      <Panel title="Google Ads — conversões pela API">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void salvar('ads');
          }}
        >
          <div className="flex flex-wrap gap-x-6">
            <Marcador checked={ads.ativo} onChange={(v) => setAds({ ...ads, ativo: v })}>
              Enviar ao Google Ads
            </Marcador>
            <Marcador checked={ads.modoTeste} onChange={(v) => setAds({ ...ads, modoTeste: v })}>
              Modo teste (o Google confere e não grava)
            </Marcador>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="ads-conta" label="ID da conta" helper="10 dígitos, como aparece no topo do Google Ads.">
              <Input
                id="ads-conta"
                value={ads.customerId}
                placeholder="123-456-7890"
                autoComplete="off"
                inputMode="numeric"
                className="font-mono"
                onChange={(e) => setAds({ ...ads, customerId: e.target.value })}
              />
            </Field>
            <Field id="ads-mcc" label="Conta administradora" helper="Só se o acesso vem por uma MCC.">
              <Input
                id="ads-mcc"
                value={ads.loginCustomerId}
                placeholder="opcional"
                autoComplete="off"
                inputMode="numeric"
                className="font-mono"
                onChange={(e) => setAds({ ...ads, loginCustomerId: e.target.value })}
              />
            </Field>
            <Field id="ads-dev" label="Developer token" helper="Na MCC: Ferramentas → Centro de API.">
              <Input
                id="ads-dev"
                type="password"
                value={ads.developerToken}
                placeholder={cfg.ads.temDeveloperToken ? salvo : 'Cole o token'}
                autoComplete="new-password"
                className="font-mono"
                onChange={(e) => setAds({ ...ads, developerToken: e.target.value })}
              />
            </Field>
            <Field id="ads-client" label="Client ID OAuth">
              <Input
                id="ads-client"
                value={ads.clientId}
                placeholder="...apps.googleusercontent.com"
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
                onChange={(e) => setAds({ ...ads, clientId: e.target.value })}
              />
            </Field>
            <Field id="ads-secret" label="Client secret">
              <Input
                id="ads-secret"
                type="password"
                value={ads.clientSecret}
                placeholder={cfg.ads.temClientSecret ? salvo : 'Cole o client secret'}
                autoComplete="new-password"
                className="font-mono"
                onChange={(e) => setAds({ ...ads, clientSecret: e.target.value })}
              />
            </Field>
            <Field id="ads-refresh" label="Refresh token">
              <Input
                id="ads-refresh"
                type="password"
                value={ads.refreshToken}
                placeholder={cfg.ads.temRefreshToken ? salvo : 'Cole o refresh token'}
                autoComplete="new-password"
                className="font-mono"
                onChange={(e) => setAds({ ...ads, refreshToken: e.target.value })}
              />
            </Field>
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-label font-medium text-fg-body">Ação de conversão (ID)</legend>
            <p className="text-caption text-fg-muted">
              O número <code>ctId</code> da URL da ação de conversão. A ação precisa ser do tipo
              importação de cliques.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {eventos.map((ev) => (
                <Field key={ev} id={`ads-ev-${ev}`} label={ev}>
                  <Input
                    id={`ads-ev-${ev}`}
                    value={ads.conversoes[ev] ?? ''}
                    placeholder="não envia"
                    autoComplete="off"
                    inputMode="numeric"
                    className="font-mono"
                    onChange={(e) => setAds({ ...ads, conversoes: { ...ads.conversoes, [ev]: e.target.value } })}
                  />
                </Field>
              ))}
            </div>
          </fieldset>

          <Field id="ads-versao" label="Versão da API" helper="Troque só quando o Google aposentar a atual.">
            <Input
              id="ads-versao"
              value={ads.versaoApi}
              autoComplete="off"
              className="max-w-32 font-mono"
              onChange={(e) => setAds({ ...ads, versaoApi: e.target.value })}
            />
          </Field>

          {avisoTeste('ads')}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" ocupado={salvando === 'ads'} disabled={salvando !== null}>
              Salvar Google Ads
            </Button>
            <Button
              type="button"
              variant="outline"
              ocupado={testando === 'ads'}
              disabled={testando !== null || !cfg.ads.temRefreshToken}
              onClick={() => void testar('ads')}
            >
              Testar acesso
            </Button>
          </div>
          <Recolhido titulo="O que liga a conversão ao anúncio">
            <p className="text-caption text-fg-muted">
              Em ordem: o <code>gclid</code> do clique, o <code>gbraid</code>/<code>wbraid</code> do iPhone
              ou, sem nenhum deles, o e-mail e o telefone em hash (precisa das conversões otimizadas para
              leads ligadas na conta). Sem nada disso a conversão não sai. O Testar só lê as ações de
              conversão: confirma o acesso e os IDs sem enviar conversão.
            </p>
          </Recolhido>
        </form>
      </Panel>
    </section>
  );
}

export default SaidaGoogle;
