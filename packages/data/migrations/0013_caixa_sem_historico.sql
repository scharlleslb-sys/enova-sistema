-- Recebimentos importados do SHOficina não pertencem a nenhum caixa (o caixa começa zerado).
-- Corrige bancos em que a abertura do caixa puxou esses recebimentos como "pendentes".
DROP TRIGGER IF EXISTS `cash_movements_no_delete`;--> statement-breakpoint
DROP TRIGGER IF EXISTS `payments_cash_once`;--> statement-breakpoint
DELETE FROM `cash_movements` WHERE `payment_id` IN (SELECT `id` FROM `payments` WHERE `legacy_id` LIKE 'sh:%');--> statement-breakpoint
UPDATE `payments` SET `cash_session_id` = NULL WHERE `legacy_id` LIKE 'sh:%' AND `cash_session_id` IS NOT NULL;--> statement-breakpoint
CREATE TRIGGER `cash_movements_no_delete` BEFORE DELETE ON `cash_movements` BEGIN SELECT RAISE(ABORT, 'Movimentações do caixa não podem ser apagadas. Cancele com justificativa.'); END;--> statement-breakpoint
CREATE TRIGGER `payments_cash_once` BEFORE UPDATE OF `cash_session_id` ON `payments` WHEN OLD.`cash_session_id` IS NOT NULL BEGIN SELECT RAISE(ABORT, 'O pagamento já foi lançado em um caixa.'); END;
