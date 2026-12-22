CREATE TABLE "heat_shortfalls" (
	"month" date NOT NULL,
	"house_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "heat_shortfalls_month_house_id_pk" PRIMARY KEY("month","house_id")
);
--> statement-breakpoint
CREATE TABLE "billing_rules" (
	"valid_from" date PRIMARY KEY NOT NULL,
	"min_maintenance_area" integer NOT NULL,
	"individual_heat" boolean NOT NULL,
	"required_engine" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "water_meters" DROP CONSTRAINT "water_meters_service";--> statement-breakpoint
ALTER TABLE "penalty_rules" ADD COLUMN "cap_percent" integer;--> statement-breakpoint
ALTER TABLE "heat_shortfalls" ADD CONSTRAINT "heat_shortfalls_month_periods_month_fk" FOREIGN KEY ("month") REFERENCES "public"."periods"("month") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "heat_shortfalls" ADD CONSTRAINT "heat_shortfalls_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "water_meters" ADD CONSTRAINT "water_meters_service" CHECK ("water_meters"."service" in ('water_cold', 'water_hot', 'heat'));