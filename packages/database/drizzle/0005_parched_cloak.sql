CREATE TABLE "dish_embeddings" (
	"dish_id" text NOT NULL,
	"search_document" text NOT NULL,
	"embedding" extensions.vector(768) NOT NULL,
	"model" text NOT NULL,
	"dimensions" integer NOT NULL,
	"content_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dish_embeddings" ADD CONSTRAINT "dish_embeddings_dish_id_dishes_id_fk" FOREIGN KEY ("dish_id") REFERENCES "public"."dishes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dish_embeddings_dish_model_dims_uidx" ON "dish_embeddings" USING btree ("dish_id","model","dimensions");--> statement-breakpoint
CREATE INDEX "dish_embeddings_model_hash_idx" ON "dish_embeddings" USING btree ("model","content_hash");