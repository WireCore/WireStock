-- AlterTable
ALTER TABLE `ShoppingItem` ADD COLUMN `removedAt` DATETIME(3) NULL;

-- CreateIndex
CREATE INDEX `ShoppingItem_removedAt_idx` ON `ShoppingItem`(`removedAt`);
