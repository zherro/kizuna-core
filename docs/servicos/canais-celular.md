---
description: Porta única para falar com um celular (código de acesso e avisos), motores log e Twilio, e o contrato para plugar um motor próprio.
---

# Canais de celular (WhatsApp / SMS)

Uma porta só, `PhoneChannel` (`src/server/channel/types.ts`), para tudo que o sistema manda para
um celular:

- `sendCode(payload)`: o código de acesso do login/cadastro por celular (`otp.providers`);
- `sendMessage({ to, message })`: aviso iniciado pela empresa (modelo aprovado ou texto na janela).

Cada motor é uma implementação registrada **por nome**. Quem usa só conhece o nome que está na
config, e nenhum código faz `if twilio`. Trocar de motor é trocar o nome na config e as variáveis
de ambiente.

| Nome | Arquivo | Código | Aviso | Precisa de |
| --- | --- | --- | --- | --- |
| `log` | `channel/log.ts` | imprime no log | imprime no log | nada (só fora de produção) |
| `twilio-whatsapp` | `channel/twilio.ts` | modelo de autenticação (texto no modo Sandbox, só dev) | modelo (ContentSid) ou texto na janela | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, remetente, `TWILIO_WHATSAPP_OTP_CONTENT_SID` (ou `TWILIO_WHATSAPP_OTP_AS_TEXT=1` em dev) / `TWILIO_WHATSAPP_TEMPLATES` |
| `twilio-sms` | `channel/twilio.ts` | texto (`TWILIO_SMS_OTP_TEXT`) | texto | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_SMS_FROM` ou `TWILIO_SMS_MESSAGING_SERVICE_SID` |

## Escolha por config

```json
"otp": { "providers": ["twilio-whatsapp", "twilio-sms", "log"] }
```

`resolveOtpChain` (`otp/registry.ts`) monta a cadeia nessa ordem e **tira**:

- nome desconhecido;
- canal sem as variáveis de ambiente para aquela capacidade (`isConfigured('code')`, lido a cada
  pedido);
- canal `devOnly` (`log`) em produção.

O resultado:

| Ambiente | Variáveis Twilio | Cadeia | Botão do celular |
| --- | --- | --- | --- |
| dev | vazias | `log` | aparece; o código sai no terminal |
| dev | preenchidas | `twilio-whatsapp` → `log` | aparece; o código sai no WhatsApp |
| produção | vazias | nenhuma | some (rotas `otp/*` respondem 404) |
| produção | preenchidas | `twilio-whatsapp` (→ `twilio-sms` se houver remetente SMS) | aparece |

**Fallback:** `sendOtp` tenta o próximo da cadeia quando um motor responde `ok: false` ou lança,
e registra `[auth.otp] provider_failed { provider, error }`. Se nenhum entregar, a rota responde
`503 "Nao foi possivel enviar o codigo agora."` e registra `[auth.otp] send_failed` (telefone
mascarado). O erro da Twilio é limpo de números de telefone antes de ir para o log.

Para avisos, um projeto escolhe os motores com `resolvePhoneChannels(nomes, 'message')` e manda
com `sendMessageWithFallback(chain, input)`. Essa função cai no próximo motor quando um falha e
para no `outsideWindow`, porque nesse caso o problema é o texto livre e não o motor.

## Twilio: o que configurar (no console da Twilio, pelo dono)

1. **Remetente WhatsApp** aprovado (WhatsApp Sender). Use o número (`TWILIO_WHATSAPP_FROM`) ou um
   Messaging Service que o contenha (`TWILIO_WHATSAPP_MESSAGING_SERVICE_SID`, `MG…`). Com
   Messaging Service, o código vai com `ValidityPeriod` igual à validade do código.
2. **Modelo de autenticação** no Content Template Builder: tipo *Authentication*, botão "copiar
   código", variável `{{1}}` = código. Depois da aprovação da Meta, o `HX…` vai em
   `TWILIO_WHATSAPP_OTP_CONTENT_SID`. O texto é o padrão da Meta, e o código do sistema não
   monta texto nenhum.
3. **Modelos de aviso** (categoria *Utility*), se o projeto mandar avisos pela Twilio. Use o
   **mesmo nome** que o projeto usa (ex.: `docs/whatsapp-modelos.md` do Alô) e mapeie em
   `TWILIO_WHATSAPP_TEMPLATES='{"nome_do_modelo":"HX…"}'`. Os parâmetros vão na ordem `{{1}}`,
   `{{2}}`…
4. **SMS (opcional, reserva)**: número ou Messaging Service de SMS próprio
   (`TWILIO_SMS_FROM` / `TWILIO_SMS_MESSAGING_SERVICE_SID`). O canal de SMS **não** reaproveita o
   remetente do WhatsApp, para não gerar SMS cobrado sem querer.

Credenciais só por variável de ambiente. Nunca vão para a config nem para o código.

### Testar no Sandbox da Twilio (só dev)

O Sandbox de WhatsApp da Twilio não usa o nosso modelo de autenticação. Para testar o login antes
de ter remetente e modelo aprovados, ligue o modo texto, que só vale fora de produção:

```bash
TWILIO_ACCOUNT_SID=AC…
TWILIO_AUTH_TOKEN=…
TWILIO_WHATSAPP_FROM=+14155238886   # número do Sandbox (confira no console)
TWILIO_WHATSAPP_OTP_AS_TEXT=1
```

1. No console da Twilio, abra *Messaging → Try it out → Send a WhatsApp message* e mande do
   celular de teste a mensagem `join <palavra>` para o número do Sandbox.
2. Reinicie o `next dev` e peça o código com esse celular. Ele chega como texto, com o mesmo
   texto do SMS (`TWILIO_SMS_OTP_TEXT` ou o padrão).

O texto livre só é entregue dentro da janela de 24 h, que o `join` abre. Se passar de um dia,
mande o `join` de novo. Com `TWILIO_WHATSAPP_OTP_AS_TEXT` ligado, o texto vence mesmo que
`TWILIO_WHATSAPP_OTP_CONTENT_SID` esteja preenchido. **Em produção a variável é ignorada**, com um
aviso no log, e o canal volta a exigir o modelo.

### Por que Messages API + modelo, e não Twilio Verify

O core já faz o que o Verify faria. Ele gera o código, guarda só o HMAC, controla validade,
tentativas, cooldown e teto diário, e amarra o código ao propósito (`login`, `verify_phone`,
`signup`) no banco (`sql/0114`, `0121`). Com o Verify:

- o código passaria a morar na Twilio, e a conferência viraria uma chamada a ela. A porta
  ganharia um `check`, e as regras de tentativas e propósito ficariam divididas entre dois
  sistemas;
- a API própria de WhatsApp teria de imitar o Verify para substituí-lo. Hoje ela só precisa
  **entregar** um modelo;
- o Verify cobra por verificação, além da mensagem.

O que se perde é pouco. O Verify dispensa criar o modelo de autenticação, mas o WhatsApp exige
modelo aprovado de qualquer jeito. Também se perde o antifraude dele, e o core já tem throttle por
número e IP, teto diário e Turnstile.

### Limites conhecidos

- A Twilio aceita a mensagem (`201 queued`) antes de entregar. Falha de entrega, como número sem
  WhatsApp (`63003`) ou janela fechada (`63016`), chega **depois**, no status da mensagem. Por
  isso o fallback para SMS só acontece em erro **síncrono** (credencial, número inválido, 429,
  5xx, rede). Quem não recebe pede outro código depois do cooldown. Para o caso do nono dígito,
  veja a seção abaixo.

### Celular brasileiro com ou sem o 9

Contas de WhatsApp antigas podem estar registradas **sem** o nono dígito (`+55 65 8xxx-xxxx`). A
pessoa digita com o 9 e não sabe como a conta dela está. O canal `twilio-whatsapp`
(`channel/whatsapp-endereco.ts`) resolve sem mandar para as duas formas:

1. Manda na forma que **já foi entregue** antes para aquele número, ou na digitada.
2. Se a Twilio recusa **na hora** por destinatário (`21211`, `21608`, `21614`, `63003`, `63015`,
   `63024`), tenta a **outra** forma (com ↔ sem o 9), uma vez. Outros erros (modelo, janela,
   conta) não trocam o número.
3. Com `TWILIO_STATUS_CALLBACK_URL` (URL pública da rota de status do projeto), cada envio pede o
   aviso de entrega. `handleStatus(params)` do canal trata o aviso:
   - `delivered`/`read` → lembra a forma (`addressBook.remember`);
   - `failed`/`undelivered` por destinatário → reenvia o **mesmo** conteúdo (o mesmo código) na
     outra forma, se ela ainda não foi tentada.

O caderno de formas (`WhatsAppAddressBook`) é em memória por padrão; o projeto pode passar um no
banco com `createTwilioChannel({ transport: 'whatsapp', addressBook })` e registrar por cima do
embutido (`registerPhoneChannel`). A rota de status confere `X-Twilio-Signature` com
`twilioSignatureOk(authToken, URL_configurada, params, assinatura)` — use a URL configurada, não o
`request.url` (atrás de proxy elas não batem). As mensagens à espera do aviso ficam em memória da
instância que enviou; com várias réplicas, o aviso que cai em outra responde `ignorado` e vale só
a troca na hora.
- Texto livre no WhatsApp só entra na janela de 24 h. Sem `insideWindow: true`, o canal recusa
  na hora com `outsideWindow: true` e `status: 422`, sem chamar a Twilio, e quem chama manda o
  modelo.
- A Twilio não aceita chave de idempotência no envio. A deduplicação fica do lado do projeto
  (marcas de aviso, cooldown do OTP).
- O canal é só de saída. Receber mensagens (robô de conversa) é outro assunto: no Alô isso é o
  gestor-whatsapp.

## Plugar um motor próprio (ex.: a nossa API de WhatsApp)

Implemente `PhoneChannel` e registre com `registerPhoneChannel()` num módulo que **todas** as
rotas que usam o canal importam, ou acrescente o motor aos embutidos em `channel/registry.ts`,
que é o caminho preferido e dispensa registro no projeto. Depois troque o nome na config:
`"providers": ["propria-whatsapp", "twilio-whatsapp"]`.

O contrato que o motor precisa cumprir:

| Item | Regra |
| --- | --- |
| `name` | Único, é o que vai na config. |
| `isConfigured(cap)` | `true` só se as variáveis para `'code'` ou `'message'` estão preenchidas. Barato e sem rede, porque roda a cada pedido e em cada página que decide mostrar o botão do celular. |
| `sendCode(p)` | Entrega `p.code` para `p.phone` (E.164 com `+`) **por modelo de autenticação**. Não monta texto. Devolve `{ ok, provider: name, messageId?, error? }`. **Nunca** põe o código nem o telefone em `error` ou no log. |
| `sendMessage(i)` | `template` → modelo pelo **nome do nosso lado**, com `params` na ordem `{{1}}…`. `text` → só com `insideWindow: true`. Se não der para garantir, recusa com `outsideWindow: true`. Devolve `ChannelSendResult`: `retryable` para 429, 5xx e rede, `status: 0` para rede ou tempo esgotado. |
| Erros | **Nunca lança.** Toda falha vira `{ ok: false, error }`, com tempo limite próprio (a Twilio usa 8 s). |
| `devOnly` | Só para adaptadores que não entregam de verdade. |

O teste de referência do contrato está em `channel/registry.test.ts` ("canal registrado pelo
projeto") e em `channel/twilio.test.ts` (com `fetch` falso, sem rede).
