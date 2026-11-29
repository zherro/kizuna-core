---
description: Referência do kizuna.config.json — identidade/SEO, tema, cabeçalho, home, clima e wizards.
---

# Configuração (`kizuna.config.json`)

O `kizuna.config.json` fica na **raiz do projeto consumidor** e define a cara e o comportamento
do app **sem mexer em código**: nome e SEO do site, tema de cor, variante do cabeçalho,
seções da home, widget de clima e wizards. O modelo inicial vem de `starter/kizuna.config.json`.

{% hint style="info" %}
O arquivo é importado como módulo JSON (`import cfg from '@/../kizuna.config.json'`), então vale
**no build**: em `npm run dev` a mudança entra na hora; em produção é preciso gerar um build novo
(sem precisar de `--build-arg` nem de variável de ambiente).
{% endhint %}

Os campos `_comment` são ignorados pelo código. Servem de documentação dentro do próprio arquivo.
Pode apagá-los ou deixá-los.

{% hint style="warning" %}
Não confunda com o `kizuna.plugins.json`, que escolhe **quais plugins de banco** o projeto
instala. Ele é lido pelo CLI no `install`, não pelo app. Ver [Plugins](../plugins/README.md).
{% endhint %}

## Visão geral

| Bloco                  | Controla                                                           | Lido em                                         |
| ---------------------- | ------------------------------------------------------------------ | ----------------------------------------------- |
| [`site`](#site)        | nome, descrição, URL pública, idioma, logo                         | `layout.tsx`, `manifest.ts`, `robots.ts`, `sitemap.ts`, `footer.tsx` |
| [`theme`](#theme)      | tema de cor padrão, se o usuário pode trocar, cor da barra mobile  | `layout.tsx`, `manifest.ts`                     |
| [`header`](#header)    | layout do cabeçalho (`classic` / `compact`)                        | `layout.tsx`                                    |
| [`home`](#home)        | seções da home e formato do carrossel de categorias                | `components/home-page.tsx` (seed)               |
| [`weather`](#weather)  | widget de clima no cabeçalho (plugin `weather`)                    | `app/api/weather/route.ts`, `layout.tsx`, `footer.tsx` |
| [`wizards`](#wizards)  | passos, layout e perfis dos wizards (ex.: cadastro de serviço)     | páginas do plugin `services`                    |
| [`vocabulary`](#vocabulary) | como o app chama o item que o usuário cria (Publicação, Serviço…) — preset, termo com gênero, frases | `src/lib/vocabulary.ts`, `components/panel-shell.tsx` |
| `accountLevels`        | níveis de conta progressivos (título, ordem, requisito) — ver [Níveis de conta](../arquitetura/niveis-de-conta.md) | `src/lib/account-levels.ts` |
| `otp`                  | login por telefone: provedores de envio, validade, limites — ver [Login com Google e telefone](login-social-telefone.md) | `app/api/auth/otp/*`, `app/api/auth/providers` |

Todos os blocos são opcionais. Sem um bloco, cada leitor usa o padrão indicado nas tabelas abaixo.

## `site`

Identidade e SEO. Alimenta o `<title>` (`%s | <name>`), a meta description, o Open Graph e o
Twitter card, o manifest do PWA, o `robots.txt`, o `sitemap.xml`, e a logo do cabeçalho e do rodapé.

| Campo         | Tipo   | Padrão                    | Efeito                                                                    |
| ------------- | ------ | ------------------------- | ------------------------------------------------------------------------- |
| `name`        | string | `"Kizuna"`                | Nome do site: título, Open Graph, manifest, copyright do rodapé.         |
| `shortName`   | string | `name`                    | Nome curto do PWA (ícone na tela inicial) e do `appleWebApp`.            |
| `description` | string | —                         | Meta description, Open Graph, Twitter card e manifest.                   |
| `url`         | string | `"http://localhost:3000"` | URL pública de produção, **sem barra no final**. Base do `metadataBase`, `robots` e `sitemap`. |
| `lang`        | string | `"pt-BR"`                 | `<html lang>`, locale do Open Graph (`pt_BR`) e do manifest.             |
| `logo`        | string | —                         | Caminho em `public/` (ex.: `"/brand/logo.png"`). Sem logo, o cabeçalho mostra o `name`. |

```json
"site": {
  "name": "Bora Cuiabá",
  "shortName": "Bora Cuiabá",
  "description": "Os eventos mais badalados, lugares, dicas de lazer e muita cultura!",
  "url": "https://boracuiaba.com",
  "lang": "pt-BR",
  "logo": "/brand/logo.png"
}
```

{% hint style="warning" %}
Esqueceu o `url` em produção? O sitemap e as URLs do Open Graph saem apontando para
`localhost:3000`.
{% endhint %}

## `theme`

| Campo        | Tipo    | Padrão      | Efeito                                                                                     |
| ------------ | ------- | ----------- | ------------------------------------------------------------------------------------------ |
| `default`    | string  | `"blue"`    | Tema de cor aplicado enquanto o usuário não escolhe outro. Valor inválido cai em `blue`.   |
| `selectable` | boolean | `true`      | `false` fixa o `default` para todos e **esconde o seletor de cor** do botão de preferências. |
| `metaColor`  | string  | `"#2563eb"` | Cor da barra do navegador no mobile (`<meta name="theme-color">`) e `theme_color` do PWA. |
| `displayFont` | string | padrão do estilo | Fonte dos títulos (`Typography font="display"`). Uma de `quicksand`, `baloo` ou `bricolage` (lista `DISPLAY_FONTS` em `src/shared/display-fonts.ts`). Ausente ou inválido, vale o padrão do estilo visual, definido no `globals.css` (Quicksand no `classic`, Baloo 2 no `soft`). O `layout.tsx` e o `globals.css` do template (seed) já trazem o suporte; projeto com seed antigo precisa do passo a passo em [Adopting in an existing project](../interface/componentes.md#adopting-in-an-existing-project). |

Temas disponíveis (lista em `src/shared/theme-colors.ts`): `blue`, `green`, `purple`, `teal`,
`red`, `orange`, `coral`, `terracotta`, `bora_cuiaba`, `metro_orange`, `laranja_intenso`,
`laranja_medio`. Um tema novo precisa de código: entrada em `THEME_COLORS` + tokens no CSS.

Fontes de título (`DISPLAY_FONTS`): `quicksand`, `baloo` (Baloo 2), `bricolage`. No `layout.tsx` do template (seed), o layout valida o valor com `isDisplayFont` e o grava em
`<html data-display-font>`; o `globals.css` troca a fonte por CSS (`--ui-font-display-active`), sem rebuild de estilo. Fonte nova precisa de código: nome em
`DISPLAY_FONTS`, `next/font` no layout e um bloco por fonte no `globals.css` (seletor em `data-display-font`).

```json
"theme": { "default": "bora_cuiaba", "selectable": false, "metaColor": "#fbf7f0", "displayFont": "baloo" }
```

{% hint style="info" %}
O estilo de forma (`classic` ou `soft`: raios, bordas e sombras dos componentes) **não** vem deste
arquivo: é a env `NEXT_PUBLIC_UI_STYLE`, fixa por deploy. Ver
[Componentes e hooks](../interface/componentes.md) (seção "Shape style").
{% endhint %}

## `header`

| Campo     | Valores                  | Padrão      | Efeito                                                                                 |
| --------- | ------------------------ | ----------- | -------------------------------------------------------------------------------------- |
| `variant` | `classic` \| `compact`   | `classic`   | `classic` é a barra tradicional com links de navegação. `compact` é o cabeçalho enxuto, com marca e atalho de busca. |

A variante é estática, escolhida pelo projeto. Não há troca pelo usuário, então as páginas
públicas continuam prerenderizáveis. Os dois layouts usam os tokens do tema. A logo
(`site.logo`) e o widget de clima (`weather`) aparecem nas duas variantes.

```json
"header": { "variant": "compact" }
```

## `home`

Controla quais seções aparecem na home pública (`/`) e o visual delas.

| Campo               | Tipo                     | Padrão      | Efeito                                                                                   |
| ------------------- | ------------------------ | ----------- | ---------------------------------------------------------------------------------------- |
| `showHero`          | boolean                  | `true`      | Mostra a seção hero no topo. Só `false` esconde.                                           |
| `categoriesVariant` | `classic` \| `compact`   | `classic`   | Formato do **carrossel de categorias** (ver abaixo).                                     |
| `categoriesOnlyWithListings` | boolean         | `false`     | `true` lista no carrossel só categorias com **ao menos um anúncio publicado**. Requer o plugin `services`. |
| `showDiscover`      | boolean                  | `false`     | Mostra o banner "Descobrir no swipe" (leva a `/descobrir`). Só `true` mostra.              |
| `inkPicker`         | boolean                  | `true`      | Mostra o seletor de intensidade do fundo escuro ("ink") dos cards de destaque.           |
| `inkLevel`          | `1`–`7`                  | `6`         | Intensidade padrão do fundo "ink". Com o seletor ativo, a escolha salva do usuário prevalece. |
| `categoryRails`     | `{ slug? \| group?, title?, limit? }[]` | `[]` (o starter já traz `cinema`) | **Carrosséis por categoria** na home (ver abaixo), um por item, na ordem do array.        |
| `showPlaces`        | boolean                  | `true`      | Mostra o mosaico de lugares da cidade. Só `false` esconde; sem lugares aprovados o bloco some sozinho. |
| `showNews`          | boolean                  | `true`      | Mostra as notícias (grupo `noticias`). Só `false` esconde.                                |
| `newsLeads`         | `1` \| `2` \| `4`        | `1`         | Manchetes do bloco de notícias: `1` = uma grande; `2` = duas lado a lado; `4` = quatro compactas em 2x2 (no celular empilham). A lista ao lado continua com 5. |
| `newsNarrow`        | boolean                  | `false`     | Notícias num container de 1280px, com mais respiro (em vez da largura total da home).     |
| `showSearch`        | boolean                  | `true`      | Mostra a **busca** logo abaixo do swipe (mesmo campo da `/busca`; envia para `/busca?q=`). Só `false` esconde. |
| `placesMosaic.variant` | `bento` \| `columns` \| `strips` \| `auto` | `auto` | Arranjo do mosaico de lugares. `auto` escolhe pela contagem e gira a cada dia (com menos de 4 lugares usa `strips`; com exatamente 4, `bento`). |
| `placesMosaic.limit`   | number                | `10`        | Máximo de lugares no mosaico (aplicado antes dos chips de categoria).                     |
| `placesMosaic.narrow`  | boolean               | `false`     | Mosaico num container de 1280px, com peças mais espaçadas (em vez da largura total da home). |
| `placesMosaic.group`   | slug de `categories_group` | —     | Puxa os lugares **cadastrados no Kizuna** desse grupo (ex. `lugares`), pela mesma busca dos carrosséis. |
| `placesMosaic.category`| slug de `categories`  | —           | Idem, por categoria; tem precedência sobre `group`. Sem `group` nem `category`, o mosaico lê `content/lugares` (só aprovados). |
| `placesMosaic.scope`   | `city` \| `region`    | `region`    | Só a cidade da página ou a cidade + vizinhas (`regions`), como nos carrosséis.           |
| `placesMosaic.random`  | boolean               | `true`      | Ordem aleatória a cada visita (sorteada no navegador, então vale mesmo com a home em ISR). |
| `instagramUrl`      | string                   | —           | Perfil do Instagram. Vazio = o link não aparece. Agora é um link discreto em linha, não mais um card grande. |

Ordem das seções na home do starter: categorias → swipe → busca → trilhas por categoria
(`categoryRails`, que continua definindo as trilhas dinâmicas por categoria/grupo) → notícias →
mosaico de lugares → "como funciona" → seguir/instalar.

```json
"showSearch": true,
"newsLeads": 2,
"placesMosaic": { "variant": "auto", "limit": 10, "group": "lugares", "scope": "region", "random": true }
```

Os blocos novos estão descritos em [Blocos da home](../interface/blocos-da-home.md).

{% hint style="info" %}
**Cache da home.** A home `/[cidade]` é ISR com `revalidate = 900` (15 minutos). O valor é literal
em `src/app/[cidade]/page.tsx` porque o Next exige uma constante estática (não dá para ler do
`kizuna.config.json`). Para mudar o tempo, edite esse arquivo. Mudanças em lugares, notícias e
anúncios aparecem na home após a próxima revalidação.
{% endhint %}

### Carrosséis por categoria

Cada item de `home.categoryRails` vira uma trilha horizontal de anúncios de uma categoria (`slug`)
ou de um grupo de categoria (`group`):

```json
"categoryRails": [
  { "slug": "cinema", "title": "Em cartaz", "limit": 10 },
  { "group": "eventos", "title": "Eventos" }
]
```

| Campo   | Tipo   | Padrão               | Efeito                                                                  |
| ------- | ------ | -------------------- | ----------------------------------------------------------------------- |
| `slug`  | string | —                    | `categories.slug` da categoria. Use este **ou** `group`.                |
| `group` | string | —                    | `categories_group.slug` do grupo. Use este **ou** `slug`.               |
| `title` | string | nome da categoria/grupo | Título da trilha.                                                       |
| `limit` | number | `10`                 | Máximo de cards. Se houver **mais** que isso, a trilha termina com um card **"Ver mais"** que leva a `/busca?categoryId=<id>` (ou `/busca?group=<slug>`). |

* Os cards reusam o carrossel do detalhe do anúncio (`ServiceCarouselSection`), então já seguem o
  estilo por categoria de `serviceDetail` (ex.: cinema sem preço, cor de acento). O layout também
  pode ser escolhido pelo **grupo** da categoria: `serviceDetail.variantByGroupSlug` mapeia
  `categories_group.slug` -> variant (a entrada da categoria em `variantByCategorySlug` tem
  precedência) e `serviceDetail.colors` aceita o slug do grupo. Requer `search` 0005.
* **Variants prontas do detalhe:** `service` (padrão), `cinema`, `evento`, `lugar` e `noticia`.
  A `noticia` transforma o anúncio numa matéria: chapéu, título, autor, data, foto com crédito,
  texto em largura de leitura e fontes no fim, sem preço, avaliações, prestador nem mapa. Ex.:
  `"variantByGroupSlug": { "noticias": "noticia" }`. Campos lidos (`data_publicacao`, `autor`,
  `fonte`, `link`, `extras.fontes`, `extras.imagem_credito`) em
  [Plugin services](../plugins/services.md#variant-noticia-anuncio-que-e-uma-materia).
* **Fuso das datas do formulário:** `serviceDetail.timeZone` (IANA, padrão `America/Sao_Paulo`) é o
  fuso em que datas sem fuso do formulário (como `data_publicacao`) são lidas e exibidas. Ex.:
  `"timeZone": "America/Cuiaba"`.
* **Títulos de seção do detalhe:** `serviceDetail.sectionTitles` mapeia slug da categoria (depois o
  do grupo, depois `default`) -> `{ about, details }`; o padrão é "Sobre o serviço" / "Detalhes do
  serviço". Ex.: `{ "eventos": { "about": "Sobre o evento", "details": "Informações do evento" } }`.
* **Só o card com outro estilo:** `serviceDetail.cardVariantByCategorySlug` mapeia slug da
  categoria -> variant do **card** (busca e carrosséis), sem mudar a tela de detalhe. Ex.:
  `{ "teatro": "cinema" }` dá ao teatro o card de cinema (capa em pé, sem preço) e mantém o
  detalhe de evento, que tem sessões e ingressos.
* Mesma base da busca (RPC `fn_search_services`): só anúncios ativos e **não expirados**, filtrados
  pela cidade da home quando houver.
* **Ordem aleatória a cada visita.** Como a home é ISR, o servidor traz um pool de `limit × 3`
  anúncios e o `ShuffledServiceCarouselSection` embaralha no navegador e mostra `limit`.
* Categoria/grupo inexistente, inativo ou **sem anúncios publicados** não renderiza nada.
* Os dados vêm de `loadCategoryRail({ slug } | { group }, { limit })` (`@kizuna/core/server`), montados no servidor
  pelo componente `CategoryRails` do projeto (`components/home/category-rails.tsx`).

### Carrossel de categorias

O carrossel (`CategoryCarousel`, `@kizuna/core/client/components/taxonomy/category-carousel`)
mostra **as categorias reais do projeto**: ele lê o recurso `category_stats` (view
`vw_category_subcategory_stats` do plugin `taxonomy`). Isso tem três consequências:

* Só aparecem categorias que têm **ao menos uma subcategoria ativa**. Categoria vazia não entra.
* O **ícone** de cada card é o campo `icon` da categoria: um nome de ícone do
  [Lucide](https://lucide.dev/icons), cadastrado no painel de categorias.
* O clique leva para `/busca?categoryId=<id>`. O "ver todas" leva para `/busca`.
* Com `categoriesOnlyWithListings: true`, a categoria também precisa de **ao menos um anúncio
  publicado** (`active` e `status = active`). O carrossel cruza com o recurso
  `category_service_stats` (view `vw_category_service_stats`, plugin `services`). Anúncios
  pendentes ou pausados não contam.
* No desktop, setas translúcidas nas bordas fazem a navegação manual. Cada seta some quando o
  trilho encosta naquela beirada.

O `categoriesVariant` escolhe o formato dos cards:

| Variante   | Visual                                                                       | Quando usar                                         |
| ---------- | ---------------------------------------------------------------------------- | --------------------------------------------------- |
| `classic`  | Cards largos com ícone, nome e **contador de subcategorias**.                | Poucas categorias, com destaque para cada uma.      |
| `compact`  | Cards quadrados (96×96), com ícone em círculo e nome, **sem contador**. Rolagem horizontal. | Muitas categorias, visual de app mobile.            |

Link, ícone, contador ou texto de "vazio" diferentes exigem código: passe props ao
`CategoryCarousel` em `src/components/home/category-rail.tsx`. Esse arquivo é *seed*, então pertence
ao projeto.

```json
"home": {
  "showHero": false,
  "categoriesVariant": "compact",
  "categoriesOnlyWithListings": true,
  "showDiscover": true,
  "inkPicker": false,
  "inkLevel": 6
}
```

## `weather`

Widget de clima no cabeçalho, depois da busca: ícone + temperatura da cidade do topo (o nome da
cidade fica no seletor de local, ao lado), com modal de previsão opcional. Requer o plugin `weather`
ativo. Integração com o [Open-Meteo](https://open-meteo.com): grátis e **sem chave de API**. Uma
única chamada traz todas as cidades.

**Sem o bloco `weather`, o widget some** (e o crédito ao Open-Meteo sai do rodapé). Com o bloco
mas sem cidades, `/api/weather` responde `404`.

| Campo           | Tipo     | Padrão                                     | Efeito                                                          |
| --------------- | -------- | ------------------------------------------ | --------------------------------------------------------------- |
| `cities`        | array    | — (**obrigatório**)                        | `[{ "name", "latitude", "longitude" }]`. A primeira aparece primeiro. |
| `timezone`      | string   | `"auto"`                                   | Fuso IANA das datas (ex.: `"America/Cuiaba"`). Define o "hoje" do modal. |
| `apiUrl`        | string   | `https://api.open-meteo.com/v1/forecast`   | Endpoint do provedor.                                           |
| `cacheSeconds`  | number   | `900`                                      | Quanto tempo o servidor guarda a resposta.                      |
| `rotateSeconds` | number   | `5`                                        | Intervalo de troca de cidade no botão do cabeçalho.             |
| `pastDays`      | number   | `1`                                        | Dias antes de hoje exibidos no modal.                           |
| `forecastDays`  | number   | `7`                                        | Dias de previsão exibidos no modal.                             |
| `forecastModal` | boolean  | `true`                                     | `false` desativa o modal: a temperatura vira só informação, sem clique. O starter vem com `false`. |

```json
"weather": {
  "timezone": "America/Cuiaba",
  "cacheSeconds": 900,
  "rotateSeconds": 5,
  "pastDays": 1,
  "forecastDays": 7,
  "forecastModal": false,
  "cities": [
    { "name": "Cuiabá", "latitude": -15.6014, "longitude": -56.0979 },
    { "name": "Várzea Grande", "latitude": -15.6467, "longitude": -56.1325 }
  ]
}
```

## `location`

Seletor de local do cabeçalho (`LocationTrigger`/`LocationModal`) e detecção automática por GPS/IP.
Requer o plugin `location` 1.1.0. As cidades do seletor **não** vêm daqui: são as linhas de
`location_city` com `search_city = true`. Este bloco só define o que fazer com uma cidade detectada
fora dessa lista. Detalhes em [Plugin location](../plugins/location.md).

| Campo             | Tipo                      | Padrão     | Efeito                                                                                          |
| ----------------- | ------------------------- | ---------- | ----------------------------------------------------------------------------------------------- |
| `outsideList`     | `"prompt"` \| `"default"` | `"prompt"` | Cidade detectada (GPS/IP) fora da lista abre o seletor (`prompt`) ou vira `defaultCityIbge`.    |
| `defaultCityIbge` | string (7 dígitos)        | —          | Código IBGE da cidade padrão. Obrigatório com `outsideList: "default"`; precisa estar marcada.  |

```json
"location": {
  "outsideList": "default",
  "defaultCityIbge": "5103403"
}
```

{% hint style="warning" %}
Valor inválido quebra no carregamento das rotas `/api/location/*` com erro claro (`parseLocationConfig`).
{% endhint %}

## `wizards`

Uma entrada por wizard (`wizards.<nome>`), lida com `createWizardFromJson`. O projeto escolhe por
config os **passos**, o **layout**, se a IA aparece e para onde ir ao terminar. Passos novos
continuam sendo código.

| Campo              | Tipo                        | Padrão      | Efeito                                                            |
| ------------------ | --------------------------- | ----------- | ----------------------------------------------------------------- |
| `resource`         | string                      | —           | Recurso (`/api/resources/<resource>`) onde o wizard grava.        |
| `steps`            | string[]                    | —           | Ordem dos passos, por chave do registry. Chave inexistente lança erro. |
| `disable`          | string[]                    | `[]`        | Passos desligados sem tirar da lista.                             |
| `layout`           | `stepper` \| `scroll`       | —           | Um passo por vez com barra de progresso, ou todos numa página.    |
| `lockLayout`       | boolean                     | `true`      | Esconde o botão de alternar o layout.                             |
| `assistant`        | boolean                     | `false`     | Liga o assistente de IA (Naví) no wizard.                         |
| `finishHrefByMode` | `{ create?, review?, … }`   | —           | Para onde redirecionar ao concluir, por modo.                     |

O wizard de serviços (`wizards.servicos`) aceita ainda `stepProfiles` (opções de **local** e
**preço** por grupo ou categoria, tabela de preços, seleção inicial, vínculos com outros anúncios,
e a **validade do anúncio** no topo do passo `dynamic-form`:
`"dynamic-form": { "byGroup": { "eventos": { "expiresAt": "required", "expiresAtLabels": { "label": "Acontece em" } } } }`,
com `byCategory` para obrigar ou dispensar por categoria),
`skipStepsByGroup` (esconder passos para certos grupos), `stepLabels` (nome do passo por grupo ou
categoria) e `creatable` (em quais grupos/categorias o usuário pode **criar**
anúncio: `{ "groups": ["eventos"], "categories": ["bares"] }`; sem a chave, tudo liberado; busca e
detalhe não mudam). A referência completa, com precedência e exemplos, está em
[Wizard](../interface/wizard.md) (seção "Config por projeto").

```json
"wizards": {
  "servicos": {
    "resource": "services",
    "layout": "stepper",
    "lockLayout": true,
    "assistant": false,
    "steps": ["category", "start", "location", "price", "images", "description", "dynamic-form", "moderation"],
    "skipStepsByGroup": { "location": ["noticias"], "price": ["lugares", "eventos"] },
    "stepLabels": { "dynamic-form": { "byGroup": { "eventos": "Detalhes do evento" } } },
    "finishHrefByMode": {
      "create": "/painel/meus-servicos",
      "review": "/painel/administracao/aprovacoes"
    }
  }
}
```

### Vários endereços por serviço

No `stepProfiles.location`, `model: "addresses"` permite N endereços (com um principal) por opção.

| Campo          | Tipo    | Padrão | Efeito                                         |
| -------------- | ------- | ------ | ---------------------------------------------- |
| `model`        | string  | —      | `address`, `addresses` ou `identifier`.        |
| `maxAddresses` | inteiro | `5`    | Só com `addresses`; de 1 a 10.                 |
| `requireZipCode` | booleano | `true` | Só com `address`/`addresses`. `false` deixa o CEP opcional: o endereço fica completo com rua, número e cidade/UF (vindas da busca). Sem CEP, o IBGE da cidade sai pelo nome. |
| `addressFromRef` | texto | — | Só com `addresses`: key de um vínculo único em `refs` (ex.: `local_ref`). Escolher o lugar copia o endereço dele para o do anúncio; com o vínculo preenchido, o endereço vira opcional. |

```json
"stepProfiles": {
  "location": {
    "default": {
      "options": [
        { "value": "no_estabelecimento", "model": "addresses", "maxAddresses": 5 },
        { "value": "no_cliente", "model": "identifier" },
        { "value": "remoto", "model": "identifier" }
      ]
    }
  }
}
```

Endereço só no estabelecimento: `no_estabelecimento` exige ao menos um endereço; `no_cliente` e `remoto` não pedem endereço. Detalhes em [Wizard](../interface/wizard.md).

### Esconder um passo por grupo

`skipStepsByGroup` mapeia a chave do passo para os slugs de grupo em que ele **não** aparece. O
passo sai da navegação e do indicador de progresso; antes de escolher o grupo, ele aparece. Vale
junto com `stepProfiles` do mesmo passo. Passo fora do registry quebra no carregamento.

Ex.: um lugar (shopping, parque) não tem preço, então `"price": ["lugares"]`. Eventos também
ficam sem o passo de preço (`"price": ["lugares", "eventos"]`): os ingressos são do formulário da
categoria. Sem o passo, o
anúncio fica com os padrões do banco (`starting_price = 0`, `price_unit = 'quote'`) e a variant
`lugar` não mostra caixa de preço nem preço no JSON-LD.

### Textos do passo de local por grupo/categoria

O perfil `location` aceita `labels`, que trocam os textos de `messages.wizard.location` só para
aquele perfil. Chaves: `title`, `subtitle`, `why` (cabeçalho), `addressTitle`/`addressHint`
(model `address`) e `addressesTitle`/`addressesHint` (model `addresses`). Chave desconhecida ou
valor que não é texto quebra no carregamento.

Perfil com **uma opção só** não mostra a escolha de formato: a opção já vem selecionada e a tela
vai direto para o endereço. Ex.: um lugar (shopping, parque) não vai até o cliente nem é online,
e o endereço é o próprio conteúdo da página:

```json
"byGroup": {
  "lugares": {
    "options": [{ "value": "no_estabelecimento", "model": "addresses", "maxAddresses": 1 }],
    "labels": {
      "title": "Onde fica?",
      "addressesTitle": "Endereço do lugar",
      "addressesHint": "O endereço aparece na página do lugar, com mapa e rota."
    }
  }
}
```

### Vínculos com outros anúncios no passo de local (`refs`)

O perfil `location` aceita `refs`: seções abaixo do endereço que ligam o anúncio a **outros
anúncios** (ex.: o local de um evento, os pontos de venda de ingresso). Cada seção busca só nos
grupos de `groups` e grava em `services.extras[key]`. Como vive no perfil, vale por grupo ou
categoria e serve para qualquer tipo de anúncio.

| Campo         | Tipo     | Efeito                                                                                   |
| ------------- | -------- | ---------------------------------------------------------------------------------------- |
| `key`         | string   | Chave em `services.extras` (`^[a-z][a-z0-9_]*$`, sem repetir no perfil).                  |
| `label`       | string   | Título da seção.                                                                         |
| `hint`        | string   | Texto de ajuda (opcional).                                                               |
| `groups`      | string[] | Slugs de grupo em que a busca procura (ao menos um). Ex.: `["lugares"]`.                  |
| `multiple`    | boolean  | Lista de itens em vez de um. Padrão `false`.                                              |
| `withLink`    | boolean  | Só com `multiple`: cada item tem também um link (ex.: compra do ingresso naquele ponto).  |
| `placeholder`, `linkLabel`, `addLabel` | string | Textos do campo de busca, do link e do botão de adicionar.             |

Formato gravado: um só → `extras[key] = "<uid>"`; vários → `extras[key] = [{ "nome": "<uid>", "link"?: "…" }]`.
Valores antigos com o código do anúncio (`extras.codigo`, gravado por importadores) continuam
válidos. Se `extras` estiver vazio, o passo preenche a seção com a resposta de mesma chave do
formulário da categoria (dados antigos) e, ao salvar, grava em `extras`.

A página do evento lê `local_ref` ("Onde acontece") e `pontos_de_venda` ("Onde comprar"):

```json
"byGroup": {
  "eventos": {
    "options": [{ "value": "no_estabelecimento", "model": "addresses", "maxAddresses": 1 }],
    "refs": [
      { "key": "local_ref", "label": "Local do evento", "groups": ["lugares"] },
      { "key": "pontos_de_venda", "label": "Onde comprar ingressos", "groups": ["lugares"],
        "multiple": true, "withLink": true, "addLabel": "Adicionar ponto de venda" }
    ]
  }
}
```

### Nome do passo por grupo/categoria (`stepLabels`)

`stepLabels` troca o nome do passo no stepper, por passo, no formato de `stepProfiles`
(`default`, `byGroup`, `byCategory`; categoria → grupo → default). Sem entrada, vale o nome de
`messages.wizard.stepLabels` ou o do registry. Passo fora do registry quebra no carregamento.

```json
"stepLabels": {
  "dynamic-form": {
    "byGroup": { "eventos": "Detalhes do evento", "lugares": "Funcionamento e contato" }
  }
}
```

### Quantidade de fotos (`stepProfiles.images`)

O perfil `images` define `maxImages`: quantas fotos cada anúncio pode ter (inteiro de 1 a 20;
padrão do core: 3). Vale por grupo ou categoria, como os outros perfis.

```json
"stepProfiles": {
  "images": {
    "default": { "maxImages": 4 },
    "byGroup": { "lugares": { "maxImages": 8 } }
  }
}
```

### Validade do anúncio

A validade é a coluna `services.expires_at` do anúncio. Na tela ela fica no topo do passo
`dynamic-form`, configurada em `stepProfiles["dynamic-form"]` com
`"expiresAt": "required" | "optional" | true | false` (ausente = campo oculto), por grupo/categoria, e
`expiresAtLabels` para os textos (nos eventos, "Acontece em"; inclui `timeLabel` e `timeHint` da hora de
término opcional, sem hora vale o fim do dia). O perfil `price` não aceita mais
`expiresAt`. O perfil escolhido substitui o anterior por inteiro:

```json
"stepProfiles": {
  "dynamic-form": {
    "byGroup": {
      "eventos": { "expiresAt": "required", "expiresAtLabels": { "label": "Acontece em" } }
    },
    "byCategory": {
      "feira-livre": { "expiresAt": "optional", "expiresAtLabels": { "label": "Acontece em" } }
    }
  }
}
```

Detalhes (modos, fuso, edição) em [Wizard](../interface/wizard.md). A validade fica em
`services.expires_at`; a busca e o swipe omitem anúncios vencidos.

## `vocabulary`

Como o app chama o **item** que o usuário cria e gerencia (menu do painel, telas *Meus serviços* e
*Aprovações*). É só texto: rotas e banco não mudam. Sem o bloco vale o preset `publicacao`.

```json
"vocabulary": {
  "context": "publicacao",
  "terms": { "item": { "singular": "Anúncio", "plural": "Anúncios", "gender": "m" } },
  "phrases": { "new": "Anunciar" }
}
```

| Chave | Padrão | O que faz |
| ----- | ------ | --------- |
| `context` | `publicacao` | Preset: `publicacao` (Publicação, feminino) ou `servico` (Serviço, masculino). |
| `terms.item` | do preset | Troca o termo. Ao trocar, `gender` (`"m"` \| `"f"`) é obrigatório. |
| `phrases` | derivadas do termo | Sobrescreve uma frase pronta (`new`, `manage`, `mine`…). |

Lista completa de frases e uso no código em [Vocabulário](../interface/vocabulario.md). Config
inválida quebra o boot com erro claro.

## `accountLevels`

Níveis de conta progressivos. A pessoa entra sem burocracia, e cada ação sensível exige um nível
mais alto. Este bloco só define **quais níveis existem, os textos e a ordem**. O que cada nível
**libera** fica no código do projeto (`src/lib/account-levels.ts`), e o que cada requisito
**exige** fica no core. Guia completo: [Níveis de conta](../arquitetura/niveis-de-conta.md).

```json
"accountLevels": {
  "levels": [
    { "key": "conta",      "level": 1, "title": "Conta criada",          "requirement": "authenticated" },
    { "key": "contato",    "level": 2, "title": "Contato verificado",    "requirement": "contact_verified", "href": "/painel/onboarding#contato" },
    { "key": "perfil",     "level": 3, "title": "Perfil completo",       "requirement": "profile_complete", "href": "/painel/minha-conta" },
    { "key": "identidade", "level": 4, "title": "Identidade verificada", "requirement": "identity_verified", "enabled": false }
  ]
}
```

| Campo             | Tipo    | Padrão      | Efeito                                                                              |
| ----------------- | ------- | ----------- | ----------------------------------------------------------------------------------- |
| `key`             | string  | obrigatório | Nome do nível, usado no mapa de capacidades. Minúsculas, única.                     |
| `level`           | inteiro | obrigatório | 1..N, único. Os níveis são sequenciais; 0 é o visitante (implícito).                |
| `title`           | string  | obrigatório | Nome mostrado na escada e no modal "Evolua sua conta".                              |
| `description`     | string  | —           | Texto de apoio abaixo do título.                                                    |
| `onboardingOrder` | inteiro | = `level`   | Ordem na tela `/painel/onboarding`.                                                 |
| `profileOrder`    | inteiro | = `level`   | Ordem no resumo da conta (`<AccountLevelsPanel order="profile" />`).                |
| `requirement`     | string  | obrigatório | `authenticated`, `contact_verified` (os contatos de `contactVerification`; com `mode: "any"`, email **ou** celular verificado), `profile_complete` (nome, foto, documento válido quando exigido, CEP — salvo `profile.zipCode: false` —, estado e cidade) ou `identity_verified`. |
| `enabled`         | boolean | `true`      | `false` deixa o nível como "em breve": ele aparece, mas ninguém alcança.            |
| `href`            | string  | —           | Destino do botão "Completar".                                                       |

Para mudar **o que cada nível libera**, edite o mapa `CAPABILITIES` em `src/lib/account-levels.ts`
(ação → `key` do nível mínimo). Uma ação fora do mapa exige só estar logado.

{% hint style="warning" %}
Uma config inválida (key repetida, requisito desconhecido, bloco vazio) ou uma capacidade que
aponta para uma `key` inexistente **quebra o boot**, com uma mensagem dizendo o campo errado. É de
propósito: regra de acesso quebrada não pode passar despercebida.
{% endhint %}

## `otp`

Login por telefone com código de uso único. Guia completo, incluindo como plugar WhatsApp ou SMS:
[Login com Google e telefone](login-social-telefone.md).

```json
"otp": { "providers": ["log"], "codeLength": 6, "ttlSec": 300, "cooldownSec": 60, "dailyLimit": 10, "maxAttempts": 5 }
```

| Campo         | Tipo     | Padrão           | Efeito                                                                  |
| ------------- | -------- | ---------------- | ----------------------------------------------------------------------- |
| `enabled`     | boolean  | `true`           | `false` desliga o login por telefone mesmo com provedor configurado. |
| `providers`   | string[] | `[]` (desligado) | Cadeia de envio, em ordem de fallback. `log` só imprime o código no log do servidor e é ignorado em produção. `twilio-whatsapp` / `twilio-sms` entram só com as variáveis `TWILIO_*` preenchidas — ver [Canais de celular](../servicos/canais-celular.md). |
| `codeLength`  | inteiro  | `6`              | Dígitos do código (4–8).                                                |
| `ttlSec`      | inteiro  | `300`            | Validade do código, em segundos (60–1800).                              |
| `cooldownSec` | inteiro  | `60`             | Intervalo mínimo entre pedidos para o mesmo número.                     |
| `dailyLimit`  | inteiro  | `10`             | Máximo de códigos por número em 24h.                                    |
| `maxAttempts` | inteiro  | `5`              | Tentativas erradas antes de o código ser queimado.                      |
| `locale`      | string   | `"pt-BR"`        | Repassado ao provedor, para ele escolher o template.                    |

{% hint style="info" %}
Sem o bloco, ou sem nenhum provedor utilizável no ambiente, o botão "Entrar com telefone" não
aparece e `/api/auth/otp/*` responde 404. O login com Google não usa este arquivo: ele é ligado
pelas envs `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` (ver
[Login com Google e telefone](login-social-telefone.md)).
{% endhint %}

## Adicionando uma chave nova

Se uma feature do core ou do app precisa ser configurável por projeto:

1. Leia a chave onde ela é usada (`import cfg from '@/../kizuna.config.json'`), **sempre com um
   padrão** para quando ela não existir. Projetos antigos não têm a chave.
2. Valide valores fechados (ex.: `variant === 'compact' ? 'compact' : 'classic'`) em vez de
   repassar o valor cru.
3. Adicione a chave com `_comment` em `starter/kizuna.config.json`.
4. Documente o campo nesta página (tabela do bloco + exemplo).
