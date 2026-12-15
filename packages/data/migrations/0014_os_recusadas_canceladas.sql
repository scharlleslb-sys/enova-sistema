-- OS importadas do SHOficina com orçamento recusado (devolvidas sem reparo ou condenadas, sem pagamento)
-- passam de Entregue para Recusada, com o motivo. As que tiveram pagamento continuam Entregue.
INSERT INTO `service_order_events` (`id`, `order_id`, `at`, `user_name`, `kind`, `from_status`, `to_status`, `summary`, `device_id`)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-8' || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
  o.`id`, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'ENOVA', 'status', 'entregue', 'recusada',
  'Orçamento recusado no SHOficina: a OS passou de Entregue para Recusada.',
  coalesce((SELECT `value` FROM `app_meta` WHERE `key` = 'device_id'), 'migracao')
FROM `service_orders` o
WHERE o.`legacy_id` LIKE 'sh:os:%' AND o.`status` = 'entregue' AND o.`quote_status` = 'recusado'
  AND NOT EXISTS (SELECT 1 FROM `payments` p WHERE p.`order_id` = o.`id`);--> statement-breakpoint
UPDATE `service_orders` SET
  `status` = 'recusada',
  `cancelled_at` = coalesce(`delivered_at`, `status_changed_at`),
  `cancel_reason` = 'Orçamento recusado no SHOficina (' || lower(coalesce(trim(`delivery_opinion`, '.'), 'devolvido sem reparo')) || ').',
  `delivered_at` = NULL,
  `delivery_opinion` = NULL,
  `concluded_at` = NULL,
  `version` = `version` + 1
WHERE `legacy_id` LIKE 'sh:os:%' AND `status` = 'entregue' AND `quote_status` = 'recusado'
  AND NOT EXISTS (SELECT 1 FROM `payments` p WHERE p.`order_id` = `service_orders`.`id`);
