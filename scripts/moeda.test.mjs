// Moeda e dado sensível: os dois pontos que derrubaram ou sujaram a caixa de
// entrada em 06/10/2026 (UX-01 e UX-14). Roda sem servidor.
import { normalizarMoeda, formatarDinheiro, ehCodigoDeMoeda, moedaDoCifraoValida, moedaPadraoValida, opcoesDeMoedaDaEmpresa } from '../src/lib/moeda.ts';
import { parseWebhook } from '../src/lib/parser.ts';
import { limparPayload, MARCA_REMOVIDO } from '../src/lib/payload-sensivel.ts';
import { readFileSync } from 'node:fs';

let falhas = 0;
const ok = (cond, nome, detalhe = '') => {
  if (!cond) falhas++;
  console.log(`  ${cond ? 'ok   ' : 'FALHA'} ${nome}${cond || !detalhe ? '' : ' -> ' + detalhe}`);
};

// 1. Normalização
const casos = [
  ['R$', 'BRL'],
  ['BRL', 'BRL'],
  ['brl', 'BRL'],
  [' brl ', 'BRL'],
  ['', 'BRL'],
  [null, 'BRL'],
  [undefined, 'BRL'],
  ['US$', 'USD'],
  ['reais', 'BRL'],
  ['€', 'EUR'],
  ['UYU', 'UYU'],
  ['XYZ', null],
  ['$', null],
  ['pesos', null],
  [10, null],
  [{}, null],
];
for (const [entrada, esperado] of casos) {
  const r = normalizarMoeda(entrada);
  ok(r.codigo === esperado, `normalizarMoeda(${JSON.stringify(entrada)}) -> ${esperado}`, String(r.codigo));
}
ok(normalizarMoeda('R$').convertida === true, '"R$" fica marcado como convertido');
ok(normalizarMoeda(undefined).ausente === true, 'moeda ausente fica marcada como ausente');
ok(normalizarMoeda('XYZ').reconhecida === false && normalizarMoeda('XYZ').original === 'XYZ', 'moeda desconhecida guarda o texto original');
ok(ehCodigoDeMoeda('BRL') && !ehCodigoDeMoeda('XYZ') && !ehCodigoDeMoeda('R$'), 'ehCodigoDeMoeda separa BRL de XYZ e de R$');

// 1b. Moeda do `$` por empresa (Duelo, 19/11/2026: Globaltech manda "$" e o
// depósito é em dólar americano). Sem a opção, o `$` segue NÃO reconhecido.
ok(normalizarMoeda('$', { moedaDoCifrao: 'USD' }).codigo === 'USD', '"$" com a empresa dizendo USD vira USD');
ok(normalizarMoeda(' $ ', { moedaDoCifrao: 'usd' }).convertida === true, '"$" convertido fica marcado como convertido');
ok(normalizarMoeda('$', { moedaDoCifrao: 'ARS' }).codigo === 'ARS', '"$" com a empresa dizendo ARS vira ARS');
ok(normalizarMoeda('$', {}).codigo === null, '"$" sem escolha da empresa continua não reconhecido');
ok(normalizarMoeda('$', { moedaDoCifrao: 'BRL' }).codigo === null, '"$" não vira BRL nem por configuração (fora da lista)');
ok(normalizarMoeda('$', { moedaDoCifrao: 'XYZ' }).codigo === null, 'código inventado na configuração não vale');
ok(normalizarMoeda('R$', { moedaDoCifrao: 'USD' }).codigo === 'BRL', 'a escolha do "$" não mexe no "R$"');
ok(normalizarMoeda('EUR', { moedaDoCifrao: 'USD' }).codigo === 'EUR', 'a escolha do "$" não mexe em código pronto');
ok(normalizarMoeda(undefined, { moedaDoCifrao: 'USD' }).codigo === 'BRL', 'moeda ausente continua BRL');
// 1c. Moeda padrão por empresa (19/11/2026: projetos em outras moedas). Só
// vale quando a plataforma NÃO manda moeda; nunca mexe no que veio.
ok(normalizarMoeda(undefined, { moedaPadrao: 'ARS' }).codigo === 'ARS', 'moeda ausente com a empresa em ARS vira ARS');
ok(normalizarMoeda('', { moedaPadrao: 'eur' }).codigo === 'EUR', 'moeda vazia com a empresa em eur vira EUR');
ok(normalizarMoeda(null, { moedaPadrao: 'ARS' }).ausente === true, 'moeda padrão continua marcada como ausente');
ok(normalizarMoeda('BRL', { moedaPadrao: 'ARS' }).codigo === 'BRL', 'moeda que veio pronta ignora a padrão');
ok(normalizarMoeda('$', { moedaPadrao: 'ARS' }).codigo === null, 'moeda padrão não decide o "$"');
ok(normalizarMoeda(undefined, { moedaPadrao: 'XYZ' }).codigo === 'BRL', 'moeda padrão inventada é ignorada (fica BRL)');
ok(moedaPadraoValida(' pen ') === 'PEN' && moedaPadraoValida('XYZ') === undefined && moedaPadraoValida('R$') === undefined && moedaPadraoValida(3) === undefined, 'moedaPadraoValida aceita só ISO 4217 que existe');
{
  const o = opcoesDeMoedaDaEmpresa({ moedaDoCifrao: 'USD', moedaPadrao: 'ARS', outra: 1 });
  ok(o.moedaDoCifrao === 'USD' && o.moedaPadrao === 'ARS', 'opcoesDeMoedaDaEmpresa leva as duas escolhas');
  ok(opcoesDeMoedaDaEmpresa(undefined).moedaPadrao === undefined, 'opcoesDeMoedaDaEmpresa sem empresa não inventa moeda');
  const dep = JSON.parse(readFileSync(new URL('./exemplos/G-DEPOSIT_PAYMENT.json', import.meta.url), 'utf8'));
  const semMoeda = { ...dep };
  delete semMoeda.currency;
  delete semMoeda.moeda;
  const r = parseWebhook(JSON.stringify(semMoeda), { moedaPadrao: 'ARS' });
  ok(r.fields.currency === 'ARS' && r.moedaNaoReconhecida === false, 'webhook sem moeda e empresa em ARS: sai como ARS', String(r.fields.currency));
  ok(parseWebhook(JSON.stringify(semMoeda)).fields.currency === 'BRL', 'webhook sem moeda e sem escolha: BRL como sempre');
}
ok(moedaDoCifraoValida(' usd ') === 'USD' && moedaDoCifraoValida('BRL') === undefined && moedaDoCifraoValida(5) === undefined, 'moedaDoCifraoValida aceita só a lista');
{
  const dep = JSON.parse(readFileSync(new URL('./exemplos/G-DEPOSIT_PAYMENT.json', import.meta.url), 'utf8'));
  const comCifrao = JSON.stringify({ ...dep, currency: '$' });
  const semEscolha = parseWebhook(comCifrao);
  ok(semEscolha.moedaNaoReconhecida === true && semEscolha.fields.currency === '$', 'webhook com "$" e sem escolha: fica marcado e vai para a fila');
  const comEscolha = parseWebhook(comCifrao, { moedaDoCifrao: 'USD' });
  ok(comEscolha.moedaNaoReconhecida === false && comEscolha.fields.currency === 'USD', 'webhook com "$" e empresa em USD: sai como USD', String(comEscolha.fields.currency));
}

// 2. Formatação: nunca lança, com nada
const espaco = (s) => s.replace(/ /g, ' ');
for (const moeda of ['R$', 'BRL', 'brl', '', null, undefined, 'US$', 'XYZ', '$', 'qualquer coisa', 42, {}]) {
  let saida = null;
  try {
    saida = formatarDinheiro(10, moeda);
  } catch {
    saida = null;
  }
  ok(typeof saida === 'string' && saida.length > 0, `formatarDinheiro(10, ${JSON.stringify(moeda)}) não lança`, String(saida));
}
ok(espaco(formatarDinheiro(10, 'R$')) === 'R$ 10,00', '10 em "R$" aparece como R$ 10,00', formatarDinheiro(10, 'R$'));
ok(espaco(formatarDinheiro(10, undefined)) === 'R$ 10,00', '10 sem moeda aparece como R$ 10,00');
ok(espaco(formatarDinheiro(10, 'XYZ')) === '10,00 XYZ', 'moeda desconhecida mostra o texto original', formatarDinheiro(10, 'XYZ'));
ok(formatarDinheiro(undefined, 'BRL') === '—' && formatarDinheiro(NaN, 'BRL') === '—', 'valor ausente vira travessão');
ok(espaco(formatarDinheiro(1234.5, 'USD')).includes('1.234,50'), 'número em pt-BR também em outra moeda', formatarDinheiro(1234.5, 'USD'));

// 3. Nenhuma tela chama o Intl de moeda por conta própria
const TELAS = [
  'src/components/integrations/InboxList.tsx',
  'src/components/painel/ListaDePessoas.tsx',
  'src/components/painel/PainelDeEventos.tsx',
  'src/components/dispatch/ConfirmDialog.tsx',
  'src/lib/attribution-log.ts',
];
for (const f of TELAS) {
  const t = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  ok(!/style:\s*'currency'/.test(t), `${f} formata dinheiro só pelo formatarDinheiro`);
}

// 4. Dado sensível não é gravado (fixtures fictícios)
const criado = JSON.parse(readFileSync(new URL('./exemplos/G-DEPOSIT_CREATED.json', import.meta.url), 'utf8'));
const limpo = limparPayload(criado);
const textoLimpo = JSON.stringify(limpo);
ok(!textoLimpo.includes('TOKEN-FICTICIO-NAO-GRAVAR'), 'user_token não é gravado');
ok(!textoLimpo.includes('QRCODE-FICTICIO-NAO-GRAVAR'), 'qrcode não é gravado');
ok(limpo.user_token === MARCA_REMOVIDO && limpo.qrcode === MARCA_REMOVIDO, 'a chave fica, com o aviso de removido');
ok(limpo.user_document === '*********00', 'documento fica só com o final', String(limpo.user_document));
ok(limpo.user_email === criado.user_email && limpo.user_phone === criado.user_phone, 'e-mail e telefone continuam (o disparo relê o payload)');
ok(limpo.tracker.fbp === criado.tracker.fbp && limpo.deposit_id === 900001 && limpo.amount === 10, 'fbp, pedido e valor continuam');
ok(criado.user_token === 'TOKEN-FICTICIO-NAO-GRAVAR', 'o original não é alterado');
const xw = limparPayload({ data: { lead: { taxId: '00000000000', email: 'a@exemplo.test' }, card: { token: 'tok_x' }, senha: '123' } });
ok(xw.data.lead.taxId === '00000000000', 'taxId do xWinner fica (vira external_id no disparo manual)');
ok(xw.data.card.token === MARCA_REMOVIDO && xw.data.senha === MARCA_REMOVIDO, 'token e senha aninhados saem');
ok(limparPayload(null) === null && limparPayload('texto') === 'texto' && Array.isArray(limparPayload([{ api_key: 'k' }])), 'null, texto e lista não quebram');

console.log(falhas === 0 ? '\n  Moeda e dado sensível certos.' : `\n  ${falhas} falha(s).`);
process.exit(falhas === 0 ? 0 : 1);
