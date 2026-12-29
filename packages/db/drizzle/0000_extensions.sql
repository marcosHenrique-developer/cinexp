-- Extensões precisam existir antes das tabelas.
-- vector: tipo e índices do pgvector (embeddings)
-- pg_trgm: busca de título tolerante a erros de digitação
-- No Supabase as duas já estão disponíveis; aqui só garantimos que estão ativas.
CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;
