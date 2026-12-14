CREATE TABLE `payment_methods` (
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
	`kind` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`built_in` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payment_methods_name_uq` ON `payment_methods` (`name`) WHERE "payment_methods"."deleted_at" is null;--> statement-breakpoint
CREATE TABLE `payments` (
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
	`customer_id` text NOT NULL,
	`receipt_number` integer NOT NULL,
	`request_id` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`excess_cents` integer DEFAULT 0 NOT NULL,
	`paid_at` text NOT NULL,
	`method_id` text NOT NULL,
	`method_name` text NOT NULL,
	`method_kind` text NOT NULL,
	`notes` text,
	`received_by_name` text,
	`status` text DEFAULT 'valido' NOT NULL,
	`reversed_at` text,
	`reversed_by` text,
	`reversed_by_name` text,
	`reverse_reason` text,
	`cash_session_id` text,
	FOREIGN KEY (`order_id`) REFERENCES `service_orders`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`method_id`) REFERENCES `payment_methods`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payments_request_uq` ON `payments` (`request_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `payments_receipt_uq` ON `payments` (`receipt_number`);--> statement-breakpoint
CREATE INDEX `payments_order_idx` ON `payments` (`order_id`);--> statement-breakpoint
CREATE INDEX `payments_paid_idx` ON `payments` (`paid_at`);--> statement-breakpoint
ALTER TABLE `service_orders` ADD `services_discount_type` text DEFAULT 'valor' NOT NULL;--> statement-breakpoint
ALTER TABLE `service_orders` ADD `services_discount_value` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `service_orders` ADD `products_discount_type` text DEFAULT 'valor' NOT NULL;--> statement-breakpoint
ALTER TABLE `service_orders` ADD `products_discount_value` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `service_orders` ADD `general_discount_type` text DEFAULT 'valor' NOT NULL;--> statement-breakpoint
ALTER TABLE `service_orders` ADD `general_discount_value` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `service_orders` ADD `quote_status` text DEFAULT 'em_elaboracao' NOT NULL;--> statement-breakpoint
ALTER TABLE `service_orders` ADD `quote_decided_at` text;--> statement-breakpoint
ALTER TABLE `service_orders` ADD `quote_decided_by` text;--> statement-breakpoint
ALTER TABLE `service_orders` ADD `quote_decided_by_name` text;--> statement-breakpoint
ALTER TABLE `service_orders` ADD `quote_customer_name` text;--> statement-breakpoint
ALTER TABLE `service_orders` ADD `quote_channel` text;--> statement-breakpoint
ALTER TABLE `service_orders` ADD `quote_note` text;--> statement-breakpoint
ALTER TABLE `service_orders` ADD `quote_decided_total_cents` integer;--> statement-breakpoint
INSERT INTO `payment_methods` (`id`, `created_at`, `updated_at`, `origin_device_id`, `name`, `kind`, `active`, `built_in`) VALUES
	('0190f5c2-0000-7000-8000-00000000a001', '2026-12-14T00:00:00.000Z', '2026-12-14T00:00:00.000Z', 'sistema', 'Dinheiro', 'dinheiro', 1, 1),
	('0190f5c2-0000-7000-8000-00000000a002', '2026-12-14T00:00:00.000Z', '2026-12-14T00:00:00.000Z', 'sistema', 'PIX', 'pix', 1, 1),
	('0190f5c2-0000-7000-8000-00000000a003', '2026-12-14T00:00:00.000Z', '2026-12-14T00:00:00.000Z', 'sistema', 'Cartão de crédito', 'cartao_credito', 1, 1),
	('0190f5c2-0000-7000-8000-00000000a004', '2026-12-14T00:00:00.000Z', '2026-12-14T00:00:00.000Z', 'sistema', 'Cartão de débito', 'cartao_debito', 1, 1),
	('0190f5c2-0000-7000-8000-00000000a005', '2026-12-14T00:00:00.000Z', '2026-12-14T00:00:00.000Z', 'sistema', 'Transferência bancária', 'transferencia', 1, 1),
	('0190f5c2-0000-7000-8000-00000000a006', '2026-12-14T00:00:00.000Z', '2026-12-14T00:00:00.000Z', 'sistema', 'Boleto', 'boleto', 1, 1);--> statement-breakpoint
CREATE TRIGGER `payments_no_delete` BEFORE DELETE ON `payments` BEGIN SELECT RAISE(ABORT, 'Pagamentos não podem ser apagados. Use o estorno.'); END;--> statement-breakpoint
CREATE TRIGGER `payments_no_change` BEFORE UPDATE OF `amount_cents`, `excess_cents`, `paid_at`, `method_id`, `order_id`, `request_id`, `receipt_number` ON `payments` BEGIN SELECT RAISE(ABORT, 'Pagamentos registrados não podem ser alterados. Use o estorno.'); END;
