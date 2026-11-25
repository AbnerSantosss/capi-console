/**
 * Webhooks de TESTE no formato da Globaltech (backoffice do Duelo), 25/11/2026.
 *
 * A aba "Teste" ganhou uma seção que simula os webhooks que a plataforma manda
 * (`USER_CREATED`, `DEPOSIT_CREATED`, `DEPOSIT_PAYMENT`, `DEPOSIT_FTD`,
 * `DEPOSIT_STD`). O payload daqui tem EXATAMENTE as mesmas chaves e os mesmos
 * tipos dos webhooks reais (conferido em 25/11 só pela forma dos recebidos,
 * sem copiar valor nenhum). Ele passa pelo mesmo `parseWebhook`, pela mesma
 * regra e pela mesma montagem do evento do caminho real; a única diferença é
 * que sai com `test_event_code` (ver `/api/testar-webhook`).
 *
 * `DEPOSIT_FTD` e `DEPOSIT_STD` ainda não tinham chegado de verdade quando isto
 * foi escrito: seguem a forma do `DEPOSIT_PAYMENT`, que é o mesmo depósito.
 *
 * TUDO AQUI TEM CARA DE TESTE: e-mail `@example.com`, nome "Teste", token,
 * documento e QR code falsos, fbc `teste_capi_…`. Nada vem de cliente real.
 *
 * Módulo puro: sem Next, sem disco, sem rede. O instante e a aleatoriedade
 * vêm de fora, para o teste ser reproduzível.
 */

export const CENARIOS_DE_WEBHOOK = [
  'USER_CREATED',
  'DEPOSIT_CREATED',
  'DEPOSIT_PAYMENT_1',
  'DEPOSIT_PAYMENT_2',
  'DEPOSIT_FTD',
  'DEPOSIT_STD',
] as const;

export type CenarioDeWebhook = (typeof CENARIOS_DE_WEBHOOK)[number];

export function ehCenarioDeWebhook(v: unknown): v is CenarioDeWebhook {
  return typeof v === 'string' && (CENARIOS_DE_WEBHOOK as readonly string[]).includes(v);
}

/** Como a tela mostra cada cenário. `evento` é o `event` do payload. */
export const DESCRICAO_DO_CENARIO: Record<CenarioDeWebhook, { evento: string; titulo: string; detalhe: string }> = {
  USER_CREATED: { evento: 'USER_CREATED', titulo: 'Criação de usuário', detalhe: 'Cadastro concluído' },
  DEPOSIT_CREATED: {
    evento: 'DEPOSIT_CREATED',
    titulo: 'Criação de depósito',
    detalhe: 'PIX gerado, ainda não pago (status PENDENT)',
  },
  DEPOSIT_PAYMENT_1: {
    evento: 'DEPOSIT_PAYMENT',
    titulo: 'Pagamento de depósito (1º)',
    detalhe: 'Primeiro depósito pago (approved_deposits = 1)',
  },
  DEPOSIT_PAYMENT_2: {
    evento: 'DEPOSIT_PAYMENT',
    titulo: 'Pagamento de depósito (2º)',
    detalhe: 'Redepósito pago (approved_deposits = 2)',
  },
  DEPOSIT_FTD: {
    evento: 'DEPOSIT_FTD',
    titulo: 'Primeiro depósito (FTD)',
    detalhe: 'Webhook dedicado do primeiro depósito, mesmo depósito do 1º pagamento',
  },
  DEPOSIT_STD: {
    evento: 'DEPOSIT_STD',
    titulo: 'Segundo depósito (STD)',
    detalhe: 'Webhook dedicado do segundo depósito, mesmo depósito do 2º pagamento',
  },
};

/**
 * Um "jogador de teste" e os dois depósitos dele. Todos os cenários de uma
 * rodada usam o MESMO jogador: assim o FTD cai no mesmo depósito do 1º
 * pagamento (e a Meta deduplica pelo `event_id`, como no real), e o STD no
 * mesmo do 2º.
 */
export interface JogadorDeTeste {
  userId: number;
  depositoUm: number;
  depositoDois: number;
  email: string;
  nome: string;
  username: string;
  telefone: string;
  fbp: string;
  fbc: string;
  /** Milissegundos de quando a rodada começou. */
  inicio: number;
}

const ALFANUMERICO = 'abcdefghijklmnopqrstuvwxyz0123456789';
const NOMES = ['Ana', 'Bruno', 'Carla', 'Diego', 'Elisa', 'Felipe'];

function inteiro(aleatorio: () => number, min: number, max: number): number {
  return min + Math.floor(aleatorio() * (max - min + 1));
}

function letras(aleatorio: () => number, n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += ALFANUMERICO[inteiro(aleatorio, 0, ALFANUMERICO.length - 1)];
  return s;
}

function digitos(aleatorio: () => number, n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += String(inteiro(aleatorio, 0, 9));
  return s;
}

/** Um jogador novo. Cada rodada sai diferente, para a Meta não juntar dois testes. */
export function gerarJogadorDeTeste(agora: number, aleatorio: () => number = Math.random): JogadorDeTeste {
  const n = inteiro(aleatorio, 10000, 99999);
  // Ids numéricos, como os reais, numa faixa alta que não colide com os da plataforma.
  const base = 970_000_000 + inteiro(aleatorio, 0, 9_999_999);
  const clique = agora - inteiro(aleatorio, 2, 10) * 60_000;
  return {
    userId: base,
    depositoUm: base,
    depositoDois: base + 1,
    email: `teste.webhook+${n}@example.com`,
    nome: `${NOMES[inteiro(aleatorio, 0, NOMES.length - 1)]} Teste Webhook`,
    username: `teste_webhook_${n}`,
    telefone: `11 9${digitos(aleatorio, 4)}-${digitos(aleatorio, 4)}`,
    fbp: `fb.1.${clique}.${inteiro(aleatorio, 1, 9)}${digitos(aleatorio, 9)}`,
    fbc: `fb.1.${clique}.teste_capi_${letras(aleatorio, 16)}`,
    inicio: agora,
  };
}

/** `2026-11-25T14:03:00.000-03:00`: o horário de Brasília, no formato da plataforma. */
export function isoDeBrasilia(ms: number): string {
  const d = new Date(ms - 3 * 3600_000);
  return d.toISOString().replace('Z', '-03:00');
}

export interface OpcoesDoWebhook {
  /** Domínio do site, sem protocolo (vai no campo `domain`). */
  dominio?: string;
  /** Como a plataforma escreve a moeda: `R$` ou `$` (o `$` só vale com a moeda do cifrão da empresa). */
  moeda?: string;
  userAgent?: string;
  /** Instante do envio, em milissegundos. */
  agora: number;
}

function dominioLimpo(dominio?: string): string {
  const d = String(dominio ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[/?#].*$/, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? d : 'teste.example.com';
}

/** O `tracker` da Globaltech, com as mesmas 23 chaves do real. */
function tracker(j: JogadorDeTeste, userAgent: string) {
  return {
    utm_source: 'teste-capi',
    utm_campaign: null,
    utm_term: null,
    utm_content: null,
    placement: null,
    utm_medium: null,
    fbp: j.fbp,
    fbc: j.fbc,
    user_agent: userAgent,
    afp: null,
    afp1: null,
    afp2: null,
    afp3: null,
    afp4: null,
    afp5: null,
    afp6: null,
    afp7: null,
    afp8: null,
    afp9: null,
    shareCode: null,
    source_id: null,
    event_id: null,
    campaign_id: null,
  };
}

const UA_PADRAO =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 TesteCapi';

/** Valores dos depósitos de teste, em unidade de moeda (10 = 10,00), como a Globaltech manda. */
export const VALOR_DO_DEPOSITO = { um: 20, dois: 50 } as const;

/**
 * O payload do cenário, com as mesmas chaves e tipos do webhook real.
 *
 * Os horários andam junto com a história: cadastro, depósito criado, pago.
 */
export function payloadDoCenario(
  cenario: CenarioDeWebhook,
  j: JogadorDeTeste,
  op: OpcoesDoWebhook
): Record<string, unknown> {
  const domain = dominioLimpo(op.dominio);
  const currency = op.moeda === '$' ? '$' : 'R$';
  const ua = String(op.userAgent ?? '').trim() || UA_PADRAO;
  const agoraIso = isoDeBrasilia(op.agora);

  if (cenario === 'USER_CREATED') {
    return {
      event: 'USER_CREATED',
      user_id: j.userId,
      user_token: 'TESTE-TOKEN-NAO-E-REAL',
      name: j.nome,
      email: j.email,
      user_birth_date: '1990-01-01',
      referral_code: 'TESTE',
      username: j.username,
      phone: j.telefone,
      document: null,
      active: true,
      is_demo: false,
      is_imported: false,
      created_at: agoraIso,
      domain,
      tracker: tracker(j, ua),
    };
  }

  const segundo = cenario === 'DEPOSIT_PAYMENT_2' || cenario === 'DEPOSIT_STD';
  const deposit_id = segundo ? j.depositoDois : j.depositoUm;
  const amount = segundo ? VALOR_DO_DEPOSITO.dois : VALOR_DO_DEPOSITO.um;
  const evento = DESCRICAO_DO_CENARIO[cenario].evento;
  const criadoEm = isoDeBrasilia(op.agora - 60_000);

  const comum = {
    event: evento,
    deposit_id,
    gateway_name: 'TESTE',
    gateway_transaction_id: `TESTE-${deposit_id}`,
  };
  const usuario = {
    user_id: j.userId,
    user_token: 'TESTE-TOKEN-NAO-E-REAL',
    user_email: j.email,
    user_birth_date: '1990-01-01',
    user_name: j.nome,
    user_username: j.username,
    user_document: '00000000000',
    user_phone: j.telefone,
    user_is_affiliate: false,
    user_is_sub_affiliate: false,
  };

  if (cenario === 'DEPOSIT_CREATED') {
    return {
      ...comum,
      ...usuario,
      currency,
      amount,
      qrcode: 'TESTE-QRCODE-NAO-PAGAR',
      status: 'PENDENT',
      created_at: agoraIso,
      domain,
      approved_deposits: 0,
      tracker: tracker(j, ua),
    };
  }

  return {
    ...comum,
    customer_id: `TESTE-${j.userId}`,
    ...usuario,
    currency,
    amount,
    status: 'PAID',
    created_at: criadoEm,
    paid_at: agoraIso,
    domain,
    approved_deposits: segundo ? 2 : 1,
    tracker: tracker(j, ua),
  };
}

/**
 * O jogador que a tela mandou é mesmo de teste? A rota só aceita o que este
 * módulo geraria: e-mail `teste.webhook+N@example.com`, fbc `teste_capi_`,
 * ids na faixa de teste. Qualquer outra coisa é recusada antes de montar nada:
 * a rota não vira um jeito de mandar dado de gente real para a Meta.
 */
export function jogadorDeTesteValido(v: unknown): v is JogadorDeTeste {
  if (!v || typeof v !== 'object') return false;
  const j = v as Record<string, unknown>;
  const inteiroNaFaixa = (x: unknown) =>
    typeof x === 'number' && Number.isInteger(x) && x >= 970_000_000 && x <= 980_000_001;
  return (
    inteiroNaFaixa(j.userId) &&
    inteiroNaFaixa(j.depositoUm) &&
    j.depositoDois === (j.depositoUm as number) + 1 &&
    typeof j.email === 'string' &&
    /^teste\.webhook\+\d{5}@example\.com$/.test(j.email) &&
    typeof j.nome === 'string' &&
    /^[A-Za-z]+ Teste Webhook$/.test(j.nome) &&
    typeof j.username === 'string' &&
    /^teste_webhook_\d{5}$/.test(j.username) &&
    typeof j.telefone === 'string' &&
    /^11 9\d{4}-\d{4}$/.test(j.telefone) &&
    typeof j.fbp === 'string' &&
    /^fb\.1\.\d{13}\.\d{10}$/.test(j.fbp) &&
    typeof j.fbc === 'string' &&
    /^fb\.1\.\d{13}\.teste_capi_[a-z0-9]{16}$/.test(j.fbc) &&
    typeof j.inicio === 'number' &&
    Number.isFinite(j.inicio)
  );
}
