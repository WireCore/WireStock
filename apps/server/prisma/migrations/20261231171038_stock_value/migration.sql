-- AlterTable
ALTER TABLE `KeptReturn` ADD COLUMN `value` DECIMAL(36, 4) NULL;

-- AlterTable
ALTER TABLE `Movement` ADD COLUMN `mergedFromId` VARCHAR(191) NULL,
    ADD COLUMN `projectValue` DECIMAL(36, 4) NULL;

-- CreateTable
CREATE TABLE `PriceChange` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `spaceId` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `kind` ENUM('receipt', 'start', 'correction', 'merge') NOT NULL,
    `seq` BIGINT NOT NULL,
    `price` DECIMAL(18, 4) NULL,
    `average` DECIMAL(18, 4) NULL,
    `fromId` VARCHAR(191) NULL,
    `note` VARCHAR(1000) NULL,
    `userId` VARCHAR(64) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL,

    INDEX `PriceChange_spaceId_productId_id_idx`(`spaceId`, `productId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `PriceChange` ADD CONSTRAINT `PriceChange_spaceId_fkey` FOREIGN KEY (`spaceId`) REFERENCES `Space`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PriceChange` ADD CONSTRAINT `PriceChange_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
