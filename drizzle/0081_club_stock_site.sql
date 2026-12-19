ALTER TABLE "order_item" ADD COLUMN "sources" jsonb;--> statement-breakpoint
ALTER TABLE "product_variant" ADD COLUMN "club_stock" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE OR REPLACE FUNCTION recount_club_stock(vid text) RETURNS void AS $$
BEGIN
  UPDATE product_variant SET club_stock = coalesce((
    SELECT sum(cs.qty) FROM club_stock cs JOIN club c ON c.id = cs.club_id
    WHERE cs.variant_id = vid AND cs.qty > 0 AND c.own_stock AND c.is_active
  ), 0) WHERE id = vid;
END $$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION club_stock_changed() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM recount_club_stock(OLD.variant_id); END IF;
  IF TG_OP <> 'DELETE' AND (TG_OP = 'INSERT' OR NEW.variant_id <> OLD.variant_id OR NEW.qty <> OLD.qty) THEN PERFORM recount_club_stock(NEW.variant_id); END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER club_stock_sum AFTER INSERT OR UPDATE OR DELETE ON club_stock FOR EACH ROW EXECUTE FUNCTION club_stock_changed();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION club_flags_changed() RETURNS trigger AS $$
BEGIN
  IF NEW.own_stock IS DISTINCT FROM OLD.own_stock OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    PERFORM recount_club_stock(cs.variant_id) FROM club_stock cs WHERE cs.club_id = NEW.id;
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER club_flags_sum AFTER UPDATE ON club FOR EACH ROW EXECUTE FUNCTION club_flags_changed();
--> statement-breakpoint
UPDATE product_variant v SET club_stock = coalesce((
  SELECT sum(cs.qty) FROM club_stock cs JOIN club c ON c.id = cs.club_id
  WHERE cs.variant_id = v.id AND cs.qty > 0 AND c.own_stock AND c.is_active
), 0);
