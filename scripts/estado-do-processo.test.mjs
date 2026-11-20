// Duas cópias do mesmo módulo têm de ver o MESMO estado (Duelo, 19/11/2026):
// no build do Next, a página `/e/[slug]` e as rotas de API recebem cópias
// separadas de `lib/`, e o checklist lia uma caixa de entrada parada.
// Aqui as "cópias" são o mesmo arquivo importado com URLs diferentes, que o
// Node trata como módulos distintos, como o bundler faz.
let falhas = 0;
const ok = (cond, nome, detalhe = '') => {
  if (!cond) falhas++;
  console.log(`  ${cond ? 'ok   ' : 'FALHA'} ${nome}${cond || !detalhe ? '' : ' -> ' + detalhe}`);
};

const base = new URL('../src/lib/estado-do-processo.ts', import.meta.url).href;
const copiaA = await import(base + '?copia=a');
const copiaB = await import(base + '?copia=b');
ok(copiaA !== copiaB, 'as duas cópias são módulos diferentes (o cenário do bug)');

const a = copiaA.estadoDoProcesso('teste', () => ({ itens: [] }));
const b = copiaB.estadoDoProcesso('teste', () => ({ itens: [] }));
a.itens.push('compra do webhook');
ok(a === b, 'as duas cópias recebem o mesmo objeto');
ok(b.itens.length === 1, 'o que uma cópia grava, a outra lê');
ok(copiaA.estadoDoProcesso('outra', () => ({ x: 1 })) !== a, 'chaves diferentes não se misturam');

// A caixa de entrada inteira: duas cópias de inbox.ts, um item gravado numa,
// lido na outra. Roda numa pasta de logs temporária para não tocar nos reais.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const pasta = mkdtempSync(path.join(tmpdir(), 'polen-estado-'));
const cwdAntes = process.cwd();
process.chdir(pasta);
try {
  const inboxUrl = new URL('../src/lib/inbox.ts', import.meta.url).href;
  const inboxA = await import(inboxUrl + '?copia=a');
  const inboxB = await import(inboxUrl + '?copia=b');
  await inboxB.listarEntradas(10, 'emp_teste'); // a "página" carrega antes de a compra chegar
  await inboxA.registrarEntrada({ origem: 'desconhecida', empresaId: 'emp_teste', evento: 'Purchase', payload: {} });
  const vistos = await inboxB.listarEntradas(10, 'emp_teste');
  ok(vistos.length === 1 && vistos[0].origem === 'desconhecida', 'a compra gravada pela rota aparece para a página', String(vistos.length));
} finally {
  process.chdir(cwdAntes);
  rmSync(pasta, { recursive: true, force: true });
}

console.log(falhas ? `\n  ${falhas} falha(s).` : '\n  Estado do processo compartilhado.');
process.exit(falhas ? 1 : 0);
