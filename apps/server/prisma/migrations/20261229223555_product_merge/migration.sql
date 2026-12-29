-- AlterTable
ALTER TABLE `Movement` ADD COLUMN `mergedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `Product` ADD COLUMN `mergedIntoId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `StockItem` ADD COLUMN `joinedQuantity` DECIMAL(18, 3) NULL;

-- CreateIndex
CREATE INDEX `Movement_spaceId_mergedAt_idx` ON `Movement`(`spaceId`, `mergedAt`);

-- AddForeignKey
ALTER TABLE `Product` ADD CONSTRAINT `Product_mergedIntoId_fkey` FOREIGN KEY (`mergedIntoId`) REFERENCES `Product`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
