CREATE TABLE "vitrina" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vitrina_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "vitrina_item" (
	"vitrina_id" text NOT NULL,
	"product_id" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vitrina_item_vitrina_id_product_id_pk" PRIMARY KEY("vitrina_id","product_id")
);
--> statement-breakpoint
ALTER TABLE "vitrina_item" ADD CONSTRAINT "vitrina_item_vitrina_id_vitrina_id_fk" FOREIGN KEY ("vitrina_id") REFERENCES "public"."vitrina"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vitrina_item" ADD CONSTRAINT "vitrina_item_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
INSERT INTO "vitrina" ("id", "slug", "title", "address", "note") VALUES (gen_random_uuid()::text, 'neftyanikov', 'Кии на витрине бильярдного клуба', 'Краснодар, шоссе Нефтяников, 40', 'Понравился кий — попросите администратора достать его из витрины: можно подержать в руках и сыграть пару ударов.') ON CONFLICT DO NOTHING;
