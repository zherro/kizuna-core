# CLI do kizuna (`kizuna-core/cli`)

O `kizuna-core` não é só uma biblioteca consumida por path alias — ele carrega a **casca base**
de um app Next.js (`template/`) e um **CLI Node** que a materializa num projeto, mantém projeto ↔
core alinhados e aplica o schema do banco.

Zero dependências: só builtins `node:*`, ESM (`.mjs`), Node ≥ 20.

## Invocação

```bash
node kizuna-core/cli <cmd> [opções]     # sempre funciona (o core é submódulo de todo projeto)
npm run kizuna -- <cmd> [opções]        # atalho; o script vem do package.kizuna.json
```

O CLI resolve `coreDir` a partir do próprio `import.meta.url` e `projectDir` a partir do `cwd`
(ou `--project <dir>`), então funciona com o submódulo aninhado sem configuração.

### Opções globais

| Flag              | Efeito                                                                       |
| ----------------- | ---------------------------------------------------------------------------- |
| `--project <dir>` | raiz do projeto (padrão: `cwd`)                                              |
| `--yes`           | responde "sim" a toda confirmação; `choose` pega a 1ª opção                  |
| `--no-input`      | falha em vez de perguntar (útil em CI)                                       |
| `--db-url <url>`  | URL do Postgres para `install` / `db` / `update` (senão usa `$DATABASE_URL`) |
| `--skip-db`       | `install` / `plugin add` / `update` não tocam o banco                        |
| `--no-pull`       | `update` não roda `git pull` no submódulo antes de aplicar                   |
| `--force`         | `sync` roda mesmo com o submódulo em `main`/`master`/HEAD destacado          |
| `--help`          | ajuda                                                                        |

## Comandos

| Comando             | Propósito                                                                                                                                                                                                                                                                                       | Direção        | Flags principais                               |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ---------------------------------------------- |
| `install`           | 1ª vez num projeto. Cria `kizuna.plugins.json` (interativo se faltar) → valida manifests (um dono por path) → materializa `template/` (managed + seed) → faz merge do `package.json` → roda `scripts/install.sh` (SQL core + plugins) → escreve `kizuna.lock` → pergunta "`npm install` agora?" | core → projeto | `--db-url`, `--skip-db`, `--yes`, `--no-input` |
| `update`            | `git -C kizuna-core pull` (read-only no submódulo) → aplica pra frente: migrations novas (core + plugins ativos, da `migrations`+1 em diante) + fast-forward / 3-way dos managed → regrava `kizuna.lock`                                                                                        | core → projeto | `--no-pull`, `--db-url`, `--skip-db`           |
| `sync`              | **Dev only.** Diff dos managed do projeto contra `template/` → empurra as mudanças escolhidas para `kizuna-core/template/` (ou `plugins/<n>/shell/`) → você commita/push no submódulo. Não toca o `kizuna.lock` do projeto — o `update` seguinte reconcilia.                                    | projeto → core | `--force`                                      |
| `plugin add <nome>` | Habilita em `kizuna.plugins.json` → valida conflito de path (aborta ANTES de persistir) → materializa só `plugins/<nome>/shell/` → aplica as migrations do plugin → atualiza `kizuna.lock`                                                                                                      | core → projeto | `--db-url`, `--skip-db`                        |
| `plugin list`       | Ativos (do `kizuna.plugins.json`) vs disponíveis (subdirs de `plugins/` com ao menos um `NNNN_*.sql`)                                                                                                                                                                                           | —              | —                                              |
| `lock`              | Marca o estado atual do submódulo como "visto": atualiza `version`/`sha`/`syncedAt` e as contagens de migration, **sem** aplicar nada nem mexer nos hashes. Silencia o warn de um bump irrelevante.                                                                                             | —              | `--yes`                                        |
| `check`             | O que o `predev` chama. Imprime o banner de divergência lock ↔ submódulo. **Sempre sai com código 0** — nunca bloqueia `npm run dev`.                                                                                                                                                           | —              | `--verbose`                                    |
| `adopt`             | Gera o `kizuna.lock` de um projeto que **já** tem a casca (retrofit). Assume que cada managed presente está sincronizado com o core; não copia nada. Deps do `package.kizuna.json` que o projeto já tem com valor idêntico entram em `ownedKeys`.                                               | —              | —                                              |
| `db install`        | Aplica (driver pg, sem psql) o SQL do core + de todos os plugins ativos, em ordem, e grava as contagens no `kizuna.lock`. Instalador do zero, não histórico de migração.                                                                                                                                               | —              | `--db-url`                                     |
| `db run <arq.sql>`  | Aplica `.sql` avulsos do projeto, em ordem (ex.: `db run db/reseed.sql`). Para no primeiro erro, mostrando arquivo e linha. | — | `--db-url` |
| `db migrate`        | Aplica só as migrations pendentes por plugin (+ core) a partir das contagens no `kizuna.lock`, e regrava as contagens.                                                                                                                                                                          | —              | `--db-url`                                     |
| `token service`     | Imprime o JWT do papel `service_role` assinado com `PGRST_JWT_SECRET` (env ou `.env`). Opcional: o app já assina um token curto sozinho; só use se precisar de um token fixo em `POSTGREST_SERVICE_TOKEN` — só servidor. Ver [Auth](../arquitetura/auth.md), "Token de serviço".                                                                                               | —              | —                                              |

### Wiring no `package.json` do projeto (vem do `package.kizuna.json` pelo merge)

```json
"scripts": {
  "kizuna": "node kizuna-core/cli",
  "predev": "node kizuna-core/cli check",
  "dev":    "next dev"
}
```

## `kizuna.lock`

Commitado na raiz do projeto. Gerado por `install`/`adopt`, mantido por `update`/`lock`/`plugin add`/`db migrate`.
Shape real (ver `cli/lib/lockfile.mjs` → `emptyLock()`):

```json
{
  "lockVersion": 1,
  "kizunaCore": { "version": "0.5.0", "sha": "c3bdfb2…", "syncedAt": "2026-09-06T12:00:00Z" },
  "template": {
    "version": "0.5.0",
    "files": {
      "app/proxy.ts": "sha256:…",
      "app/api/resources/[resource]/route.ts": "sha256:…"
    }
  },
  "plugins": {
    "agenda": { "migrations": 2, "shellFiles": { "app/api/agenda/ufs/route.ts": "sha256:…" } },
    "storage": { "migrations": 1, "shellFiles": { "app/api/storage/files/route.ts": "sha256:…" } },
    "core": { "migrations": 25 }
  },
  "packageJson": {
    "ownedKeys": {
      "dependencies": { "jsonwebtoken": "^9.0.3" },
      "devDependencies": {},
      "scripts": { "kizuna": "node kizuna-core/cli", "predev": "node kizuna-core/cli check" }
    }
  }
}
```

Campo a campo:

| Campo                                                          | O que dirige                                                                                                                                                                                                                                                                                        |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lockVersion`                                                  | versão do schema do próprio lock (hoje `1`).                                                                                                                                                                                                                                                        |
| `kizunaCore.version`                                           | comparado a `kizuna-core/VERSION`: se diferente → o `check` mostra o banner (sinal humano do gate).                                                                                                                                                                                                 |
| `kizunaCore.sha`                                               | ponto de partida do `git -C kizuna-core log <sha>..HEAD --oneline` que compõe o "Mudanças:" do banner.                                                                                                                                                                                              |
| `kizunaCore.syncedAt`                                          | ISO timestamp do último `install`/`update`/`lock`. Informativo.                                                                                                                                                                                                                                     |
| `template.version`                                             | versão do core na última materialização do template; comparada à viva para o banner.                                                                                                                                                                                                                |
| `template.files["<path>"]`                                     | hash `sha256:` (EOL normalizado CRLF→LF) do managed **como o projeto o tem**. Entra no `classify(live, locked, current)`: `current === locked` → fast-forward seguro; senão → conflito 3-way.                                                                                                       |
| `plugins.<n>.shellFiles["<path>"]`                             | idem para os managed do shell de cada plugin.                                                                                                                                                                                                                                                       |
| `plugins.<n>.migrations`                                       | quantos arquivos `plugins/<n>/NNNN_*.sql` já foram aplicados; `update`/`db migrate` rodam de `N`+1 em diante.                                                                                                                                                                                       |
| `plugins.core.migrations`                                      | idem para `sql/*.sql` do core.                                                                                                                                                                                                                                                                      |
| `packageJson.ownedKeys.{dependencies,devDependencies,scripts}` | `Record<string,string>` — proveniência do merge. O que o core escreveu da última vez. No merge seguinte: se o valor atual do projeto == `ownedKeys` (core controlava) → atualiza; se difere (usuário mexeu) → mantém o do usuário e registra conflito. Nunca remove chave que o core não contribui. |

## Estratégias `managed` / `seed` / `install` / `merge`

Cada path da casca é classificado em `template/kizuna.manifest.json` (e nos
`plugins/<n>/shell/manifest.json`):

- **`managed`** — o core é o dono. `update` reaplica. Editar no projeto gera conflito no próximo
  `update`; a forma certa de mudar um managed é `sync` (empurra pro `template/`) + commit no submódulo.
- **`seed`** — casca configurável (`app/layout.tsx`, `app/globals.css`, componentes da home,
  `tsconfig.json`, `next.config.ts`, `.gitignore`, etc.). O `kizuna.lock` guarda em
  `template.seeds` o hash da versão do template gravada no projeto:
  - **não customizado** (arquivo ainda com esse hash): `update` aplica a versão nova sozinho;
  - **customizado**: não é tocado e aparece **no fim** da saída do `update` como customizado.
    Só `update --reseed "<path>"` (explícito) ou `install --force` sobrescrevem — `--reseed all`
    **não** atropela customizados.
  Seed sem hash no lock (projeto anterior a esse controle) e diferente do template conta como
  customizado; se for igual, o hash é registrado e ele passa a seguir o template.
  A ideia é customizar cada vez menos: o que for genérico vai para o core, e o seed volta a ser
  igual ao template e a seguir o core sozinho.
- **`install`** — copiado **só** quando o arquivo não existe no projeto (`install` ou `update`).
  **Nunca** é sobrescrito: nem por `--reseed all`, nem por `--reseed "<path>"`, nem por
  `install --force`, e não aparece na lista de drift do `update`. Para imagens/artes e páginas de
  conteúdo que o projeto customiza (sobre, termos, privacidade, artes do login). "Existe" é
  checado pelo **nome sem extensão** no mesmo diretório: se o projeto tem `src/app/icon.png`, o
  `icon.svg` do template não é copiado (no Next os dois juntos conflitam). Para receber a
  versão nova do core, apague o arquivo e rode `update`. `sync` não empurra arquivos `install`
  (nem `seed`) de volta pro core — só `managed`; e eles não têm hash no `kizuna.lock`, então
  `check`/`lock`/`adopt` os ignoram.
- **`merge`** — só `package.json`, contra `template/package.kizuna.json`, campo a campo em
  `dependencies`/`devDependencies`/`scripts` pela lógica de `ownedKeys` acima.

### Algoritmo 3-way dos `managed` (`cli/lib/diff3.mjs` → `classify`)

`classify(liveHash, lockedHash, currentHash)`:

| Condição                                       | Resultado      | Ação                                             |
| ---------------------------------------------- | -------------- | ------------------------------------------------ |
| `live === locked`                              | `noop`         | core não mudou desde o lock — nada a fazer       |
| `current == null` (arquivo ausente no projeto) | `fast-forward` | copia `template/` → projeto                      |
| `current === locked`                           | `fast-forward` | projeto não editou — copia a versão nova do core |
| todos diferem                                  | `conflict`     | pergunta (`sobrescreve` / `mantém` / `ver diff`) |

Um conflito que o usuário opta por **manter** não avança o lock: `update` restaura o hash anterior
para aquele path, então o conflito reaparece no próximo `update` até ser resolvido.

## Regra de bump do `VERSION`

`kizuna-core/VERSION` é uma string semver única (hoje `0.5.0`). Suba **só** numa mudança
relevante para quem consome o core:

- uma mudança em `template/` (casca base) ou num `plugins/<n>/shell/`;
- uma migration nova de plugin ou do core (`sql/`, `plugins/<n>/NNNN_*.sql`);
- uma mudança de API pública (`src/` exportado por `@kizuna/core/*`).

Refator interno que não muda nada disso **não** bumpa. Não existe `CHANGELOG` separado:
`git -C kizuna-core log <lock.sha>..HEAD --oneline` é o changelog, e é o que o banner do `check`
mostra. `major`/`minor`/`patch` seguem semver normal (breaking / feature / fix na superfície do
consumidor).

## Fluxo — projeto novo

```bash
# pré-requisitos: Node >= 20, Git e Docker Desktop rodando
mkdir meu-app && cd meu-app && git init
git submodule add -b develop https://github.com/zherro/kizuna-core.git kizuna-core
cp kizuna-core/starter/kizuna.plugins.json kizuna-core/starter/kizuna.config.json kizuna-core/starter/.env.example .

node kizuna-core/cli install --yes              # casca + Dockerfile + docker-compose.db.yml + npm install
cp .env.example .env                            # PGRST_JWT_SECRET (gerar abaixo) + trocar a senha nos 2 lugares
#   gerar o secret: node -e "console.log(require('crypto').randomBytes(36).toString('base64url'))"
docker compose -f docker-compose.db.yml up -d --wait   # Postgres :5432 + PostgREST :3001 (portas: DB_PORT/PGRST_PORT)
node kizuna-core/cli db install                 # schema core + plugins (lê DATABASE_URL do .env). Só em banco VAZIO.

npm run dev                                     # http://localhost:3000/registre-se → 1º usuário vira root
node kizuna-core/cli db run kizuna-core/plugins/pages/0002_pages_seed.sql   # páginas sobre/termos sob o root
node kizuna-core/cli token service              # opcional → POSTGREST_SERVICE_TOKEN no .env (só servidor)
```

O token de serviço é opcional, exceto para o plugin `analytics`: sem `POSTGREST_SERVICE_TOKEN` as métricas não são gravadas ([Analytics](../plugins/analytics.md)).

## Fluxo — sync bidirecional

- **Melhorou algo no projeto** que devia estar no core: `kizuna sync` (o submódulo precisa estar
  num branch de trabalho, não `main`) → escolhe os arquivos → `cd kizuna-core && git add -A &&
git commit && git push`. Bumpa o `VERSION` se a mudança for relevante (ver acima).
- **Melhorou o core** (você ou outro projeto): `git -C kizuna-core pull` + `kizuna update` no
  projeto → revisa fast-forward / conflitos → o `kizuna.lock` avança.

## Conhecido / backlog Fase A — back-references `@/` em `kizuna-core/src/`

Cinco back-references ainda importam do espaço do **projeto consumidor** via `@/`. Um projeto só
precisa satisfazê-las **se importar aquele módulo específico do core** — e as quatro primeiras já
vêm resolvidas num projeto novo, porque o template as semeia:

| Back-reference                         | Quem no core usa                                        | Nota                                                                       |
| -------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------- |
| `@/i18n/messages`                      | `AppPreferencesProvider`, step de moderação do wizard   | **semeado pelo template** (`src/i18n/messages.ts`, seed)                   |
| `@/lib/server/resources`               | `postgrest-crud` (rotas `resources`), `list-block`      | **semeado pelo template** (`src/lib/server/resources.ts`, seed)            |
| `@/lib/server/app-preferences-config`  | `system-config-screen`                                  | **semeado pelo template** (seed)                                           |
| `@/lib/server/user-data-fields-config` | `system-config-screen`                                  | **semeado pelo template** (seed)                                           |
| `@/types/chat`                         | `chat-better-soft` (componentes de chat)                | não vem no template; só quem usa o plugin de mensageria precisa criar      |

Desacoplar essas refs continua no backlog da Fase A (spec
`docs/superpowers/specs/2026-09-04-kizuna-starter-setup-design.md`).

## Limitações conhecidas

- **`update` não conta merges.** As linhas "N aplicado(s), M sem mudança" cobrem só os managed;
  um merge de `package.json` que de fato mudou deps não aparece na contagem (o merge acontece, só
  não é reportado).
- **Seed customizado não recebe correções do core.** Seed não customizado já segue o template
  sozinho; um customizado precisa de merge manual (ou `--reseed "<path>"`, perdendo a customização).
- **`check` "nunca falha" só é garantido em `kizuna check` puro.** O special-case que engole
  qualquer erro interno keia em `process.argv[2]`, então `kizuna --project X check` não seria
  reconhecido como `check`. O `predev` usa `kizuna check` puro, então segura na prática.
- **`tsc --noEmit` na raiz do core quebra.** `kizuna-core/tsconfig.json` tem um TS5070
  pré-existente (`resolveJsonModule` sem `moduleResolution`); um `tsc --noEmit` bare no root do
  core aborta na validação de config. Não afeta os projetos consumidores (o `template/tsconfig.json`
  exclui `kizuna-core/` do type-check — é dependência, não fonte do app). Follow-up fora desta entrega.
