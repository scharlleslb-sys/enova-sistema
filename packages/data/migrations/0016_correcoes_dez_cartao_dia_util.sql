-- Pedido do Scharlles (15/12/2026): as OS 579, 583 e 584 foram entregues e recebidas em 11/12/2026.
-- No SHOficina o encerramento ficou registrado em 15/12. Corrige só se ainda estiverem com a data importada.
INSERT INTO `service_order_events` (`id`, `order_id`, `at`, `user_name`, `kind`, `from_status`, `to_status`, `summary`, `device_id`)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-8' || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
  o.`id`, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'ENOVA', 'observacao', NULL, NULL,
  'Data corrigida a pedido do Scharlles: entregue e recebida em 11/12/2026 (no SHOficina constava o encerramento em outra data).',
  coalesce((SELECT `value` FROM `app_meta` WHERE `key` = 'device_id'), 'migracao')
FROM `service_orders` o
WHERE o.`legacy_id` IN ('sh:os:579', 'sh:os:583', 'sh:os:584') AND o.`status` = 'entregue'
  AND EXISTS (SELECT 1 FROM `payments` p WHERE p.`order_id` = o.`id` AND p.`legacy_id` IN ('sh:conta:508', 'sh:conta:509', 'sh:conta:510') AND p.`paid_at` = '2026-12-15T03:00:00.000Z');--> statement-breakpoint
UPDATE `service_orders` SET `delivered_at` = '2026-12-11T15:00:00.000Z', `version` = `version` + 1
WHERE `legacy_id` IN ('sh:os:579', 'sh:os:583', 'sh:os:584') AND `status` = 'entregue'
  AND EXISTS (SELECT 1 FROM `payments` p WHERE p.`order_id` = `service_orders`.`id` AND p.`legacy_id` IN ('sh:conta:508', 'sh:conta:509', 'sh:conta:510') AND p.`paid_at` = '2026-12-15T03:00:00.000Z');--> statement-breakpoint
DROP TRIGGER IF EXISTS `payments_no_change`;--> statement-breakpoint
UPDATE `payments` SET `paid_at` = '2026-12-11T03:00:00.000Z', `available_on` = CASE WHEN `available_on` IS NULL THEN NULL ELSE '2026-12-11' END
WHERE `legacy_id` IN ('sh:conta:508', 'sh:conta:509', 'sh:conta:510') AND `paid_at` = '2026-12-15T03:00:00.000Z';--> statement-breakpoint
CREATE TRIGGER `payments_no_change` BEFORE UPDATE OF `amount_cents`, `excess_cents`, `paid_at`, `method_id`, `order_id`, `request_id`, `receipt_number` ON `payments` BEGIN SELECT RAISE(ABORT, 'Pagamentos registrados não podem ser alterados. Use o estorno.'); END;--> statement-breakpoint
-- Cartões caem na conta no próximo dia útil (pedido do Scharlles). Só muda quem ainda estava com 0 dia.
UPDATE `payment_methods` SET `settle_days` = 1, `version` = `version` + 1
WHERE `kind` IN ('cartao_credito', 'cartao_debito') AND `settle_days` = 0;
