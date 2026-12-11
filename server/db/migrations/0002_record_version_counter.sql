CREATE TABLE "record_version_counter" (
	"id" integer PRIMARY KEY NOT NULL,
	"v" bigint NOT NULL,
	CONSTRAINT "record_version_counter_single_row" CHECK ("record_version_counter"."id" = 1)
);
--> statement-breakpoint
INSERT INTO "record_version_counter" ("id", "v")
SELECT 1, GREATEST(
	(SELECT CASE WHEN "is_called" THEN "last_value" ELSE 0 END FROM "record_version"),
	(SELECT COALESCE(MAX("version"), 0) FROM "records")
);--> statement-breakpoint
DROP SEQUENCE "record_version";
