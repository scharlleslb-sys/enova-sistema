CREATE TABLE `cash_movements` (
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
	`session_id` text NOT NULL,
	`request_id` text,
	`kind` text NOT NULL,
	`direction` text NOT NULL,
	`category` text,
	`amount_cents` integer NOT NULL,
	`method_id` text,
	`method_kind` text NOT NULL,
	`method_name` text NOT NULL,
	`payment_id` text,
	`receipt_number` integer,
	`order_id` text,
	`order_number` integer,
	`customer_name` text,
	`description` text,
	`occurred_at` text NOT NULL,
	`user_name` text,
	`carried_over` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'valido' NOT NULL,
	`cancelled_at` text,
	`cancelled_by` text,
	`cancelled_by_name` text,
	`cancel_reason` text,
	FOREIGN KEY (`session_id`) REFERENCES `cash_sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`method_id`) REFERENCES `payment_methods`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payment_id`) REFERENCES `payments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_id`) REFERENCES `service_orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `cash_movements_session_idx` ON `cash_movements` (`session_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `cash_movements_request_uq` ON `cash_movements` (`request_id`) WHERE "cash_movements"."request_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX `cash_movements_payment_uq` ON `cash_movements` (`payment_id`,`kind`) WHERE "cash_movements"."payment_id" is not null;--> statement-breakpoint
CREATE TABLE `cash_sessions` (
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
	`status` text DEFAULT 'aberto' NOT NULL,
	`opened_at` text NOT NULL,
	`opened_by_name` text,
	`opening_cash_cents` integer NOT NULL,
	`opening_note` text,
	`closed_at` text,
	`closed_by` text,
	`closed_by_name` text,
	`expected_cash_cents` integer,
	`counted_cash_cents` integer,
	`difference_cents` integer,
	`closing_note` text,
	`reopen_count` integer DEFAULT 0 NOT NULL,
	`last_reopened_at` text,
	`last_reopened_by_name` text,
	`last_reopen_reason` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cash_sessions_number_uq` ON `cash_sessions` (`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `cash_sessions_one_open_uq` ON `cash_sessions` (`status`) WHERE "cash_sessions"."status" = 'aberto';--> statement-breakpoint
CREATE INDEX `cash_sessions_opened_idx` ON `cash_sessions` (`opened_at`);--> statement-breakpoint
CREATE TRIGGER `cash_movements_no_delete` BEFORE DELETE ON `cash_movements` BEGIN SELECT RAISE(ABORT, 'Movimentações do caixa não podem ser apagadas. Cancele com justificativa.'); END;--> statement-breakpoint
CREATE TRIGGER `cash_movements_no_change` BEFORE UPDATE OF `amount_cents`, `kind`, `direction`, `method_kind`, `session_id`, `payment_id`, `occurred_at` ON `cash_movements` BEGIN SELECT RAISE(ABORT, 'Movimentações do caixa não podem ser alteradas. Cancele com justificativa.'); END;--> statement-breakpoint
CREATE TRIGGER `cash_sessions_no_delete` BEFORE DELETE ON `cash_sessions` BEGIN SELECT RAISE(ABORT, 'Caixas não podem ser apagados.'); END;--> statement-breakpoint
CREATE TRIGGER `payments_cash_once` BEFORE UPDATE OF `cash_session_id` ON `payments` WHEN OLD.`cash_session_id` IS NOT NULL BEGIN SELECT RAISE(ABORT, 'O pagamento já foi lançado em um caixa.'); END;
