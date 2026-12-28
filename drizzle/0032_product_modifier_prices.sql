CREATE TABLE IF NOT EXISTS "product_modifier_prices" (
  "tenant_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "product_id" uuid NOT NULL,
  "modifier_id" uuid NOT NULL,
  "price_delta_minor" integer DEFAULT 0 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "product_modifier_prices_pk" PRIMARY KEY ("tenant_id","product_id","modifier_id"),
  CONSTRAINT "pmp_product_fk" FOREIGN KEY ("tenant_id","product_id") REFERENCES "public"."products"("tenant_id","id") ON DELETE CASCADE,
  CONSTRAINT "pmp_modifier_fk" FOREIGN KEY ("tenant_id","modifier_id") REFERENCES "public"."modifiers"("tenant_id","id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "pmp_modifier_idx" ON "product_modifier_prices" ("tenant_id","modifier_id");
