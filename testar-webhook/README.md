# Testador de webhook (Postman local do Polen Track)

Página local para mandar à URL de entrada de uma empresa um payload igual ao das plataformas (Globaltech, xWinner, checkout B) e ver o que o console respondeu e como leu valor, moeda e evento.

## Como usar

```bash
cd app-capi-next
npm run testar-webhook
```

Abra `http://127.0.0.1:4545` (outra porta: `PORTA_TESTADOR=4600 npm run testar-webhook`).

1. **Cadastrar a URL de entrada.** Copie do console (Instalação → Webhook da empresa) e cole em "Cadastrar uma URL de entrada". Ela fica só em `testar-webhook/alvos.local`.
2. **Escolher o payload** (os de `scripts/exemplos/`) e, se quiser, a moeda e o valor. "Aplicar no JSON" grava no campo certo de cada formato:

   | Formato | Valor | Moeda |
   |---|---|---|
   | Globaltech / plano | `amount` (unidades) | `currency` |
   | xWinner | `data.amount` (centavos) | `data.currency` |
   | Checkout B | `amountMinor` (centavos) | `currency` |

3. **"Ver como o console lê"** mostra a leitura sem enviar nada. **"Enviar"** manda e mostra o status HTTP, a resposta do Polen Track e o corpo que saiu.
4. Confira o item na Caixa de entrada do console: ele chega marcado como teste.

**Dados fictícios.** "Gerar dados fictícios" troca, no JSON da tela, os dados da pessoa e da atribuição por dados inventados no formato da plataforma: nome, usuário, telefone, CPF com dígito certo, nascimento, ids do cliente, UTMs e ids de campanha, `fbp`/`fbc`/`fbclid`, IP, user agent, URL de origem e um valor de compra comum (se o campo "Valor" estiver vazio). Só mexe em chave que já existe no corpo e não toca no produto. Marque "Gerar dados fictícios novos a cada envio" para cada envio sair com uma pessoa diferente. O e-mail continua sendo trocado por `@example.com` no envio, então o item segue marcado como teste.

Opções: "Gerar ids novos" (o console deduplica pelo id, então reenviar o mesmo corpo sem isso vira duplicado) e "Trocar as datas pela hora do envio".

## Por que nada vai para a Meta

As duas travas ficam no `servidor.mjs`, não na página:

1. Todo campo de e-mail do corpo vira `teste-webhook+<hora>@example.com`. Se o corpo não tiver e-mail, entram `user_email` e `email` na raiz. O console marca `@example.com` como teste, e item de teste é ignorado pelo disparo.
2. Antes de enviar, o corpo passa pelo parser do próprio console (`src/lib/parser.ts`). Se ele não sair marcado como teste, o envio é recusado (HTTP 422 no testador).

Por isso não existe coleção do Postman: no Postman a troca do e-mail dependeria de quem envia.

## Limites

- A prévia local não conhece a configuração da empresa. Um `"$"` aparece como "não reconhecida", mas no console vale a "Moeda do símbolo $" (Regras → Moeda). Moeda ausente vale a "Moeda quando a plataforma não manda moeda".
- O teste mostra a leitura e a entrada na caixa. Ele não prova o envio à Meta, porque o item é de teste. Para isso, só uma venda real.

## Segredo

A URL de entrada carrega o segredo da empresa:

- `alvos.local` está fora do git (`*.local` no `.gitignore`) e do pacote da VPS (`--exclude='*.local'`);
- o terminal e a página só mostram o endereço mascarado;
- o servidor escuta só em `127.0.0.1`.
