-- AlterTable
ALTER TABLE `Assignment` ADD COLUMN `projectId` VARCHAR(36) NULL;

-- AlterTable
ALTER TABLE `Movement` ADD COLUMN `projectId` VARCHAR(36) NULL,
    ADD COLUMN `takenFromId` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `Project` (
    `id` VARCHAR(36) NOT NULL,
    `ownerUserId` VARCHAR(191) NULL,
    `organizationId` VARCHAR(191) NULL,
    `name` VARCHAR(255) NOT NULL,
    `number` VARCHAR(64) NULL,
    `customer` VARCHAR(255) NULL,
    `note` VARCHAR(1000) NULL,
    `status` ENUM('planned', 'running', 'closed') NOT NULL DEFAULT 'planned',
    `closedAt` DATETIME(3) NULL,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `createHash` CHAR(64) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Project_ownerUserId_idx`(`ownerUserId`),
    INDEX `Project_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `Movement_projectId_productId_idx` ON `Movement`(`projectId`, `productId`);

-- AddForeignKey
ALTER TABLE `Project` ADD CONSTRAINT `Project_ownerUserId_fkey` FOREIGN KEY (`ownerUserId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Project` ADD CONSTRAINT `Project_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `Organization`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Movement` ADD CONSTRAINT `Movement_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Movement` ADD CONSTRAINT `Movement_takenFromId_fkey` FOREIGN KEY (`takenFromId`) REFERENCES `Space`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Assignment` ADD CONSTRAINT `Assignment_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
