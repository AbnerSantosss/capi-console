/**
 * Estado em memória que vale para o PROCESSO inteiro, e não para um pacote.
 *
 * 🔴 Por que existe (Duelo, 19/11/2026): no build de produção do Next, a página
 * de servidor (`/e/[slug]`) e as rotas de API (`/api/webhook`, `/api/tag`,
 * `/api/inbox`) recebem CÓPIAS diferentes dos módulos de `lib/`. Cada cópia
 * tinha a sua própria `memoria` da caixa de entrada, carregada do disco uma
 * vez só. A rota do webhook gravava a compra na cópia dela; a página lia a
 * cópia dela, de quando o container subiu, e o checklist dizia "Webhook de
 * vendas · Pendente" e "Nenhum evento real aceito" com a compra e os
 * PageView aceitos já na Fila.
 *
 * O `globalThis` é um só por processo Node, então todas as cópias do módulo
 * apontam para o mesmo objeto. Use para todo estado que uma rota escreve e
 * outra rota ou página lê.
 */
export function estadoDoProcesso<T extends object>(chave: string, criar: () => T): T {
  const g = globalThis as unknown as Record<symbol, T | undefined>;
  const simbolo = Symbol.for(`polen-track:${chave}`);
  return (g[simbolo] ??= criar());
}
