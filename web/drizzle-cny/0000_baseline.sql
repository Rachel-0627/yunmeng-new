CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"product_group" text DEFAULT 'claude' NOT NULL,
	"newapi_token_id" integer,
	"key_hash" text NOT NULL,
	"key_prefix" text,
	"daily_limit_micro_cny" bigint,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "app_secrets" (
	"slot" text PRIMARY KEY NOT NULL,
	"ciphertext" text NOT NULL,
	"kek_fp" text NOT NULL,
	"last4" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
CREATE TABLE "budget_reviews" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"actor_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"evidence" text NOT NULL,
	"tokens" jsonb,
	"actual_micro_cny" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channel_probes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"channel_id" integer NOT NULL,
	"channel_name" text NOT NULL,
	"upstream_group" text,
	"model" text,
	"ok" text NOT NULL,
	"latency_ms" integer,
	"error_code" text
);
--> statement-breakpoint
CREATE TABLE "credit_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"delta_micro_cny" bigint NOT NULL,
	"type" text NOT NULL,
	"ref_type" text,
	"ref_id" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "model_import_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"file_hash" text NOT NULL,
	"rows" jsonb NOT NULL,
	"status" text DEFAULT 'preview' NOT NULL,
	"counts" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"committed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "model_price_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"model_row_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"prices" jsonb NOT NULL,
	"max_prompt_tokens" integer,
	"changed_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "model_publish_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"model_row_id" uuid NOT NULL,
	"price_version" integer NOT NULL,
	"product_group" text NOT NULL,
	"upstream_model" text NOT NULL,
	"upstream_group" text NOT NULL,
	"channel_id" integer NOT NULL,
	"costs" jsonb NOT NULL,
	"prices" jsonb NOT NULL,
	"max_prompt_tokens" integer NOT NULL,
	"context_window" integer NOT NULL,
	"evidence" text NOT NULL,
	"actor_id" text NOT NULL,
	"source" text DEFAULT 'mock' NOT NULL,
	"status" text DEFAULT 'checked' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"approved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "model_route_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"binding_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"price_version" integer NOT NULL,
	"config" jsonb NOT NULL,
	"check_id" uuid,
	"status" text NOT NULL,
	"actor_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "model_routes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"model_row_id" uuid NOT NULL,
	"product_group" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"price_version" integer NOT NULL,
	"config" jsonb NOT NULL,
	"check_id" uuid,
	"status" text DEFAULT 'draft' NOT NULL,
	"actor_id" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "models" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"model_id" text NOT NULL,
	"upstream_id" text NOT NULL,
	"product_group" text NOT NULL,
	"display_name" text NOT NULL,
	"blurb" text DEFAULT '' NOT NULL,
	"context_window" integer DEFAULT 200000 NOT NULL,
	"recommended" boolean DEFAULT false NOT NULL,
	"legacy" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'disabled' NOT NULL,
	"sort_order" integer DEFAULT 100 NOT NULL,
	"sell_input_cny" numeric(18, 6),
	"sell_output_cny" numeric(18, 6),
	"sell_cache_read_cny" numeric(18, 6),
	"sell_cache_write_cny" numeric(18, 6),
	"price_version" integer DEFAULT 0 NOT NULL,
	"public_preview_version" integer,
	"max_priced_prompt_tokens" integer,
	"list_input" double precision NOT NULL,
	"list_output" double precision NOT NULL,
	"list_cache_read" double precision NOT NULL,
	"list_cache_write" double precision NOT NULL,
	"list_price_tiers" jsonb,
	"upstream_cny" jsonb NOT NULL,
	"ratio_override" double precision,
	"prices_verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"external_id" text NOT NULL,
	"amount_fen" integer NOT NULL,
	"credits_micro_cny" bigint NOT NULL,
	"currency" text DEFAULT 'CNY' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "product_group_settings" (
	"group_id" text PRIMARY KEY NOT NULL,
	"display_name" text DEFAULT '' NOT NULL,
	"blurb" text DEFAULT '' NOT NULL,
	"ratio" double precision NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"upstream_id" text DEFAULT '' NOT NULL,
	"secret_slot" text DEFAULT '' NOT NULL,
	"protocol" text DEFAULT 'anthropic' NOT NULL,
	"sort_order" double precision DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_buckets" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "redeem_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"amount_micro_cny" bigint NOT NULL,
	"count" integer NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"expires_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "redeem_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"last4" text NOT NULL,
	"amount_micro_cny" bigint NOT NULL,
	"status" text DEFAULT 'unused' NOT NULL,
	"expires_at" timestamp with time zone,
	"redeemed_by" uuid,
	"redeemed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "request_budgets" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"key_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"snapshot" jsonb NOT NULL,
	"route" jsonb,
	"max_input" integer NOT NULL,
	"max_output" integer NOT NULL,
	"reserved_micro_cny" bigint NOT NULL,
	"actual_micro_cny" bigint,
	"status" text DEFAULT 'pending' NOT NULL,
	"reason" text,
	"dispatched_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "upstreams" (
	"id" text PRIMARY KEY NOT NULL,
	"display_name" text DEFAULT '' NOT NULL,
	"base_url" text NOT NULL,
	"auth_style" text DEFAULT 'bearer' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"sort_order" double precision DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usage_charges" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"key_id" uuid NOT NULL,
	"model_id" text NOT NULL,
	"price_version" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"tokens" jsonb NOT NULL,
	"revenue_micro_cny" bigint NOT NULL,
	"cost_micro_cny" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usage_daily" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"model" text NOT NULL,
	"requests" integer DEFAULT 0 NOT NULL,
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	"cache_read_tokens" bigint DEFAULT 0 NOT NULL,
	"cache_write_tokens" bigint DEFAULT 0 NOT NULL,
	"cost_micro_cny" bigint DEFAULT 0 NOT NULL,
	"revenue_micro_cny" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"password_hash" text,
	"email_verified_at" timestamp with time zone,
	"newapi_user_id" integer,
	"status" text DEFAULT 'active' NOT NULL,
	"role" text DEFAULT 'user' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_secrets" ADD CONSTRAINT "app_secrets_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_price_history" ADD CONSTRAINT "model_price_history_model_row_id_models_id_fk" FOREIGN KEY ("model_row_id") REFERENCES "public"."models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_publish_checks" ADD CONSTRAINT "model_publish_checks_model_row_id_models_id_fk" FOREIGN KEY ("model_row_id") REFERENCES "public"."models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_route_history" ADD CONSTRAINT "model_route_history_binding_id_model_routes_id_fk" FOREIGN KEY ("binding_id") REFERENCES "public"."model_routes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_routes" ADD CONSTRAINT "model_routes_model_row_id_models_id_fk" FOREIGN KEY ("model_row_id") REFERENCES "public"."models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_routes" ADD CONSTRAINT "model_routes_product_group_product_group_settings_group_id_fk" FOREIGN KEY ("product_group") REFERENCES "public"."product_group_settings"("group_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_routes" ADD CONSTRAINT "model_routes_check_id_model_publish_checks_id_fk" FOREIGN KEY ("check_id") REFERENCES "public"."model_publish_checks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "redeem_codes" ADD CONSTRAINT "redeem_codes_batch_id_redeem_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."redeem_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_daily" ADD CONSTRAINT "usage_daily_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_keys_user_idx" ON "api_keys" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "api_keys_hash_uq" ON "api_keys" USING btree ("key_hash");--> statement-breakpoint
CREATE INDEX "probes_time_idx" ON "channel_probes" USING btree ("checked_at");--> statement-breakpoint
CREATE INDEX "probes_channel_idx" ON "channel_probes" USING btree ("channel_id","checked_at");--> statement-breakpoint
CREATE INDEX "ledger_user_time_idx" ON "credit_ledger" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "model_price_history_version_uq" ON "model_price_history" USING btree ("model_row_id","version");--> statement-breakpoint
CREATE INDEX "publish_checks_model_idx" ON "model_publish_checks" USING btree ("model_row_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "model_route_history_version_uq" ON "model_route_history" USING btree ("binding_id","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "model_routes_model_group_uq" ON "model_routes" USING btree ("model_row_id","product_group");--> statement-breakpoint
CREATE UNIQUE INDEX "models_model_id_uq" ON "models" USING btree ("model_id");--> statement-breakpoint
CREATE INDEX "models_group_idx" ON "models" USING btree ("product_group","status");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_provider_external_uq" ON "orders" USING btree ("provider","external_id");--> statement-breakpoint
CREATE INDEX "orders_user_idx" ON "orders" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "rate_buckets_expiry_idx" ON "rate_buckets" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "redeem_codes_hash_uq" ON "redeem_codes" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX "redeem_codes_batch_idx" ON "redeem_codes" USING btree ("batch_id","status");--> statement-breakpoint
CREATE INDEX "request_budgets_user_status_idx" ON "request_budgets" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "request_budgets_key_status_idx" ON "request_budgets" USING btree ("key_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "usage_daily_uq" ON "usage_daily" USING btree ("user_id","day","model");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_uq" ON "users" USING btree ("email");