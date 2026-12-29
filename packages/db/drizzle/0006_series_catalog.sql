CREATE TABLE "series" (
	"id" serial PRIMARY KEY NOT NULL,
	"tmdb_id" integer NOT NULL,
	"name" text NOT NULL,
	"original_name" text,
	"overview" text,
	"first_air_date" text,
	"year" integer,
	"genres" text[] DEFAULT '{}'::text[] NOT NULL,
	"poster_path" text,
	"backdrop_path" text,
	"popularity" real,
	"vote_average" real,
	"vote_count" integer,
	"synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "series_tmdb_id_unique" UNIQUE("tmdb_id")
);
--> statement-breakpoint
CREATE TABLE "series_embeddings" (
	"series_id" integer PRIMARY KEY NOT NULL,
	"embedding" vector(64) NOT NULL,
	"model_version" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "series_embeddings" ADD CONSTRAINT "series_embeddings_series_id_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "series_popularity_idx" ON "series" USING btree ("popularity");--> statement-breakpoint
CREATE INDEX "series_embeddings_hnsw" ON "series_embeddings" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
ALTER TABLE "series" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "series_embeddings" ENABLE ROW LEVEL SECURITY;