-- No Supabase, toda tabela do schema "public" fica exposta pela API REST automática
-- (PostgREST) pra quem tiver a chave pública "anon". Este backend acessa o banco
-- como dono das tabelas, então ligamos o RLS SEM nenhuma policy: a API automática
-- passa a não ver nada, e só o backend (que ignora RLS por ser dono) lê e escreve.
-- Localmente isso não muda nada.
ALTER TABLE "profiles" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "movies" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "movie_external_ratings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "favorites" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ratings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "model_runs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "movie_embeddings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "user_embeddings" ENABLE ROW LEVEL SECURITY;
