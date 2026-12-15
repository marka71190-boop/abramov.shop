ALTER TABLE "product" DROP CONSTRAINT "product_number_unique";--> statement-breakpoint
ALTER TABLE "photo_import" ADD COLUMN "batch" text;--> statement-breakpoint
CREATE INDEX "photo_import_batch_idx" ON "photo_import" USING btree ("batch");--> statement-breakpoint
CREATE UNIQUE INDEX "product_category_number_uq" ON "product" USING btree (coalesce("category_id", ''),"number");