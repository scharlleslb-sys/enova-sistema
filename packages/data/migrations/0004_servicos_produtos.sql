CREATE TABLE `products` (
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
	`name` text NOT NULL,
	`category` text,
	`brand` text,
	`model` text,
	`specs` text,
	`internal_code` text,
	`barcode` text,
	`cost_cents` integer,
	`price_cents` integer NOT NULL,
	`stock_qty` integer DEFAULT 0 NOT NULL,
	`min_stock` integer DEFAULT 0 NOT NULL,
	`supplier` text,
	`warranty_days` integer,
	`active` integer DEFAULT true NOT NULL,
	`photo_path` text,
	`photo_thumb_path` text,
	`photo_mime` text,
	`search_text` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `products_internal_code_uq` ON `products` (`internal_code`) WHERE "products"."internal_code" is not null and "products"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX `products_barcode_uq` ON `products` (`barcode`) WHERE "products"."barcode" is not null and "products"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX `products_search_idx` ON `products` (`search_text`);--> statement-breakpoint
CREATE INDEX `products_category_idx` ON `products` (`category`);--> statement-breakpoint
CREATE TABLE `service_order_items` (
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
	`order_id` text NOT NULL,
	`kind` text NOT NULL,
	`service_id` text,
	`product_id` text,
	`name` text NOT NULL,
	`category` text,
	`detail` text,
	`warranty_days` integer,
	`catalog_price_cents` integer NOT NULL,
	`quantity` integer NOT NULL,
	`unit_price_cents` integer NOT NULL,
	`discount_type` text NOT NULL,
	`discount_value` integer NOT NULL,
	`gross_cents` integer NOT NULL,
	`discount_cents` integer NOT NULL,
	`total_cents` integer NOT NULL,
	`notes` text,
	`usage` text,
	`serial_number` text,
	FOREIGN KEY (`order_id`) REFERENCES `service_orders`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`service_id`) REFERENCES `services`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `os_items_order_idx` ON `service_order_items` (`order_id`);--> statement-breakpoint
CREATE INDEX `os_items_service_idx` ON `service_order_items` (`service_id`);--> statement-breakpoint
CREATE INDEX `os_items_product_idx` ON `service_order_items` (`product_id`);--> statement-breakpoint
CREATE TABLE `services` (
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
	`name` text NOT NULL,
	`category` text,
	`description` text,
	`price_cents` integer NOT NULL,
	`estimated_minutes` integer,
	`warranty_days` integer,
	`notes` text,
	`active` integer DEFAULT true NOT NULL,
	`search_text` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `services_search_idx` ON `services` (`search_text`);--> statement-breakpoint
CREATE INDEX `services_category_idx` ON `services` (`category`);