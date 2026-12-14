CREATE TABLE `finance_bills` (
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
	`number` integer NOT NULL,
	`kind` text NOT NULL,
	`description` text NOT NULL,
	`category` text NOT NULL,
	`supplier_id` text,
	`customer_id` text,
	`purchase_id` text,
	`amount_cents` integer NOT NULL,
	`due_date` text NOT NULL,
	`status` text DEFAULT 'aberto' NOT NULL,
	`paid_at` text,
	`paid_via` text,
	`paid_method_id` text,
	`paid_method_kind` text,
	`paid_method_name` text,
	`paid_by_name` text,
	`cash_movement_id` text,
	`cancelled_at` text,
	`cancelled_by_name` text,
	`cancel_reason` text,
	`notes` text,
	`request_id` text,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`paid_method_id`) REFERENCES `payment_methods`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `finance_bills_number_uq` ON `finance_bills` (`number`);--> statement-breakpoint
CREATE INDEX `finance_bills_status_idx` ON `finance_bills` (`status`,`due_date`);--> statement-breakpoint
CREATE UNIQUE INDEX `finance_bills_request_uq` ON `finance_bills` (`request_id`) WHERE "finance_bills"."request_id" is not null;--> statement-breakpoint
CREATE TABLE `purchase_items` (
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
	`purchase_id` text NOT NULL,
	`product_id` text NOT NULL,
	`product_name` text NOT NULL,
	`quantity` integer NOT NULL,
	`unit_cost_cents` integer NOT NULL,
	`total_cents` integer NOT NULL,
	FOREIGN KEY (`purchase_id`) REFERENCES `purchases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `purchase_items_purchase_idx` ON `purchase_items` (`purchase_id`);--> statement-breakpoint
CREATE TABLE `purchases` (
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
	`number` integer NOT NULL,
	`supplier_id` text,
	`supplier_name` text,
	`invoice_number` text,
	`purchased_on` text NOT NULL,
	`total_cents` integer NOT NULL,
	`bill_id` text,
	`status` text DEFAULT 'registrada' NOT NULL,
	`notes` text,
	`user_name` text,
	`cancelled_at` text,
	`cancelled_by_name` text,
	`cancel_reason` text,
	`request_id` text,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `purchases_number_uq` ON `purchases` (`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `purchases_request_uq` ON `purchases` (`request_id`) WHERE "purchases"."request_id" is not null;--> statement-breakpoint
ALTER TABLE `cash_movements` ADD `bill_id` text;--> statement-breakpoint
ALTER TABLE `payment_methods` ADD `fee_bp` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `payment_methods` ADD `settle_days` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `payments` ADD `fee_cents` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `payments` ADD `available_on` text;--> statement-breakpoint
UPDATE `payments` SET `available_on` = date(`paid_at`, '-3 hours') WHERE `available_on` IS NULL;--> statement-breakpoint
CREATE TRIGGER `finance_bills_no_delete` BEFORE DELETE ON `finance_bills` BEGIN SELECT RAISE(ABORT, 'Contas não podem ser apagadas. Cancele com justificativa.'); END;--> statement-breakpoint
CREATE TRIGGER `finance_bills_paid_locked` BEFORE UPDATE OF `amount_cents`, `kind` ON `finance_bills` WHEN OLD.`status` <> 'aberto' BEGIN SELECT RAISE(ABORT, 'Conta paga ou cancelada não pode ser alterada.'); END;--> statement-breakpoint
CREATE TRIGGER `purchases_no_delete` BEFORE DELETE ON `purchases` BEGIN SELECT RAISE(ABORT, 'Compras não podem ser apagadas. Cancele com justificativa.'); END;--> statement-breakpoint
CREATE TRIGGER `purchase_items_no_delete` BEFORE DELETE ON `purchase_items` BEGIN SELECT RAISE(ABORT, 'Itens de compra não podem ser apagados.'); END;--> statement-breakpoint
CREATE TRIGGER `purchase_items_no_change` BEFORE UPDATE ON `purchase_items` BEGIN SELECT RAISE(ABORT, 'Itens de compra não podem ser alterados.'); END;
