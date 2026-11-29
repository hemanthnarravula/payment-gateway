CREATE TYPE "public"."psp_mode" AS ENUM('test', 'live');--> statement-breakpoint
CREATE TYPE "public"."psp_provider" AS ENUM('cybersource', 'adyen');--> statement-breakpoint
CREATE TABLE "psp_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"provider" "psp_provider" NOT NULL,
	"name" varchar(255) NOT NULL,
	"mode" "psp_mode" DEFAULT 'test' NOT NULL,
	"credentials" jsonb NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "psp_connections" ADD CONSTRAINT "psp_connections_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "psp_connections" ADD CONSTRAINT "psp_connections_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;