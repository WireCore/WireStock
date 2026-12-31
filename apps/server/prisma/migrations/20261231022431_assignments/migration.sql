-- AlterTable
ALTER TABLE `CountLine` MODIFY `skipped` ENUM('NEGATIVE', 'COUNTED_LATER', 'SERIAL_ELSEWHERE', 'SERIAL_ISSUED') NULL;

-- AlterTable
ALTER TABLE `Movement` MODIFY `type` ENUM('receive', 'consume', 'move', 'adjust', 'empty', 'container_move', 'migration', 'open', 'issue', 'return') NOT NULL;

-- CreateTable
CREATE TABLE `Assignment` (
    `id` VARCHAR(36) NOT NULL,
    `returnMovementId` VARCHAR(36) NULL,
    `spaceId` VARCHAR(191) NOT NULL,
    `lotId` VARCHAR(191) NOT NULL,
    `openLotId` VARCHAR(191) NULL,
    `userId` VARCHAR(191) NULL,
    `personName` VARCHAR(255) NOT NULL,
    `dueOn` DATE NULL,
    `note` VARCHAR(1000) NULL,
    `issuedAt` DATETIME(3) NOT NULL,
    `returnedAt` DATETIME(3) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Assignment_returnMovementId_key`(`returnMovementId`),
    UNIQUE INDEX `Assignment_openLotId_key`(`openLotId`),
    INDEX `Assignment_spaceId_returnedAt_idx`(`spaceId`, `returnedAt`),
    INDEX `Assignment_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Assignment` ADD CONSTRAINT `Assignment_id_fkey` FOREIGN KEY (`id`) REFERENCES `Movement`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Assignment` ADD CONSTRAINT `Assignment_returnMovementId_fkey` FOREIGN KEY (`returnMovementId`) REFERENCES `Movement`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Assignment` ADD CONSTRAINT `Assignment_spaceId_fkey` FOREIGN KEY (`spaceId`) REFERENCES `Space`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Assignment` ADD CONSTRAINT `Assignment_lotId_fkey` FOREIGN KEY (`lotId`) REFERENCES `Lot`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
