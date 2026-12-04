CREATE TABLE `history_entries` (
	`id` integer NOT NULL,
	`group_id` text NOT NULL,
	`entity` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`fields` text NOT NULL,
	`changed_at` integer NOT NULL,
	`actor_member_id` text,
	`label` text NOT NULL,
	`changes` text,
	PRIMARY KEY(`group_id`, `id`)
);
--> statement-breakpoint
-- Escrito a mano sobre lo que generó drizzle-kit. `sync_conflicts` se reconstruye porque su CHECK de
-- motivos pasa a aceptar `not_allowed` y SQLite no cambia un CHECK en su sitio. Es seguro: no tiene
-- claves foráneas en ningún sentido. Sin PRAGMA: dentro de la transacción de la migración no hacen nada.
CREATE TABLE `__new_sync_conflicts` (
	`id` text PRIMARY KEY NOT NULL,
	`entity` text NOT NULL,
	`entity_id` text NOT NULL,
	`group_id` text NOT NULL,
	`reason` text NOT NULL,
	`quota` text,
	`data` text NOT NULL,
	`server_deleted` integer DEFAULT false NOT NULL,
	`was_new` integer DEFAULT false NOT NULL,
	`was_deletion` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "sync_conflicts_entity" CHECK("entity" IN ('group', 'member', 'category', 'expense', 'transfer')),
	CONSTRAINT "sync_conflicts_reason" CHECK("reason" IN ('conflict', 'currency_locked', 'group_currency_changed', 'member_linked', 'quota', 'not_allowed')),
	CONSTRAINT "sync_conflicts_quota" CHECK("quota" IS NULL OR "quota" IN ('groups', 'members', 'categories', 'movements'))
);
--> statement-breakpoint
INSERT INTO `__new_sync_conflicts`("id", "entity", "entity_id", "group_id", "reason", "quota", "data", "server_deleted", "was_new", "was_deletion", "created_at") SELECT "id", "entity", "entity_id", "group_id", "reason", "quota", "data", "server_deleted", "was_new", "was_deletion", "created_at" FROM `sync_conflicts`;--> statement-breakpoint
DROP TABLE `sync_conflicts`;--> statement-breakpoint
ALTER TABLE `__new_sync_conflicts` RENAME TO `sync_conflicts`;--> statement-breakpoint
CREATE INDEX `sync_conflicts_group_idx` ON `sync_conflicts` (`group_id`);--> statement-breakpoint
ALTER TABLE `expenses` ADD `created_by` text;--> statement-breakpoint
ALTER TABLE `transfers` ADD `created_by` text;--> statement-breakpoint
-- Descarga completa, una sola vez: los teléfonos reciben `created_by` de lo que ya tenían (el
-- servidor lo rellenó sin subir versiones). Los cursores quedan en 0 y no se borran: el servidor
-- informa `lost` solo de los grupos cuyo cursor recibe. Lo que está sin subir no se toca.
DELETE FROM `sync_pull_pages`;--> statement-breakpoint
UPDATE `sync_cursors` SET `cursor` = 0, `round_seq` = NULL, `hw` = NULL, `after_t` = NULL, `after_id` = NULL, `staged` = 0;
