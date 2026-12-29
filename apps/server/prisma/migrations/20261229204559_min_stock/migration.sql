-- AlterTable
ALTER TABLE `ShoppingItem` ADD COLUMN `source` ENUM('manual', 'minStock', 'almostEmpty') NOT NULL DEFAULT 'manual';

-- CreateTable
CREATE TABLE `ProductSpaceSetting` (
    `spaceId` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `minQuantity` DECIMAL(18, 3) NULL,
    `reorderQuantity` DECIMAL(18, 3) NULL,
    `reorderUnitId` VARCHAR(191) NULL,
    `defaultLocationId` VARCHAR(191) NULL,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `ProductSpaceSetting_spaceId_updatedAt_idx`(`spaceId`, `updatedAt`),
    PRIMARY KEY (`spaceId`, `productId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ShoppingSnooze` (
    `spaceId` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,

    PRIMARY KEY (`spaceId`, `productId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ProductSpaceSetting` ADD CONSTRAINT `ProductSpaceSetting_spaceId_fkey` FOREIGN KEY (`spaceId`) REFERENCES `Space`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProductSpaceSetting` ADD CONSTRAINT `ProductSpaceSetting_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProductSpaceSetting` ADD CONSTRAINT `ProductSpaceSetting_reorderUnitId_fkey` FOREIGN KEY (`reorderUnitId`) REFERENCES `ProductUnit`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProductSpaceSetting` ADD CONSTRAINT `ProductSpaceSetting_defaultLocationId_fkey` FOREIGN KEY (`defaultLocationId`) REFERENCES `Location`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ShoppingSnooze` ADD CONSTRAINT `ShoppingSnooze_spaceId_fkey` FOREIGN KEY (`spaceId`) REFERENCES `Space`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ShoppingSnooze` ADD CONSTRAINT `ShoppingSnooze_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Minimum stock is on by default in business spaces (BAUPLAN 6.1); existing ones get it too.
UPDATE `Space` SET `modules` = JSON_ARRAY_APPEND(`modules`, '$', 'minStock') WHERE `mode` = 'business' AND NOT JSON_CONTAINS(`modules`, '"minStock"');
