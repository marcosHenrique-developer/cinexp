CREATE TABLE "couples" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"requester_id" uuid NOT NULL,
	"partner_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "couples_not_self" CHECK ("couples"."requester_id" <> "couples"."partner_id")
);
--> statement-breakpoint
CREATE TABLE "search_signals" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"movie_id" integer NOT NULL,
	"context" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "favorite_genres" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "favorite_movie_ids" integer[] DEFAULT '{}'::integer[] NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "onboarded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "couples" ADD CONSTRAINT "couples_requester_id_profiles_id_fk" FOREIGN KEY ("requester_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "couples" ADD CONSTRAINT "couples_partner_id_profiles_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_signals" ADD CONSTRAINT "search_signals_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_signals" ADD CONSTRAINT "search_signals_movie_id_movies_id_fk" FOREIGN KEY ("movie_id") REFERENCES "public"."movies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "couples_requester_idx" ON "couples" USING btree ("requester_id");--> statement-breakpoint
CREATE INDEX "couples_partner_idx" ON "couples" USING btree ("partner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "search_signals_user_movie_context" ON "search_signals" USING btree ("user_id","movie_id","context");--> statement-breakpoint
CREATE INDEX "search_signals_user_idx" ON "search_signals" USING btree ("user_id");--> statement-breakpoint
UPDATE "profiles" SET "onboarded_at" = "created_at" WHERE "onboarded_at" IS NULL;--> statement-breakpoint
ALTER TABLE "couples" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "search_signals" ENABLE ROW LEVEL SECURITY;