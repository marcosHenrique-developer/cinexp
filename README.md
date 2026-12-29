# Cinex API

Backend do **Cinex**, uma rede social de filmes com recomendação por redes neurais.
O app mobile (Expo) fica em outro repositório (`../cinex`) e consome esta API.

## Arquitetura

```
apps/
  api/        NestJS 12 (adapter Fastify) + Zod: auth (Supabase JWT), filmes, favoritos, notas,
              recomendações. Swagger em /docs, OpenAPI em /docs-json
  worker/     CLI: import do MovieLens, sync do TMDB, notas do IMDb e TREINO da rede neural
packages/
  db/         Drizzle ORM + PostgreSQL + pgvector (schema, migrations, buscas vetoriais)
  ml/         Two-Tower em TF.js, features, métricas. A parte "leve" (sem TF.js) é usada pela API
  catalog/    Cliente TMDB + gravação de filmes (compartilhado por api e worker)
```

### Como a recomendação funciona

```
MovieLens (notas reais de milhares de pessoas)  ┐
Cinex (favoritos + notas ≥ 4 dos seus usuários) ┴─► worker: treina a Two-Tower (TF.js)
                                                      │  avalia vs. "mais populares" (HitRate@10, NDCG@10)
                                                      │  só publica se for melhor
                                                      ▼
                     pgvector: movie_embeddings + user_embeddings + pesos da torre do usuário
                                                      ▼
  API: favoritou algo? -> calcula o vetor do usuário na hora (JS puro) -> vizinhos mais próximos
       /recommendations      filmes perto do seu vetor
       /users/similar        pessoas perto do seu vetor
       /movies/:id/similar   filmes perto do vetor do filme
```

**Two-Tower:** a *torre do filme* transforma (id + gêneros + ano + nota IMDb/TMDB) num vetor
de 64 números; a *torre do usuário* transforma a média dos vetores dos filmes que ele curtiu
num vetor do mesmo espaço. Produto escalar alto = afinidade. Detalhes em
`packages/ml/src/train/two-tower.ts`.

Filmes novos (que ninguém avaliou) ganham vetor só pelo conteúdo, e usuários novos ganham vetor
assim que favoritam o primeiro filme, sem esperar novo treino.

## Rodando tudo com Docker

```bash
cp .env.example .env              # preencha TMDB_ACCESS_TOKEN e SUPABASE_URL
# baixe ml-32m.zip de https://grouplens.org/datasets/movielens/ e descompacte em data/ml-32m (os CSVs ficam em data/ml-32m/ml-32m)
docker compose up -d --build      # banco + migrations + API (:3333) + worker agendado
docker exec cinex_worker pnpm --filter @cinex/worker cli movielens:import --dataset data/ml-32m/ml-32m
docker exec cinex_worker pnpm --filter @cinex/worker cli daily     # catálogo + treino agora, sem esperar a meia-noite
docker logs -f cinex_worker                                         # acompanha o agendador
```

### Treino diário

O container `worker` roda `schedule` no fuso `CRON_TIMEZONE`. Todo dia às 04:00 (`CATALOG_CRON`) atualiza o catálogo. Segunda, quarta e sexta à meia-noite (`TRAIN_CRON`) atualiza o catálogo de novo e treina.

1. TMDB: **lançamentos** (em cartaz + mais populares dos últimos 2 anos) e populares
2. TMDB: enriquecimento de até 300 filmes (sinopse, pôster, imdbId). A fila começa pelos lançamentos, depois os filmes que o modelo conhece
3. IMDb: notas oficiais do dia (já inclui os lançamentos recém-enriquecidos)
4. **Treino** (só na madrugada de segunda, quarta e sexta) da Two-Tower com MovieLens + interações do Cinex -> publica se, entre filmes do mesmo clima, bater a lista dos mais populares daquele clima

Lançamentos e clássicos são prioridade no Cinex:
- **Todo filme com gênero ganha vetor**: quem o modelo não conhece recebe um vetor só pelo conteúdo (gêneros, ano, nota), então o lançamento aparece nas recomendações já no primeiro treino.
- **2 curtidas de usuários diferentes do Cinex** bastam pra o filme ganhar vetor próprio (`--min-app-item`). Filmes antigos seguem com o mínimo de 5 (`--min-item`).
- **Bônus de novidade na API**: a similaridade ganha até +0.04 (meia-vida de 2 anos). Um lançamento parecido passa na frente de um clássico um pouco mais parecido.
- **Bônus de clássico na API**: filme com 25+ anos e nota IMDb (ou TMDB) a partir de 7.5 ganha até +0.04 (cheio na nota 8.5). Lançamentos e clássicos aclamados sobem; filmes do meio competem só pela similaridade.

Falha no TMDB/IMDb não impede o treino; se uma rotina ainda estiver rodando no horário seguinte, o disparo é pulado.
Cada execução fica registrada na tabela `model_runs` (parâmetros, métricas, curva de perda).

## Rodando localmente (sem Docker pra api/worker)

Requisitos: Node 22+, pnpm, Docker.

```bash
pnpm install
cp .env.example .env          # preencha TMDB_ACCESS_TOKEN (ou TMDB_API_KEY)
pnpm db:up                    # Postgres + pgvector na porta 5433
pnpm db:migrate

# Dados
# 1) Baixe ml-32m.zip em https://grouplens.org/datasets/movielens/ e descompacte em data/ml-32m
pnpm worker movielens:import --dataset data/ml-32m/ml-32m
pnpm worker tmdb:recent --pages 5        # lançamentos: em cartaz + últimos 2 anos
pnpm worker tmdb:popular --pages 5       # catálogo atual com pôster/sinopse
pnpm worker tmdb:enrich --limit 300      # fila: lançamentos, depois filmes com vetor, depois o resto
pnpm worker imdb:ratings                 # notas oficiais do IMDb (baixa o arquivo do dia)

# Treino (sem flags, lê do .env: MOVIELENS_DATASET, TRAIN_SINCE=2010, TRAIN_MAX_USERS=30000,
# TRAIN_MAX_EXAMPLES=500000, TRAIN_EPOCHS=10, TRAIN_BACKEND=wasm)
pnpm worker train
# o mesmo, explícito:
pnpm worker train --dataset data/ml-32m/ml-32m --since 2010 --max-users 30000 --max-examples 500000 --epochs 10 --backend wasm

pnpm dev                                 # API em http://localhost:3333/docs
```

### Testando sem o app (modo dev)

Com `AUTH_DEV_MODE=true` (ignorado em produção) qualquer UUID vira um usuário:

```bash
U=11111111-1111-1111-1111-111111111111
curl "localhost:3333/movies/search?q=matrix"                          # descubra o id local do filme
curl -X PUT  localhost:3333/me/favorites/<id>  -H "x-dev-user-id: $U"
curl -X PUT  localhost:3333/me/ratings/<id>    -H "x-dev-user-id: $U" -H "content-type: application/json" -d '{"score":5}'
curl         localhost:3333/recommendations    -H "x-dev-user-id: $U"
```

### No app (Expo)

1. Login com `@supabase/supabase-js` no app.
2. Toda chamada à API leva `Authorization: Bearer <session.access_token>`.
3. Tipos: `pnpm --filter @cinex/api openapi` gera `openapi.json`; no app,
   `npx openapi-typescript ../cinex-api/openapi.json -o src/api/schema.d.ts`.

## NestJS: convenções deste projeto

- **Injeção explícita:** a API roda com `tsx` (esbuild), que não emite `emitDecoratorMetadata`.
  Por isso todo construtor usa `@Inject(Classe)` ou `@Inject(TOKEN)` (veja `src/tokens.ts`).
- **Validação com Zod nativa do Nest 12:** `@Body({ schema })`, `@Query({ schema })`, `@Param('id', { schema })`
  + `StandardSchemaValidationPipe` global. A documentação usa os helpers de `src/openapi.ts`
  (`@ApiZodOk`, `@ApiZodQuery`, `@ApiZodBody`), pelo mesmo motivo do item acima.
- **Auth:** `AuthGuard` global identifica o usuário em toda requisição; `@Authenticated()` exige login e
  `@CurrentUser()` injeta o usuário.

## Supabase

- **Auth:** a API valida o JWT pelo JWKS do projeto (`SUPABASE_URL`). Nenhum segredo do Supabase fica aqui.
- **Banco:** use a string de conexão **direta** (5432) em `DATABASE_URL`. Se usar o pooler em modo
  transaction (6543), marque `DATABASE_POOLER=true`.
- **Segurança:** a migration `0002_lock_down_rls` liga o RLS sem policies em todas as tabelas. Assim a
  API REST automática do Supabase (chave `anon`) não enxerga nada; só este backend acessa os dados.

## Treino mais rápido

Por padrão o treino usa o backend **WASM** do TF.js (roda em qualquer SO, ~18x mais rápido que o JS puro).
O ml-32m inteiro tem 32 milhões de notas: por isso os limites acima (desde 2010, 30 mil usuários, 500 mil exemplos por época). O backend nativo é ainda mais rápido, mas no Windows exige compilar; use WSL/Linux:

```bash
pnpm --filter @cinex/worker add @tensorflow/tfjs-node
pnpm worker train --backend node        # mesmos limites do .env; dá pra subir TRAIN_MAX_USERS
```

## Testes

```bash
pnpm test        # inclui um teste em que a rede precisa descobrir "tribos" de gosto e bater o baseline
pnpm typecheck
```

## Licenças e atribuições dos dados

- **TMDB:** "This product uses the TMDB API but is not endorsed or certified by TMDB." Mostre o logo do TMDB no app.
- **MovieLens:** F. Maxwell Harper and Joseph A. Konstan. 2015. *The MovieLens Datasets: History and Context.*
  ACM TiiS 5, 4: 19:1–19:19. https://doi.org/10.1145/2827872. Uso em pesquisa/estudo; uso comercial exige autorização.
- **IMDb:** datasets oficiais para uso pessoal e não comercial.

Se o projeto virar produto com receita, as três fontes exigem licença ou substituição.
