-- CreateTable
CREATE TABLE `ShoppingItem` (
    `id` VARCHAR(36) NOT NULL,
    `spaceId` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NULL,
    `name` VARCHAR(255) NOT NULL,
    `quantity` DECIMAL(18, 3) NULL,
    `note` VARCHAR(1000) NULL,
    `createdById` VARCHAR(64) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `checkedAt` DATETIME(3) NULL,
    `checkedById` VARCHAR(64) NULL,
    `revision` INTEGER NOT NULL DEFAULT 1,

    INDEX `ShoppingItem_spaceId_checkedAt_idx`(`spaceId`, `checkedAt`),
    INDEX `ShoppingItem_productId_idx`(`productId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ShoppingItem` ADD CONSTRAINT `ShoppingItem_spaceId_fkey` FOREIGN KEY (`spaceId`) REFERENCES `Space`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ShoppingItem` ADD CONSTRAINT `ShoppingItem_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
