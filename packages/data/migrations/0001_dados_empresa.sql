CREATE TABLE `company_assets` (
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
	`relative_path` text NOT NULL,
	`mime_type` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`size_bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`active` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE INDEX `company_assets_kind_idx` ON `company_assets` (`kind`,`active`);--> statement-breakpoint
CREATE TABLE `company_profile` (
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
	`legal_name` text NOT NULL,
	`trade_name` text,
	`document` text,
	`state_registration` text,
	`municipal_registration` text,
	`phone` text,
	`whatsapp` text,
	`email` text,
	`website` text,
	`cep` text,
	`street` text,
	`number` text,
	`complement` text,
	`district` text,
	`city` text,
	`state` text,
	`country` text DEFAULT 'Brasil' NOT NULL,
	`business_hours` text,
	`service_days` text,
	`default_warranty_days` integer,
	`commercial_notes` text,
	`document_message` text,
	`additional_info` text,
	`brand_color` text,
	`document_preferences_json` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `document_issues` (
	`id` text PRIMARY KEY NOT NULL,
	`doc_type` text NOT NULL,
	`title` text NOT NULL,
	`entity` text,
	`entity_id` text,
	`issued_at` text NOT NULL,
	`issued_by` text,
	`company_snapshot_json` text NOT NULL,
	`relative_path` text NOT NULL,
	`sha256` text NOT NULL,
	`device_id` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `document_issues_entity_idx` ON `document_issues` (`entity`,`entity_id`);--> statement-breakpoint
CREATE INDEX `document_issues_type_idx` ON `document_issues` (`doc_type`,`issued_at`);