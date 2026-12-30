-- CreateTable
CREATE TABLE `AuditEvent` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `scope` VARCHAR(200) NOT NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `personId` VARCHAR(191) NULL,
    `personName` VARCHAR(255) NOT NULL,
    `viaSpaceId` VARCHAR(191) NULL,
    `area` ENUM('catalog', 'locations', 'access', 'settings') NOT NULL,
    `targetKind` VARCHAR(32) NOT NULL,
    `targetId` VARCHAR(191) NOT NULL,
    `targetName` VARCHAR(255) NOT NULL,
    `targetUserId` VARCHAR(191) NULL,
    `action` VARCHAR(32) NOT NULL,
    `before` JSON NULL,
    `after` JSON NULL,

    INDEX `AuditEvent_scope_at_idx`(`scope`, `at`),
    INDEX `AuditEvent_scope_personId_at_idx`(`scope`, `personId`, `at`),
    INDEX `AuditEvent_personId_idx`(`personId`),
    INDEX `AuditEvent_targetUserId_idx`(`targetUserId`),
    INDEX `AuditEvent_targetId_idx`(`targetId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Since when changes are recorded, shown in the change log.
INSERT INTO `InstanceSetting` (`key`, `value`, `updatedAt`)
VALUES ('auditSince', JSON_QUOTE(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%sZ')), UTC_TIMESTAMP(3));
