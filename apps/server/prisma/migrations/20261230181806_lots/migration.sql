-- AlterTable
ALTER TABLE `CountLine` MODIFY `skipped` ENUM('NEGATIVE', 'COUNTED_LATER', 'SERIAL_ELSEWHERE') NULL;

-- AlterTable
ALTER TABLE `Movement` ADD COLUMN `lotId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `StockItem` ADD COLUMN `lotId` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `Lot` (
    `id` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `kind` ENUM('batch', 'serial') NOT NULL,
    -- Case does not matter in a batch or serial number, accents do.
    `code` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_as_ci NOT NULL,
    `expiresOn` DATE NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Lot_code_idx`(`code`),
    UNIQUE INDEX `Lot_productId_code_key`(`productId`, `code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `StockItem_productId_lotId_idx` ON `StockItem`(`productId`, `lotId`);

-- AddForeignKey
ALTER TABLE `Lot` ADD CONSTRAINT `Lot_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockItem` ADD CONSTRAINT `StockItem_lotId_fkey` FOREIGN KEY (`lotId`) REFERENCES `Lot`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Movement` ADD CONSTRAINT `Movement_lotId_fkey` FOREIGN KEY (`lotId`) REFERENCES `Lot`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
