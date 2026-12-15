CREATE TABLE "unit_charges" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"key_id" uuid NOT NULL,
	"model_id" text NOT NULL,
	"version" integer NOT NULL,
	"variant" text NOT NULL,
	"units" integer NOT NULL,
	"held_micro_cny" bigint NOT NULL,
	"revenue_micro_cny" bigint,
	"cost_micro_cny" bigint,
	"status" text DEFAULT 'pending' NOT NULL,
	"reason" text,
	"upstream_job_id" text,
	"upstream_route" jsonb,
	"upstream_usage" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "unit_models" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"model_id" text NOT NULL,
	"display_name" text DEFAULT '' NOT NULL,
	"kind" text NOT NULL,
	"unit" text NOT NULL,
	"prices" jsonb NOT NULL,
	"costs" jsonb,
	"note" text DEFAULT '' NOT NULL,
	"upstream" jsonb,
	"status" text DEFAULT 'draft' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"actor_id" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unit_models_model_id_unique" UNIQUE("model_id")
);
--> statement-breakpoint
ALTER TABLE "model_import_batches" ADD COLUMN "unit_rows" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "unit_charges_user_idx" ON "unit_charges" USING btree ("user_id","created_at");