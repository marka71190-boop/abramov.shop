CREATE TABLE "ozon_offer" (
	"variant_id" text PRIMARY KEY NOT NULL,
	"product_id" text NOT NULL,
	"offer_id" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"task_id" text,
	"ozon_product_id" text,
	"price" integer,
	"stock" integer,
	"synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ozon_offer_offer_id_unique" UNIQUE("offer_id")
);
--> statement-breakpoint
ALTER TABLE "ozon_offer" ADD CONSTRAINT "ozon_offer_variant_id_product_variant_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ozon_offer" ADD CONSTRAINT "ozon_offer_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ozon_offer_product_idx" ON "ozon_offer" USING btree ("product_id");