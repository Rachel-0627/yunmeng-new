CREATE TABLE "commissions" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"inviter_id" uuid NOT NULL,
	"invitee_id" uuid NOT NULL,
	"model_id" text NOT NULL,
	"revenue_micro_cny" bigint NOT NULL,
	"amount_micro_cny" bigint NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"release_id" uuid
);
--> statement-breakpoint
CREATE TABLE "tier_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"tier" text NOT NULL,
	"contact" text NOT NULL,
	"detail" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"code" text,
	"code_expires_at" timestamp with time zone,
	"note" text DEFAULT '' NOT NULL,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"redeemed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "withdrawals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"amount_micro_cny" bigint NOT NULL,
	"method" text NOT NULL,
	"account" text NOT NULL,
	"payee" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "unit_charges" ADD COLUMN "agent_held_micro_cny" bigint;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "price_tier" text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "invite_code" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "invited_by" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "referral_status" text DEFAULT 'ok' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "ip_hash" text;--> statement-breakpoint
CREATE INDEX "commissions_inviter_idx" ON "commissions" USING btree ("inviter_id","status","created_at");--> statement-breakpoint
CREATE INDEX "commissions_invitee_idx" ON "commissions" USING btree ("invitee_id");--> statement-breakpoint
CREATE INDEX "tier_applications_status_idx" ON "tier_applications" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tier_applications_code_uq" ON "tier_applications" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "tier_applications_one_open_uq" ON "tier_applications" USING btree ("user_id") WHERE status in ('pending','approved');--> statement-breakpoint
CREATE INDEX "withdrawals_status_idx" ON "withdrawals" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "withdrawals_one_pending_uq" ON "withdrawals" USING btree ("user_id") WHERE status = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "users_invite_code_uq" ON "users" USING btree ("invite_code");--> statement-breakpoint
CREATE INDEX "users_invited_by_idx" ON "users" USING btree ("invited_by");