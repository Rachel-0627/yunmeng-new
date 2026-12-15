CREATE TABLE "newapi_migration_receipts" (
 "source_user_id" integer PRIMARY KEY NOT NULL,
 "user_id" uuid NOT NULL,
 "quota" text NOT NULL,
 "quota_per_yuan" integer NOT NULL,
 "micro_cny" bigint NOT NULL,
 "source_fingerprint" text NOT NULL,
 "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "newapi_migration_receipts_user_uq" ON "newapi_migration_receipts" USING btree ("user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "users_newapi_user_uq" ON "users" USING btree ("newapi_user_id");
