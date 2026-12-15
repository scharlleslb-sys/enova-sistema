CREATE TABLE `order_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`created_by` text,
	`updated_by` text,
	`version` integer DEFAULT 1 NOT NULL,
	`deleted_at` text,
	`deleted_by` text,
	`origin_device_id` text NOT NULL,
	`legacy_id` text,
	`service_order_id` text NOT NULL,
	`file_name` text NOT NULL,
	`relative_path` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`description` text,
	`created_by_name` text
);
--> statement-breakpoint
CREATE INDEX `order_attachments_order_idx` ON `order_attachments` (`service_order_id`);