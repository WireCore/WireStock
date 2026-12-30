-- CreateTable
CREATE TABLE `ImportLine` (
    `importId` VARCHAR(36) NOT NULL,
    `line` INTEGER NOT NULL,
    `spaceId` VARCHAR(191) NOT NULL,
    `payloadHash` VARCHAR(64) NOT NULL,
    `result` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ImportLine_createdAt_idx`(`createdAt`),
    INDEX `ImportLine_spaceId_idx`(`spaceId`),
    PRIMARY KEY (`importId`, `line`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ImportLine` ADD CONSTRAINT `ImportLine_spaceId_fkey` FOREIGN KEY (`spaceId`) REFERENCES `Space`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
