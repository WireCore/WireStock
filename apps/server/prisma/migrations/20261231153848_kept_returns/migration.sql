-- CreateTable
CREATE TABLE `KeptReturn` (
    `id` VARCHAR(36) NOT NULL,
    `projectId` VARCHAR(36) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `takenFromId` VARCHAR(191) NOT NULL,
    `quantity` DECIMAL(18, 3) NOT NULL,
    `rowChanges` JSON NOT NULL,

    INDEX `KeptReturn_projectId_productId_idx`(`projectId`, `productId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `KeptReturn` ADD CONSTRAINT `KeptReturn_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `KeptReturn` ADD CONSTRAINT `KeptReturn_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `KeptReturn` ADD CONSTRAINT `KeptReturn_takenFromId_fkey` FOREIGN KEY (`takenFromId`) REFERENCES `Space`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
