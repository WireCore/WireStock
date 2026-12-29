-- AlterTable
ALTER TABLE `Movement` ADD COLUMN `unitName` VARCHAR(32) NULL,
    ADD COLUMN `unitQuantity` DECIMAL(18, 3) NULL;

-- AlterTable
ALTER TABLE `ProductCode` ADD COLUMN `unitId` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `ProductUnit` (
    `id` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(32) NOT NULL,
    `factor` DECIMAL(18, 3) NOT NULL,

    UNIQUE INDEX `ProductUnit_productId_name_key`(`productId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `ProductCode_unitId_idx` ON `ProductCode`(`unitId`);

-- AddForeignKey
ALTER TABLE `ProductUnit` ADD CONSTRAINT `ProductUnit_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProductCode` ADD CONSTRAINT `ProductCode_unitId_fkey` FOREIGN KEY (`unitId`) REFERENCES `ProductUnit`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Units are on by default in business spaces (BAUPLAN 6.1); existing ones get them too.
UPDATE `Space` SET `modules` = JSON_ARRAY_APPEND(`modules`, '$', 'units') WHERE `mode` = 'business' AND NOT JSON_CONTAINS(`modules`, '"units"');
