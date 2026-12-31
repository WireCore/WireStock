-- Without a default the products there are would get '', which is no JSON.
-- AlterTable
ALTER TABLE `Product` ADD COLUMN `customFields` JSON NOT NULL DEFAULT '{}';
ALTER TABLE `Product` ALTER COLUMN `customFields` DROP DEFAULT;

-- CreateTable
CREATE TABLE `CustomFieldDefinition` (
    `id` VARCHAR(191) NOT NULL,
    `ownerUserId` VARCHAR(191) NULL,
    `organizationId` VARCHAR(191) NULL,
    `name` VARCHAR(64) NOT NULL,
    `type` ENUM('text', 'number', 'date', 'choice', 'boolean') NOT NULL,
    `choices` JSON NOT NULL,
    `categories` JSON NOT NULL,
    `required` BOOLEAN NOT NULL DEFAULT false,
    `position` INTEGER NOT NULL,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `deletedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CustomFieldDefinition_ownerUserId_idx`(`ownerUserId`),
    INDEX `CustomFieldDefinition_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CustomFieldDefinition` ADD CONSTRAINT `CustomFieldDefinition_ownerUserId_fkey` FOREIGN KEY (`ownerUserId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CustomFieldDefinition` ADD CONSTRAINT `CustomFieldDefinition_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `Organization`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
