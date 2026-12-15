ALTER TABLE "api_keys" ADD COLUMN "legacy_model_scope" jsonb;
--> statement-breakpoint
CREATE UNIQUE INDEX "api_keys_newapi_token_uq" ON "api_keys" USING btree ("newapi_token_id");
