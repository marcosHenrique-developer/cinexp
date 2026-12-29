import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createDb, loadEnv, REPO_ROOT } from '@cinex/db';
import type { BackendName } from '@cinex/ml/train';
import { Cron } from 'croner';
import {
  catalogPipeline,
  dailyPipeline,
  imdbRatingsJob,
  movieLensImportJob,
  tmdbEnrichJob,
  tmdbPopularJob,
  tmdbRecentJob,
  tmdbCastJob,
  tmdbSeriesJob,
  trainJob,
  type DailyOptions,
} from './jobs';

const HELP = `
Cinex worker — uso: pnpm worker <comando> [opções]

  movielens:import [--dataset data/ml-32m/ml-32m]
      Cria os filmes do MovieLens no catálogo (ids, título, gêneros).

  tmdb:popular [--pages 5]
      Traz os filmes populares do TMDB (com pôster, sinopse e nota TMDB).

  tmdb:recent [--pages 5]
      Traz os lançamentos: em cartaz + mais populares dos últimos 2 anos.

  tmdb:series [--pages 5]
      Traz séries populares, mais bem avaliadas, no ar e estreando hoje.

  tmdb:cast [--limit 80]
      Grava os protagonistas dos filmes que ainda não têm elenco.

  tmdb:enrich [--limit 300]
      Completa com o TMDB os filmes pendentes (lançamentos primeiro, depois os que o modelo conhece).

  imdb:ratings [--file title.ratings.tsv.gz] [--min-votes 50]
      Importa as notas oficiais do IMDb (baixa o arquivo do dia se --file não for passado).

  train [--dataset data/ml-32m/ml-32m] [--epochs 10] [--batch 256] [--min-item 5] [--min-user 5] [--min-app-item 2]
        [--since 2010] [--max-users 30000] [--max-examples 500000] [--backend wasm|node|cpu] [--force]
      Treina a Two-Tower, avalia contra o baseline e publica os vetores no pgvector.
      Sem flag, usa o .env: MOVIELENS_DATASET, TRAIN_SINCE, TRAIN_MAX_USERS, TRAIN_MAX_EXAMPLES, TRAIN_EPOCHS, TRAIN_BACKEND.

  daily [mesmas opções do train] [--pages 5] [--limit 300]
      Rotina completa uma vez: TMDB lançamentos/populares -> enriquecimento -> notas IMDb -> treino.

  schedule [--cron "0 0 * * 1,3,5"] [--run-now]
      Processo contínuo. Catálogo todo dia às 04:00 (CATALOG_CRON).
      Treino segunda, quarta e sexta à meia-noite (TRAIN_CRON), fuso CRON_TIMEZONE ou America/Sao_Paulo.
      --run-now dispara o treino agora (catálogo + rede). --cron troca só o horário do treino.
`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    dataset: { type: 'string' },
    pages: { type: 'string', default: '5' },
    limit: { type: 'string', default: '300' },
    file: { type: 'string' },
    'min-votes': { type: 'string', default: '50' },
    epochs: { type: 'string' },
    batch: { type: 'string', default: '256' },
    'min-item': { type: 'string', default: '5' },
    'min-user': { type: 'string', default: '5' },
    'min-app-item': { type: 'string', default: '2' },
    since: { type: 'string' },
    'max-users': { type: 'string' },
    'max-examples': { type: 'string' },
    backend: { type: 'string' },
    force: { type: 'boolean', default: false },
    cron: { type: 'string' },
    'run-now': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h' },
  },
});

const command = positionals[0];
if (!command || values.help) {
  console.log(HELP);
  process.exit(0);
}

loadEnv();
const datasetArg = values.dataset ?? process.env.MOVIELENS_DATASET;
const datasetDir = datasetArg ? resolve(REPO_ROOT, datasetArg) : undefined;
const log = (msg: string) => console.log(`[${new Date().toISOString()}] ${msg}`);

// Flag da CLI > variável de ambiente > padrão. Os limites existem pra o ml-32m inteiro não rodar no WASM.
const num = (flag: string | undefined, envName: string) => {
  const raw = flag ?? process.env[envName];
  return raw ? Number(raw) : undefined;
};

const trainOptions = {
  epochs: Number(values.epochs ?? process.env.TRAIN_EPOCHS ?? 10),
  batchSize: Number(values.batch),
  minItemInteractions: Number(values['min-item']),
  minUserInteractions: Number(values['min-user']),
  minAppItemInteractions: Number(values['min-app-item']),
  ratingFilter: {
    minRating: 4,
    sinceYear: num(values.since, 'TRAIN_SINCE'),
    maxUsers: num(values['max-users'], 'TRAIN_MAX_USERS'),
  },
  maxExamplesPerEpoch: num(values['max-examples'], 'TRAIN_MAX_EXAMPLES'),
  force: values.force,
  backend: (values.backend ?? process.env.TRAIN_BACKEND ?? 'wasm') as BackendName,
};

const dailyOptions = (): DailyOptions => ({
  datasetDir,
  tmdbPages: Number(values.pages),
  enrichLimit: Number(values.limit),
  imdbMinVotes: Number(values['min-votes']),
  train: trainOptions,
  log,
});

const { db, client } = createDb();
const started = performance.now();

if (command === 'schedule') {
  // Processo de longa duração: não fecha o banco; encerra com Ctrl+C / SIGTERM.
  const timezone = process.env.CRON_TIMEZONE ?? 'America/Sao_Paulo';
  const catalogPattern = process.env.CATALOG_CRON ?? '0 4 * * *';
  const trainPattern = values.cron ?? process.env.TRAIN_CRON ?? '0 0 * * 1,3,5';
  let busy = false;

  const run = async (name: string, fn: () => Promise<unknown>) => {
    if (busy) {
      log(`${name} pulado: a outra rotina ainda está rodando`);
      return;
    }
    busy = true;
    const startedAt = performance.now();
    try {
      log(`Iniciando ${name}`);
      await fn();
      log(`${name} concluído em ${((performance.now() - startedAt) / 1000).toFixed(0)}s`);
    } catch (err) {
      log(`${name} falhou: ${(err as Error).message}`);
    } finally {
      busy = false;
    }
  };

  const catalogJob = new Cron(
    catalogPattern,
    { name: 'catalog', timezone, protect: true },
    () => run('catálogo', () => catalogPipeline(db, dailyOptions())),
  );
  const trainJobCron = new Cron(
    trainPattern,
    { name: 'train', timezone, protect: true },
    () => run('treino', () => dailyPipeline(db, dailyOptions())),
  );
  log(`Catálogo "${catalogPattern}" (${timezone}). Próxima: ${catalogJob.nextRun()?.toISOString()}`);
  log(`Treino "${trainPattern}" (${timezone}). Próxima: ${trainJobCron.nextRun()?.toISOString()}`);
  if (!datasetDir) log('Aviso: sem MOVIELENS_DATASET, o treino usa só as interações do Cinex');
  if (values['run-now']) void trainJobCron.trigger();

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, async () => {
      catalogJob.stop();
      trainJobCron.stop();
      await client.end();
      process.exit(0);
    });
  }
} else {
  try {
    switch (command) {
      case 'movielens:import':
        if (!datasetDir) throw new Error('Informe --dataset ou MOVIELENS_DATASET (ex.: data/ml-32m/ml-32m)');
        await movieLensImportJob(db, datasetDir, log);
        break;
      case 'tmdb:popular':
        await tmdbPopularJob(db, Number(values.pages), log);
        break;
      case 'tmdb:recent':
        await tmdbRecentJob(db, Number(values.pages), log);
        break;
      case 'tmdb:series':
        await tmdbSeriesJob(db, Number(values.pages), log);
        break;
      case 'tmdb:cast':
        await tmdbCastJob(db, Number(values.limit), log);
        break;
      case 'tmdb:enrich':
        await tmdbEnrichJob(db, Number(values.limit), log);
        break;
      case 'imdb:ratings':
        await imdbRatingsJob(db, { file: values.file, minVotes: Number(values['min-votes']) }, log);
        break;
      case 'train':
        await trainJob(db, { ...trainOptions, dataset: datasetDir, log });
        break;
      case 'daily':
        await dailyPipeline(db, dailyOptions());
        break;
      default:
        console.log(`Comando desconhecido: ${command}\n${HELP}`);
        process.exitCode = 1;
    }
    log(`Concluído em ${((performance.now() - started) / 1000).toFixed(1)}s`);
  } catch (err) {
    log(`Erro: ${(err as Error).message}`);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}
