-- AlterTable
ALTER TABLE `User` ADD COLUMN `privateAccess` BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE `ExternalRef` (
    `id` VARCHAR(191) NOT NULL,
    `issuer` VARCHAR(255) NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `externalId` VARCHAR(191) NOT NULL,
    `localId` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `ExternalRef_issuer_kind_externalId_key`(`issuer`, `kind`, `externalId`),
    UNIQUE INDEX `ExternalRef_issuer_kind_localId_key`(`issuer`, `kind`, `localId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PlanLimit` (
    `ownerKey` VARCHAR(64) NOT NULL,
    `planKey` VARCHAR(191) NOT NULL,
    `limits` JSON NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`ownerKey`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SsoProvider` (
    `id` VARCHAR(191) NOT NULL,
    `issuer` TEXT NOT NULL,
    `oidcConfig` TEXT NULL,
    `samlConfig` TEXT NULL,
    `userId` VARCHAR(191) NULL,
    `providerId` VARCHAR(191) NOT NULL,
    `organizationId` TEXT NULL,
    `domain` TEXT NOT NULL,

    UNIQUE INDEX `SsoProvider_providerId_key`(`providerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
