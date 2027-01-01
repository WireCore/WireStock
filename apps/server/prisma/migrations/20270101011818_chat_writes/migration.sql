-- AlterTable
ALTER TABLE `ChatCall` ADD COLUMN `details` JSON NULL;

-- AlterTable
ALTER TABLE `Movement` ADD COLUMN `clientName` VARCHAR(64) NULL;

-- AlterTable
ALTER TABLE `ShoppingItem` ADD COLUMN `clientName` VARCHAR(64) NULL;
