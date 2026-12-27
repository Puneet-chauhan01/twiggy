ALTER TABLE "order_confirmations" ADD COLUMN "requires_budget_ack" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "order_confirmations" ADD COLUMN "requires_high_value_approval" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "order_confirmations" ADD COLUMN "approved_at" timestamp with time zone;