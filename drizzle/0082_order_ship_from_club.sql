ALTER TABLE "order" ADD COLUMN "ship_from_club_id" text;--> statement-breakpoint
ALTER TABLE "order" ADD COLUMN "cdek_intake_uuid" text;--> statement-breakpoint
ALTER TABLE "order" ADD COLUMN "pickup_date" text;--> statement-breakpoint
ALTER TABLE "order" ADD CONSTRAINT "order_ship_from_club_id_club_id_fk" FOREIGN KEY ("ship_from_club_id") REFERENCES "public"."club"("id") ON DELETE set null ON UPDATE no action;