CREATE TABLE `customers` (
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
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`document` text,
	`phone` text,
	`whatsapp` text,
	`email` text,
	`cep` text,
	`street` text,
	`number` text,
	`complement` text,
	`district` text,
	`city` text,
	`state` text,
	`notes` text,
	`name_search` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `customers_name_idx` ON `customers` (`name_search`);--> statement-breakpoint
CREATE INDEX `customers_document_idx` ON `customers` (`document`);--> statement-breakpoint
CREATE INDEX `customers_phone_idx` ON `customers` (`phone`);--> statement-breakpoint
CREATE INDEX `customers_whatsapp_idx` ON `customers` (`whatsapp`);--> statement-breakpoint
CREATE TABLE `equipment` (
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
	`customer_id` text NOT NULL,
	`type` text NOT NULL,
	`brand` text,
	`model` text,
	`serial_number` text,
	`tag` text,
	`cpu` text,
	`ram` text,
	`gpu` text,
	`storage` text,
	`os` text,
	`notes` text,
	`search_text` text NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `equipment_customer_idx` ON `equipment` (`customer_id`);--> statement-breakpoint
CREATE INDEX `equipment_serial_idx` ON `equipment` (`serial_number`);--> statement-breakpoint
CREATE TABLE `photos` (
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
	`equipment_id` text,
	`service_order_id` text,
	`category` text NOT NULL,
	`description` text,
	`relative_path` text NOT NULL,
	`thumb_path` text NOT NULL,
	`mime_type` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`size_bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`replaces_id` text,
	FOREIGN KEY (`equipment_id`) REFERENCES `equipment`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `photos_equipment_idx` ON `photos` (`equipment_id`);--> statement-breakpoint
CREATE INDEX `photos_order_idx` ON `photos` (`service_order_id`);--> statement-breakpoint
CREATE TABLE `visual_inspections` (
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
	`equipment_id` text NOT NULL,
	`service_order_id` text,
	`general_condition` text NOT NULL,
	`items_json` text NOT NULL,
	`accessories_json` text NOT NULL,
	`notes` text,
	FOREIGN KEY (`equipment_id`) REFERENCES `equipment`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `inspections_equipment_idx` ON `visual_inspections` (`equipment_id`);