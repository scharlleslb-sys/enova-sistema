CREATE TABLE `stock_movements` (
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
	`product_id` text NOT NULL,
	`product_name` text NOT NULL,
	`kind` text NOT NULL,
	`quantity` integer NOT NULL,
	`balance_after` integer NOT NULL,
	`unit_cost_cents` integer,
	`reason` text,
	`request_id` text,
	`supplier_id` text,
	`order_id` text,
	`order_item_id` text,
	`purchase_id` text,
	`occurred_at` text NOT NULL,
	`user_name` text,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_id`) REFERENCES `service_orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `stock_movements_product_idx` ON `stock_movements` (`product_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `stock_movements_order_idx` ON `stock_movements` (`order_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `stock_movements_request_uq` ON `stock_movements` (`request_id`) WHERE "stock_movements"."request_id" is not null;--> statement-breakpoint
CREATE TABLE `suppliers` (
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
	`document` text,
	`contact_name` text,
	`phone` text,
	`whatsapp` text,
	`email` text,
	`notes` text,
	`active` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `suppliers_document_uq` ON `suppliers` (`document`) WHERE "suppliers"."document" is not null and "suppliers"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX `suppliers_name_idx` ON `suppliers` (`name`);--> statement-breakpoint
ALTER TABLE `products` ADD `supplier_id` text;--> statement-breakpoint
ALTER TABLE `service_orders` ADD `stock_consumed_at` text;--> statement-breakpoint
CREATE TRIGGER `stock_movements_no_delete` BEFORE DELETE ON `stock_movements` BEGIN SELECT RAISE(ABORT, 'Movimentações de estoque não podem ser apagadas.'); END;--> statement-breakpoint
CREATE TRIGGER `stock_movements_no_change` BEFORE UPDATE ON `stock_movements` BEGIN SELECT RAISE(ABORT, 'Movimentações de estoque não podem ser alteradas.'); END;--> statement-breakpoint
INSERT INTO `stock_movements` (`id`, `created_at`, `updated_at`, `version`, `origin_device_id`, `product_id`, `product_name`, `kind`, `quantity`, `balance_after`, `unit_cost_cents`, `reason`, `occurred_at`)
SELECT
  lower(substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-4' || substr(h, 14, 3) || '-8' || substr(h, 18, 3) || '-' || substr(h, 21, 12)),
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 1,
  coalesce((SELECT `value` FROM `app_meta` WHERE `key` = 'device_id'), 'migracao'),
  p.`id`, p.`name`, 'inicial', p.`stock_qty`, p.`stock_qty`, p.`cost_cents`,
  'Estoque que já estava no cadastro antes do controle de estoque.',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM (SELECT *, hex(randomblob(16)) AS h FROM `products` WHERE `stock_qty` <> 0 AND `deleted_at` IS NULL) p;
