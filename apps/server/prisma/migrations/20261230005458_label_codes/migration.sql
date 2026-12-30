-- DropIndex
DROP INDEX `Location_spaceId_code_key` ON `Location`;

-- AlterTable
ALTER TABLE `Product` ADD COLUMN `labelCode` VARCHAR(64) NULL;

-- CreateIndex
CREATE UNIQUE INDEX `Location_code_key` ON `Location`(`code`);

-- CreateIndex
CREATE UNIQUE INDEX `Product_labelCode_key` ON `Product`(`labelCode`);
