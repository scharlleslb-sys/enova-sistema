CREATE TABLE `technical_reports` (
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
	`status` text DEFAULT 'rascunho' NOT NULL,
	`customer_id` text NOT NULL,
	`equipment_id` text NOT NULL,
	`order_id` text,
	`configuration` text,
	`reported_defect` text,
	`diagnosis` text,
	`tests_performed` text,
	`results` text,
	`defective_components` text,
	`recommendations` text,
	`opinion` text,
	`photo_ids` text DEFAULT '[]' NOT NULL,
	`technician_name` text NOT NULL,
	`created_by_name` text,
	`issued_at` text,
	`issued_by_name` text,
	`cancelled_at` text,
	`cancelled_by_name` text,
	`cancel_reason` text,
	`request_id` text,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`equipment_id`) REFERENCES `equipment`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_id`) REFERENCES `service_orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `technical_reports_number_uq` ON `technical_reports` (`number`);--> statement-breakpoint
CREATE INDEX `technical_reports_customer_idx` ON `technical_reports` (`customer_id`);--> statement-breakpoint
CREATE INDEX `technical_reports_equipment_idx` ON `technical_reports` (`equipment_id`);--> statement-breakpoint
CREATE INDEX `technical_reports_order_idx` ON `technical_reports` (`order_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `technical_reports_request_uq` ON `technical_reports` (`request_id`) WHERE "technical_reports"."request_id" is not null;--> statement-breakpoint
CREATE TABLE `warranties` (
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
	`customer_id` text NOT NULL,
	`equipment_id` text,
	`order_id` text,
	`order_item_id` text,
	`item_kind` text NOT NULL,
	`description` text NOT NULL,
	`start_date` text NOT NULL,
	`days` integer NOT NULL,
	`end_date` text NOT NULL,
	`terms` text,
	`notes` text,
	`state` text DEFAULT 'ativa' NOT NULL,
	`closed_at` text,
	`closed_by_name` text,
	`close_reason` text,
	`request_id` text,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`equipment_id`) REFERENCES `equipment`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_id`) REFERENCES `service_orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `warranties_number_uq` ON `warranties` (`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `warranties_item_uq` ON `warranties` (`order_item_id`) WHERE "warranties"."order_item_id" is not null;--> statement-breakpoint
CREATE INDEX `warranties_customer_idx` ON `warranties` (`customer_id`);--> statement-breakpoint
CREATE INDEX `warranties_equipment_idx` ON `warranties` (`equipment_id`);--> statement-breakpoint
CREATE INDEX `warranties_order_idx` ON `warranties` (`order_id`);--> statement-breakpoint
CREATE INDEX `warranties_end_idx` ON `warranties` (`state`,`end_date`);--> statement-breakpoint
CREATE UNIQUE INDEX `warranties_request_uq` ON `warranties` (`request_id`) WHERE "warranties"."request_id" is not null;--> statement-breakpoint
CREATE TABLE `warranty_claims` (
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
	`warranty_id` text NOT NULL,
	`opened_at` text NOT NULL,
	`opened_by_name` text,
	`complaint` text NOT NULL,
	`analysis` text,
	`verdict` text,
	`resolution` text,
	`status` text DEFAULT 'aberta' NOT NULL,
	`concluded_at` text,
	`concluded_by_name` text,
	FOREIGN KEY (`warranty_id`) REFERENCES `warranties`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `warranty_claims_warranty_idx` ON `warranty_claims` (`warranty_id`);--> statement-breakpoint
CREATE TRIGGER `technical_reports_no_delete` BEFORE DELETE ON `technical_reports` BEGIN SELECT RAISE(ABORT, 'Laudos não podem ser apagados. Cancele com justificativa.'); END;--> statement-breakpoint
CREATE TRIGGER `technical_reports_issued_locked` BEFORE UPDATE OF `customer_id`, `equipment_id`, `order_id`, `configuration`, `reported_defect`, `diagnosis`, `tests_performed`, `results`, `defective_components`, `recommendations`, `opinion`, `photo_ids`, `technician_name`, `number` ON `technical_reports` WHEN OLD.`status` <> 'rascunho' BEGIN SELECT RAISE(ABORT, 'Laudo emitido não pode ser alterado. Cancele e emita outro.'); END;--> statement-breakpoint
CREATE TRIGGER `warranties_no_delete` BEFORE DELETE ON `warranties` BEGIN SELECT RAISE(ABORT, 'Garantias não podem ser apagadas. Encerre com justificativa.'); END;--> statement-breakpoint
CREATE TRIGGER `warranty_claims_no_delete` BEFORE DELETE ON `warranty_claims` BEGIN SELECT RAISE(ABORT, 'Solicitações de garantia não podem ser apagadas.'); END;
