CREATE TABLE "charge_refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"amount_micro_cny" bigint NOT NULL,
	"reason" text NOT NULL,
	"actor_id" uuid NOT NULL,
	"inviter_id" uuid,
	"clawback_micro_cny" bigint DEFAULT 0 NOT NULL,
	"clawback_mode" text DEFAULT 'none' NOT NULL,
	"clawback_left_micro_cny" bigint DEFAULT 0 NOT NULL,
	"clawback_period" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commission_settlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"inviter_id" uuid NOT NULL,
	"period" text NOT NULL,
	"gross_micro_cny" bigint NOT NULL,
	"clawback_micro_cny" bigint DEFAULT 0 NOT NULL,
	"paid_micro_cny" bigint NOT NULL,
	"held_micro_cny" bigint DEFAULT 0 NOT NULL,
	"held_reason" text,
	"settled_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_price_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"rows" jsonb NOT NULL,
	"status" text DEFAULT 'preview' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"committed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "member_prices" (
	"model_id" text NOT NULL,
	"variant" text NOT NULL,
	"standard" numeric(18, 6) NOT NULL,
	"agent" numeric(18, 6) NOT NULL,
	"channel" numeric(18, 6),
	"standard_bps" integer NOT NULL,
	"agent_bps" integer NOT NULL,
	"actor_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_prices_model_id_variant_pk" PRIMARY KEY("model_id","variant")
);
--> statement-breakpoint
CREATE TABLE "member_settings" (
	"id" integer PRIMARY KEY NOT NULL,
	"fee_bps" integer DEFAULT 300 NOT NULL,
	"actor_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settlement_runs" (
	"period" text PRIMARY KEY NOT NULL,
	"finished_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "commissions" ADD COLUMN "paid_micro_cny" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "commissions" ADD COLUMN "cost_micro_cny" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "commissions" ADD COLUMN "fee_micro_cny" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "commissions" ADD COLUMN "fee_bps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "commissions" ADD COLUMN "lines" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "commissions" ADD COLUMN "inviter_tier" text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE "commissions" ADD COLUMN "reversed_micro_cny" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "commissions" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "commissions" ADD COLUMN "period" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "unit_charges" ADD COLUMN "price_tier" text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "tier_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "commission_paused_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "charge_refunds_request_idx" ON "charge_refunds" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "charge_refunds_inviter_idx" ON "charge_refunds" USING btree ("inviter_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commission_settlements_uq" ON "commission_settlements" USING btree ("inviter_id","period");--> statement-breakpoint
CREATE INDEX "commission_settlements_period_idx" ON "commission_settlements" USING btree ("period");--> statement-breakpoint
CREATE INDEX "commissions_time_idx" ON "commissions" USING btree ("created_at");--> statement-breakpoint
UPDATE "commissions" SET "period" = to_char("created_at" at time zone 'Asia/Shanghai', 'YYYY-MM') WHERE "period" = '';
