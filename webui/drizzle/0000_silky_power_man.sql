CREATE TABLE `inference_records` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`result` integer NOT NULL,
	`label` integer,
	`source` text DEFAULT 'model' NOT NULL,
	`pixels_hex` text NOT NULL
);
