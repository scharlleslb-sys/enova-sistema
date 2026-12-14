CREATE TABLE `sequences` (
	`name` text PRIMARY KEY NOT NULL,
	`last_value` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `service_order_events` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`at` text NOT NULL,
	`user_id` text,
	`user_name` text,
	`kind` text NOT NULL,
	`from_status` text,
	`to_status` text,
	`summary` text NOT NULL,
	`before_text` text,
	`after_text` text,
	`device_id` text NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `service_orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `os_events_order_idx` ON `service_order_events` (`order_id`,`at`);--> statement-breakpoint
CREATE TABLE `service_orders` (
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
	`equipment_id` text NOT NULL,
	`status` text NOT NULL,
	`entered_at` text NOT NULL,
	`status_changed_at` text NOT NULL,
	`reported_defect` text NOT NULL,
	`diagnosis` text,
	`notes` text,
	`concluded_at` text,
	`delivered_at` text,
	`delivered_to` text,
	`cancelled_at` text,
	`cancel_reason` text,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`equipment_id`) REFERENCES `equipment`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `service_orders_number_uq` ON `service_orders` (`number`);--> statement-breakpoint
CREATE INDEX `service_orders_status_idx` ON `service_orders` (`status`);--> statement-breakpoint
CREATE INDEX `service_orders_customer_idx` ON `service_orders` (`customer_id`);--> statement-breakpoint
CREATE INDEX `service_orders_equipment_idx` ON `service_orders` (`equipment_id`);--> statement-breakpoint
CREATE INDEX `service_orders_entered_idx` ON `service_orders` (`entered_at`);--> statement-breakpoint
CREATE TRIGGER `service_order_events_no_update` BEFORE UPDATE ON `service_order_events`
BEGIN SELECT RAISE(ABORT, 'O histórico da OS não pode ser alterado.'); END;
--> statement-breakpoint
CREATE TRIGGER `service_order_events_no_delete` BEFORE DELETE ON `service_order_events`
BEGIN SELECT RAISE(ABORT, 'O histórico da OS não pode ser apagado.'); END;
