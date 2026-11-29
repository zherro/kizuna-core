# Wizard engine

Engine genérica para fluxos multi-step config-driven que persistem parcialmente contra **um**
recurso PostgREST. Não sabe nada de domínio ("serviço", "anúncio"…) — o domínio entra pelos
steps e pelo `registry`.

- Código: `src/client/components/wizard/`
- Export: `@kizuna/core/client/components/wizard`
- Steps de domínio do marketplace de serviços: `@kizuna/core/client/components/services`
  (`SERVICE_WIZARD_STEPS`) — ver [`../plugins/README.md`](../plugins/README.md) (plugin `services`).

## O que o core exporta

`Wizard`, `defineWizard`, `useWizardState`, `resolveSteps`, `applyAssistPatch`,
`createResourcePersister`, `WizardShell`, `WizardScrollShell`, `WizardLayoutToggle`,
`useWizardLayout`, `WizardLayoutContext`, `layoutStorageKey` / `readStoredLayout` /
`writeStoredLayout` / `isWizardLayout` / `WIZARD_LAYOUTS` + os tipos `WizardStep`,
`WizardStepProps`, `WizardStepContext`, `WizardConfig`, `WizardMode`
(`'create' | 'edit' | 'review'`), `WizardEntities`, `WizardAssistant`,
`WizardLayout` (`'stepper' | 'scroll'`).

## Contrato de step (`WizardStep<S>`)

`S` é o estado acumulado do wizard (form values, flat).

| Campo          | Tipo                                           | Papel                                                                                                                                     |
| -------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `key`          | `string`                                       | Identificador estável (`'start'`, `'category'`, `'garantia'`…). Chave no `registry` e no rail.                                            |
| `label`        | `string`                                       | Rótulo no rail / top bar.                                                                                                                 |
| `Component`    | `ComponentType<WizardStepProps<S>>`            | **Puro** — renderiza a partir de `state`/`entities`, escreve via `patch`. Nunca faz `fetch` (exceção herdada: um image-manager injetado). |
| `required?`    | `boolean` (default `true`)                     | `false` ⇒ o step pode ser pulado sem travar o "Continuar".                                                                                |
| `enabled?`     | `boolean \| (ctx) => boolean` (default `true`) | `false` ⇒ o step some do fluxo (ex.: `moderation` só em `mode === 'review'`; `dynamic-form` só se a categoria tem `formKey`).             |
| `canContinue?` | `(ctx) => boolean` (default `() => true`)      | Habilita o botão de avanço (e o "Concluir" no último passo). Em `review` só vale no passo `reviewDecision`.                                |
| `persist?`     | `(ctx) => Promise<void>`                       | Roda ao avançar. Deve `throw` em falha (a engine barra a navegação). Default: no-op. Em `review`, passo sem mudança não regrava.          |
| `assist?`      | `boolean`                                      | Step exibe o affordance de IA — só se `ctx.assist` existir.                                                                               |
| `reviewDecision?` | `boolean`                                   | O passo onde o revisor decide. Em `review` é o **único** que valida; os de conteúdo nunca travam (anúncio sem foto se recusa, não prende o revisor). O wizard mostra o atalho **"Decidir"** (topo) em qualquer outro passo. |

**Avanço pela chave.** "Continuar" vai para o passo seguinte ao que acabou de salvar, achado pela
**chave** na lista já recalculada — um `persist` que cria a linha faz passos novos aparecerem
(`images`, `dynamic-form`) e o "próximo por posição" se perdia (o anúncio ficava parado no
`category`, "Passo 2 de 5" → "2 de 7"). O rótulo "Continuar"/"Salvar e continuar" segue o modo de
**entrada** (um cadastro novo continua "Continuar" depois que a linha nasce).

### `WizardStepContext<S>` (o que o `Component` recebe)

| Campo                    | Descrição                                                                                                            |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------- | ------ | ---------------------------------- |
| `state`                  | Estado acumulado (`S`).                                                                                              |
| `patch(p)`               | Merge parcial em `state`. Marca as chaves como "touched".                                                            |
| `persist(overrides)`     | Read-merge-write contra o recurso. **Chaves = nomes de coluna do recurso**, não chaves de `state`. Retorna `{ ok }`. |
| `persistExtras(partial)` | Read-merge-write só do jsonb `extras` da linha.                                                                      |
| `entities`               | Dados server-side pré-carregados pela página (`WizardEntities`). Steps nunca fazem fetch.                            |
| `resourceId`             | Id da linha (`string                                                                                                 | number | null`—`null`antes do 1º`persist`). |
| `mode`                   | `'create'                                                                                                            | 'edit' | 'review'`.                         |
| `touched`                | `ReadonlySet<keyof S>` — chaves já editadas pelo usuário.                                                            |
| `assist?`                | `WizardAssistant` — presente só se o consumidor passou um adapter.                                                   |

## `defineWizard(config)`

Valida e devolve o `WizardConfig` (checa keys duplicadas e âncoras `after`/`before`
inexistentes). Campos:

| Campo              | Descrição                                                                                                                                                                                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resource`         | Chave do `postgrestResources` — o único recurso que o wizard escreve.                                                                                                                                                                                     |
| `steps`            | Lista. Cada item é uma **string** (resolve no `registry`) ou um **`WizardStep`** custom. Um custom pode trazer `after: 'price'` / `before: 'description'` para se posicionar relativo a outro step; sem âncora, entra na posição em que aparece na lista. |
| `registry`         | `Record<string, WizardStep<S>>` — os steps nomeáveis por string (ex.: `SERVICE_WIZARD_STEPS`).                                                                                                                                                            |
| `disable`          | `string[]` — remove steps registrados sem editar `steps` (equivale a `enabled: false`).                                                                                                                                                                   |
| `assistant`        | `WizardAssistant \| (() => WizardAssistant)`. **Ausente ⇒ wizard 100% manual**, nenhum affordance de IA aparece.                                                                                                                                          |
| `finishHrefByMode` | `Partial<Record<WizardMode, string>>` — para onde "Concluir"/"Cancelar" volta em cada modo.                                                                                                                                                               |

A engine resolve a lista final em runtime (`resolveSteps`): aplica `disable`, resolve as
posições `after`/`before`, avalia `enabled(ctx)`.

### Exemplo

```ts
import { defineWizard } from '@kizuna/core/client/components/wizard';
import { SERVICE_WIZARD_STEPS } from '@kizuna/core/client/components/services';

export const servicoWizard = defineWizard({
  resource: 'services',
  registry: SERVICE_WIZARD_STEPS,
  steps: [
    'start',
    'category',
    'location',
    'price',
    'images',
    'description',
    'dynamic-form', // condicional — enabled() checa o formKey da categoria
    'moderation', // enabled() só true em mode 'review'
    {
      key: 'garantia',
      label: 'Garantia',
      Component: StepGarantia,
      required: false,
      after: 'price',
    },
  ],
  disable: ['location'],
  finishHrefByMode: {
    create: '/painel/meus-servicos',
    review: '/painel/administracao/aprovacoes',
  },
});
```

A página (`page.tsx`) carrega `entities` server-side e renderiza
`<Wizard config={servicoWizard} mode={...} entities={...} initialState={...}
initialResourceId={...} initialRecord={...} />`. `useWizardState` é o hook por trás — use
direto só para um shell customizado.

## Modelo de persistência (read-merge-write)

O `mapInput` do recurso é uma projeção snake-only que **reconstrói toda coluna**. Salvar só
`{ title }` num step resetaria `status`/`active`/`extras`. Por isso:

- `createResourcePersister({ resource, resourceId, onError, onId })` guarda um **`baseline`**
  (a última linha carregada/retornada).
- Em `mode` `edit`/`review` a página passa `initialRecord` — a engine chama
  `persister.setBaseline(initialRecord)` para hidratar o baseline antes do 1º step.
- Cada `step.persist(ctx)` chama `ctx.persist({ ...colunas desse step })`. A engine envia
  `submitResource({ ...baseline, ...overrides })` e atualiza o `baseline` com o retorno.
- No 1º `persist` sem id (create) a linha nasce e `resourceId` passa a valer para os steps
  seguintes.
- `ctx.persistExtras(partial)` faz o mesmo só para o jsonb `extras` (merge sobre
  `baseline.extras`).

Um step custom nunca precisa saber desse detalhe — só chama `ctx.patch()` e declara `persist`.

## Chrome — "layout-foco"

Sem `fixed inset-0` / lock de `body.overflow`, sem toggle de maximizar. O wizard renderiza
num container normal no fluxo do documento:

- **Top bar** slim: label do modo ("Novo serviço" / "Editar" / "Revisão") + **"Cancelar"**
  (volta para `finishHrefByMode[mode]` ou `/painel`).
- Grid `md:grid-cols-[13rem_1fr]`: **rail** (steps clicáveis até o `furthestStep`) + summary
  opcional à esquerda, step ativo à direita (`key={currentStep}` + animação `.wz-step-in`).
- **Rail fixo no desktop**: a página rola no documento, e o rail é `sticky` abaixo do header do
  site (`--kz-header-h`). Por isso nem o `<main>` do shell nem o miolo do `PanelShellBase` têm
  `overflow-y-auto` — um contêiner de rolagem que não rola prende o `sticky` (o rail subia junto).
- **Cabeçalho do formulário no mobile** (`WizardTopBar`, abaixo de `md`): seletor de passos em
  popover (`WizardStepSelect`, sobre o `SelectPopover`) + barra de progresso, grudado no topo. O
  `<Wizard>` liga o **modo imersivo** (`useImmersiveMode`): o header do site, o do painel e a
  `MobileTabBar` somem no mobile, e a chrome (toggle de layout, IA) vem para este cabeçalho.
  No `scroll`, escolher um passo rola até a seção (reabrindo se já foi respondida).
- **Pular passos em desenvolvimento**: fora de produção, rail e seletor liberam todos os passos
  (`jumpTo(i, { force: true })`), sem responder os anteriores.
- **Bottom bar** fixa (`BottomBar`, a mesma casca da `MobileTabBar`): "Voltar" (`invisible` no
  passo 1), "Continuar" / "Salvar e continuar", "Concluir" no último.
- O header padrão do painel fica escondido enquanto a rota é de wizard (o app consumidor casa a
  rota via um predicado `isFullBleedRoute` no `panel-shell`), mas sem `position: fixed`.
- Outlines de card ativo via `.wz-selectable` / `.wz-disc-current` no `globals.css` do core
  (utilitários `border-*` do Tailwind estão mortos no projeto — ver memória
  `tailwind-border-color-unlayered`).

## Layouts (`stepper` / `scroll`)

A mesma config/steps/state renderiza em dois layouts. É **prop do `<Wizard>`**, não da config, e
é **ortogonal a `WizardMode`** — `WizardMode` é regra de negócio, layout é só apresentação.

```tsx
<Wizard config={servicoWizard} mode="create" variant="scroll" ... />
```

| `variant`             | O quê                                                                                                                                                                                               |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `'stepper'` (default) | O chrome layout-foco acima: um step por vez, Voltar/Continuar, rail.                                                                                                                                |
| `'scroll'`            | Questionário vertical imersivo: os steps respondidos ficam empilhados e editáveis, o próximo aparece quando o atual valida (`canContinue`) e a página desliza até ele. Só **"Concluir"** no rodapé. |

- **Toggle no header** (`WizardLayoutToggle`) troca ao vivo; a escolha é lembrada por recurso em
  `localStorage` na chave `wizard:layout:<resource>`.
- O layout `scroll` vale **só em `create`** — `edit`/`review` sempre usam o `stepper` (o `scroll`
  não tem história de persistir sem avançar). O toggle nem aparece fora de `create`.
- O reveal progressivo é apenas `goContinue()` disparado de um `useEffect` no `WizardScrollShell`
  — o mesmo caminho do botão "Continuar", então `step.persist` roda em cada avanço como sempre.
  `useWizardState` **não muda**.
- Steps que precisam se adaptar ao empilhamento leem `useWizardLayout()` → `{ layout, stacked }`
  (default `{ 'stepper', false }` fora de qualquer shell). Hoje: `StepCategory` não abre o modal
  sozinho quando `stacked`; `StepDescription` esconde o `ServiceConfigSummary` redundante.
- CSS: `.wz-layout-toggle`, `.wz-scroll-step`, `@keyframes wz-scroll-reveal` no `globals.css`
  (core + template, mantidos em sincronia).

## Slot de IA (`WizardAssistant`)

Contrato **congelado** (também implementado pelo plugin `ai_assistant`):

```ts
interface WizardAssistant {
  suggest(input: {
    userText: string;
    state: Record<string, unknown>;
    stepKey: string;
  }): Promise<{ message: string; needsMore: boolean; patch: Record<string, unknown> }>;
  status: 'ready' | 'degraded' | 'unavailable';
  retry?: () => void;
}
```

- `assistant` ausente ⇒ wizard 100% manual.
- Presente ⇒ steps com `assist: true` ganham o affordance. O adapter só devolve o `patch`;
  a engine decide o que aceitar via `applyAssistPatch` (preenche só campos vazios/intocados —
  respeita `touched`).
- Degradação (`status: 'unavailable'` sticky) é responsabilidade do adapter; a engine só
  reage escondendo o botão.

## Naví conversacional (`WizardConversation`)

Contrato **novo e aditivo** (não mexe no `WizardAssistant` congelado). Troca o botão one-shot por
uma **entrevista passo a passo**: a Naví cuida de UM passo por vez, pergunta, sugere opções em tag,
preenche os campos daquele passo. **Ela nunca avança sozinha** — quando julga o passo pronto
(`advance: 'ask'`) só oferece a tag **"Pode seguir"**; o avanço acontece por ela OU pelo botão
"Continuar"/"Avançar" do rodapé (habilitado quando o passo valida). Ao avançar, abre a 1ª pergunta
do próximo. Camada por cima — vale nos dois layouts, `create`-only por convenção do consumidor.

```ts
interface WizardConversationAdapter {
  converse(input): Promise<{ message; choices; patch; advance: 'ask' | 'hold'; needsMore }>;
  status: 'ready' | 'degraded' | 'unavailable';
  retry?: () => void;
  greeting: string;
}
// input: { userText; turns; state; stepKey; intent: 'reply' | 'confirm-advance' }
```

- `<Wizard conversation={adapter} />` — presente + `status !== 'unavailable'` ⇒ a engine renderiza
  a camada da Naví (`NaviLayer`) e esconde o botão one-shot. `unavailable` ⇒ shell puro. Cair pra
  `unavailable` **no meio** da conversa (`endedMidway`) mostra só um aviso curto, não some seco.
- `useWizardConversation` (interno) é **dono do fio** — `turns`/`choices`/`pending`, anexa turnos,
  aplica `patch` via `applyAssistPatch` (só campos vazios/intocados). Em `advance: 'ask'` **só
  adiciona a tag "Pode seguir"** (`__advance__`) — `pickChoice` dela chama `goContinue()`. Sempre
  que `currentIndex` avança **pra frente** (tag, botão do rodapé ou rail), dispara
  `converse({ intent: 'confirm-advance' })` pro passo novo abrir a 1ª pergunta (`goBack` não
  dispara). Nunca avança sozinha, nunca pula passo. Continua rodando com o dock minimizado.
- `NaviLayer` — a camada **persistente** da Naví: o shell renderiza uma vez, no fim da coluna de
  passos, e ela **acompanha o scroll** (`.wz-navi-dock` = `sticky bottom`), presente em TODOS os
  passos. Estados: `NaviDock` aberto · pílula `wz-navi-fab` (minimizado, com `wz-navi-fab-dot`
  pulsando enquanto pensa) · aviso curto (`endedMidway`, no fluxo, sem grudar). O dock é filho
  direto da coluna (sem invólucro — senão o `sticky` não gruda) e fica **abaixo** da barra fixa do
  rodapé (`z-index` 10 < 20): nunca intercepta o toque em "Avançar"/"Concluir".
- **Recolhe sozinha** para a pílula: quando uma chamada falha (degradada; tocar na pílula mostra
  o "Tentar de novo") e quando a pessoa avança pelo rodapé sem ter falado com a Naví — a saudação
  "Oi! Me conta…" não reaparece em cima de cada passo.
- `NaviDock`: última fala em destaque + a penúltima desfocada + `NaviComposer` + minimizar +
  Ver conversa. Largura = largura do form (`max-w-2xl`).
- `NaviComposer` (compartilhado dock ↔ painel): label "Sugestões da Naví" + tags (`multi` mostra
  checkbox e acumula → botão "Enviar N", `wz-navi-send` pulsa) + campo livre + validação (enviar
  vazio com opções ⇒ aviso em **vermelho suave**, `.wz-navi-error`).
- `NaviPanel`: fio completo + o mesmo `NaviComposer`. Desktop (`md+`) painel à direita (`w-[420px]`),
  mobile tela cheia. Saudação só com `conv.fresh`.
- `NaviIcon`: ícone com ripple (espelha o `AssistantIcon` da busca).
- No layout `scroll`: passo respondido **colapsa em acordeão** (`.wz-scroll-summary` = `✓` + label
  - chevron; clique reabre o passo inteiro editável); o passo atual fica sempre aberto. Com a
    conversa ativa o auto-reveal fica suprimido (prop `autoReveal`) e o rodapé mostra **"Avançar"**
    por passo (habilitado por `canContinue`) em vez de só "Concluir". Sem o rótulo "Passo N de M".
- Visual: com a conversa ativa os shells recebem `ground="navi"` (wash suave da primária,
  `.wz-navi-ground`); o dock (`.wz-navi-card`) é o elemento vivo da tela. Sair de um cadastro
  **novo** pede confirmação (`window.confirm`); `edit`/`review` não. Os avisos de erro dos shells
  usam `.wz-navi-error-box` (o token `text-destructive` não existe no projeto).
- Cabeçalho único: o `<Wizard>` projeta rótulo do modo (`hidden < sm`) + toggle + IA + Cancelar no
  `<div id="wz-header-slot">` do cabeçalho full-bleed do `PanelShellBase` (via `WizardHeaderPortal`).
  Os shells não têm mais barra `sticky top-0` própria; rodapé é `shrink-0` num flex-column. O
  `WizardLayoutToggle` tem alvo de toque maior no mobile.
- Backend (foco-total): a skill `service-wizard` recebe `passoKey` + `STEP_FIELDS` (allowlist de
  campos por passo); `scopePatchToStep` descarta no servidor tudo fora do passo atual. O prompt
  manda a Naví preencher direto o que consegue deduzir (ex.: categoria) e **gerar a descrição
  sozinha** no passo `description` (sem perguntar, só avisando). Ver `.claude/domains/services.md`.

Exports: `useWizardConversation`, `WizardConversationView`, `NaviLayer`, `NaviDock`, `NaviPanel`,
`NaviComposer`, `NaviIcon`, `WizardHeaderPortal` + os tipos `WizardConversation*`.

## Config por projeto (`kizuna.config.json`)

Cada projeto tem um `kizuna.config.json` na raiz (default em `starter/kizuna.config.json`; todas
as chaves em [Configuração](../comecando/configuracao.md)), com
uma entrada por wizard em `wizards.<nome>`: `resource`, `steps` (chaves do registry), `disable`,
`layout` (`stepper`|`scroll`), `lockLayout` (default `true`: esconde o toggle), `assistant`
(default `false`: não passe `assistant`/`conversation` ao `<Wizard>`) e `finishHrefByMode`.

```tsx
import cfg from '../../../kizuna.config.json';
import { createWizardFromJson, Wizard } from '@kizuna/core/client/components/wizard';

const { config, layoutProps, assistantEnabled } = createWizardFromJson(
  cfg.wizards.servicos,
  SERVICE_WIZARD_STEPS
);
<Wizard config={config} {...layoutProps} mode="create" /* ... */
  assistant={assistantEnabled ? adapter : undefined} />
```

Chave de step inexistente ou layout inválido lançam erro. Steps novos continuam sendo código.

### Wizard de serviços: perfis por passo (`stepProfiles`) e `skipStepsByGroup`

`wizards.servicos` aceita (tipo `ServiceWizardJsonConfig`, aplicados por
`buildServiceWizardRegistry` — o `ServicoWizardPage` já chama). **Os dados gravados não mudam**
(mesmas colunas/enums); a config só escolhe o que a tela oferece e como se chama.

**Formato único de perfis** — igual para todo passo que suporta (hoje `location` e `price`):

```json
"stepProfiles": {
  "<passo>": {
    "default":    { ... },
    "byGroup":    { "<slug-do-grupo>":     { ... } },
    "byCategory": { "<slug-da-categoria>": { ... } }
  }
}
```

Precedência (o perfil escolhido substitui o anterior inteiro, sem merge):
**categoria → grupo → `default` (custom global) → padrão do core**. O que muda de um passo pro
outro é só o conteúdo do perfil:

| Passo      | Perfil                                                                                     | Padrão do core                             |
| ---------- | ------------------------------------------------------------------------------------------ | ------------------------------------------ |
| `location` | `{ options: [{ value, model: "address"\|"addresses"\|"identifier", icon?, textKey?, maxAddresses?, requireZipCode?, addressFromRef? }] }`                | `no_estabelecimento` com `addresses` (máx. 5); `no_cliente` e `remoto` com `identifier`          |
| `price`    | `{ options: [{ value, textKey? }], startingPrice?: bool, priceTable?: bool }`               | todas as formas de cobrança + "a partir de", sem tabela |

- **Seleção inicial** — `defaultValue` (um `value` de `options`) já abre com aquela opção
  selecionada, em `location` e `price`. **Sem `defaultValue` nada vem selecionado** (no `price` o passo
  então exige escolher uma forma de cobrança). O padrão do core no `price` usa
  `defaultByCategory: true` (o default por categoria de sempre); um perfil custom sem
  `defaultValue` e sem `defaultByCategory` começa vazio. `defaultValue` fora de `options` lança erro.
- `value` é sempre o valor do enum do banco (`service_location` / `price_unit`) — o back não muda.
- `location`: `model: "address"` mostra o formulário de endereço e o exige; `"identifier"` é só o
  identificador (ex.: online).
- `textKey` aponta pra `messages.wizard.<passo>.options[textKey ?? value]` (`title`,
  `description`; `hint` no location). Assim a mesma opção tem textos diferentes por
  grupo/categoria. Sem entrada, valem os textos padrão.
- **Tabela de preços** — `price.priceTable`: `true` (todos os campos) ou
  `{ "fields": ["description", "amount", "link"], "maxRows": 10 }`. O usuário vai adicionando itens
  (`PriceTableEditor`); cada item tem **título** (sempre), e opcionalmente **descrição**, **valor** e
  **botão de link** (texto + URL http/https) — `fields` escolhe quais aparecem. Gravada em
  `services.extras.priceTable` (jsonb, via `persistExtras`, sem tocar no resto de `extras`) como
  `[{ id, title, description, amount, linkLabel, linkUrl }]`; itens sem título são descartados e
  botão sem texto ou com URL inválida vira sem botão. `price.startingPrice: false` esconde o "a partir
  de". Rótulos dos campos em `messages.wizard.price.table`.
- Se o grupo/categoria muda e o valor já escolhido não existe nas novas opções, é trocado
  (`location` limpa; `price` cai na primeira opção).

#### Model `addresses` (vários endereços)

`model: "addresses"` troca o formulário único por uma **lista editável** de endereços (adicionar,
remover, marcar o principal), gravada em `service_addresses` (ver [Plugin services](../plugins/services.md)).

| Chave          | Padrão | Efeito                                                                                          |
| -------------- | ------ | ----------------------------------------------------------------------------------------------- |
| `maxAddresses` | `5`    | Máximo de endereços por serviço (inteiro de 1 a 10). Só vale com `addresses`; em outro model lança erro. |
| `requireZipCode` | `true` | `false` deixa o CEP opcional (ex.: eventos): completo = rua + número + cidade/UF; o formulário vem aberto (busca primeiro, rua/número/cidade/UF digitáveis, CEP por último) e o IBGE da cidade sai pelo nome (`/api/location/cities`). Só com `address`/`addresses`. Por perfil, então vale por grupo/categoria (`byGroup`/`byCategory`). |
| `addressFromRef` | — | Key de um vínculo único de `refs` (ex.: `local_ref`). Escolher o anúncio ali aplica o endereço principal dele no endereço principal deste (mantém id/apelido → PATCH); com o vínculo preenchido, o endereço fica opcional. O vínculo aparece antes do endereço. Só com `addresses`. |

* Sempre há **um único endereço principal**.
* **Endereço só no estabelecimento**: só a opção com `addresses` (`no_estabelecimento`) exige ao menos
  1 endereço completo e 1 principal. `no_cliente` (atendimento na casa do cliente) e `remoto`
  usam `model: "identifier"` e **não pedem endereço**. Trocar para uma opção `identifier` não apaga
  os endereços já salvos: apenas deixam de ser exigidos e o passo não sincroniza (sem DELETE).
* O passo persiste **por diff** (cria, atualiza e remove linhas) e só grava com o serviço já criado.
* O perfil escolhido **substitui o anterior por inteiro** (sem merge), como em todo `stepProfiles`.
* A busca filtra por **qualquer** endereço do serviço; veja [Plugin search](../plugins/search.md).

```json
"stepProfiles": {
  "location": {
    "default": {
      "options": [
        { "value": "no_estabelecimento", "model": "addresses", "maxAddresses": 5 },
        { "value": "no_cliente", "model": "identifier" },
        { "value": "remoto", "model": "identifier" }
      ]
    },
    "byCategory": {
      "cinema": {
        "options": [{ "value": "no_estabelecimento", "model": "addresses", "maxAddresses": 3 }]
      }
    }
  }
}
```

#### Validade do anúncio (`dynamic-form`)

A validade do anúncio é a coluna `services.expires_at` (`timestamptz`, nula = sem validade): é um
campo **do service**, não uma resposta do formulário. Na tela ela fica no **topo do passo
`dynamic-form`**, junto do contexto do anúncio (nos eventos, "Acontece em"), e é configurada em
`stepProfiles["dynamic-form"]`. O passo `price` não tem mais esse campo (`price.expiresAt` lança erro
no boot). A obrigatoriedade é por grupo/categoria, com a mesma precedência dos outros perfis:

| Valor de `expiresAt`      | Modo       | Efeito                                                                              |
| ------------------------- | ---------- | ----------------------------------------------------------------------------------- |
| ausente ou `false`        | `hidden`   | Sem campo. O valor já gravado no anúncio é preservado.                              |
| `true` ou `"optional"`    | `optional` | Campo "Válido até (opcional)". Pode ficar em branco; se preenchido, não pode ser passado. |
| `"required"`              | `required` | Campo "Válido até" obrigatório, com data hoje ou futura.                            |

- O campo é uma **data** (`input date`) com **hora de término opcional** (`input time`, desabilitado
  enquanto não há data). Sem hora, o core grava o **fim do dia local** (23:59:59.999) convertido para
  ISO UTC; com hora, grava aquele horário local (segundos e ms zerados). Ao editar, o fim do dia lê como
  "sem hora" (campo de hora vazio). Trocar o dia mantém a hora; limpar a hora volta ao fim do dia na
  mesma data. Há botão para limpar tudo (grava `null`). A validação "no passado" é pelo instante, então
  uma hora que já passou hoje também barra.
- A hora de término importa porque o `expires_at` é quando o anúncio sai da busca: o evento fica visível
  até acabar. O card e o detalhe do evento mostram o dia e, havendo hora, "até 23:00" (lida no fuso de
  Cuiabá); sem hora, só o dia.
- Em edição/revisão, uma data **já vencida** de um anúncio existente não trava o passo; só trava se a
  pessoa alterar a data para o passado.
- Valor inválido em `expiresAt` lança erro no boot (`true`, `false`, `"optional"` ou `"required"`).
- `expiresAtLabels` troca os textos do campo (`label`, `hint`, `optional`, `clear`, `required`,
  `past`, `timeLabel` e `timeHint`); o que faltar usa os padrões do core ("Válido até", "Hora de
  término (opcional)"…). `timeLabel` é o rótulo do campo de hora; `timeHint` é a dica que aparece
  quando já há data.
- O campo vai para `services.expires_at` ao avançar do passo (`ctx.persist`); as respostas do
  formulário seguem em `form_results`.
- Como o perfil escolhido **substitui o anterior por inteiro**, repita `expiresAtLabels` na categoria
  se quiser manter os textos. Exemplo — "Acontece em" obrigatório nos eventos, opcional em
  `feira-livre` e sem campo em `show`:

```json
"stepProfiles": {
  "dynamic-form": {
    "byGroup": {
      "eventos": { "expiresAt": "required", "expiresAtLabels": { "label": "Acontece em" } }
    },
    "byCategory": {
      "feira-livre": { "expiresAt": "optional", "expiresAtLabels": { "label": "Acontece em" } },
      "show": { "expiresAt": false }
    }
  }
}
```

{% hint style="info" %}
A busca e o swipe omitem anúncios com `services.expires_at` no passado (a leitura direta da tabela
não filtra).
{% endhint %}

```json
"stepProfiles": {
  "price": {
    "default": { "options": [{ "value": "day" }, { "value": "service" }], "priceTable": true },
    "byCategory": {
      "buffet": { "options": [{ "value": "package", "textKey": "buffet_pacote" }], "startingPrice": true, "priceTable": true }
    }
  }
}
```

**`skipStepsByGroup`** — `{ "location": ["slug-do-grupo"] }`: qualquer passo pode ser escondido
para certos grupos (sem grupo escolhido ainda, aparece). Chave de passo inexistente lança.

**`stepProfiles.images`** — `{ maxImages }` (1 a 20; padrão 3): limite de fotos do passo `images`
por grupo/categoria (`createImagesStep`).

**`stepProfiles["dynamic-form"]`** — `{ expiresAt, expiresAtLabels }`: validade do anúncio
(`services.expires_at`) no topo do passo do formulário dinâmico (`createDynamicFormStep`). Detalhes
em "Validade do anúncio" acima.

**`stepLabels`** — `{ "<passo>": { default?, byGroup?, byCategory? } }`: nome do passo no stepper
por grupo/categoria. Vira `WizardStep.labelFor(ctx)`, que o `Wizard` aplica antes de
`messages.wizard.stepLabels`. Chave de passo inexistente lança.

**`stepProfiles.location.refs`** — seções de vínculo com outros anúncios abaixo do endereço
(busca por grupos, grava em `services.extras[key]`); referência em
[Configuração](../comecando/configuracao.md#vínculos-com-outros-anúncios-no-passo-de-local-refs).

#### Onde o usuário pode criar (`creatable`)

`wizards.servicos.creatable` restringe, no passo **category**, em quais grupos e categorias o
usuário consegue **criar** anúncio. Tipo `ServiceCreatableConfig`; a regra está em
`src/client/components/services/wizard-steps/creatable.ts` (`filterCreatable`).

```json
"creatable": {
  "groups": ["eventos", "turismo"],
  "categories": ["hoteis-e-pousadas", "trilhas", "bares", "restaurantes"]
}
```

| Campo        | Tipo     | Efeito                                                                                  |
| ------------ | -------- | --------------------------------------------------------------------------------------- |
| `groups`     | string[] | `categories_group.slug`. Libera o grupo inteiro (todas as categorias dele).             |
| `categories` | string[] | `categories.slug`. Libera só aquela categoria; o grupo dela aparece só com ela.         |

* **Só a criação.** Busca, listagem, home e detalhe não passam por este filtro: anúncios de
  categorias fora da lista continuam aparecendo normalmente.
* **Sem a chave `creatable`**, tudo fica liberado. Já `{ "groups": [], "categories": [] }` não
  libera nada.
* **Quem vê tudo:** usuário root e o modo de moderação (`review`).
* **Edição:** o grupo e a categoria já gravados no anúncio continuam visíveis, mesmo fora da lista.
* **Conta só o grupo principal** da categoria (`categories.category_group_id`). Grupos extras
  (`categories_group_link`) servem à busca e aos filtros, mas não abrem a criação: uma categoria de
  "dicas" ligada também a "turismo" não libera o grupo "dicas".
* Slug que não existe na taxonomia (typo) não falha: gera um `console.warn` no navegador
  (`wizards.servicos.creatable: slug(s) fora da taxonomia…`).
