-- AlterTable
ALTER TABLE `Movement` ADD COLUMN `countSessionId` VARCHAR(36) NULL,
    ADD COLUMN `rowChanges` JSON NULL;

-- CreateTable
CREATE TABLE `CountSession` (
    `id` VARCHAR(36) NOT NULL,
    `spaceId` VARCHAR(191) NOT NULL,
    `status` ENUM('running', 'submitted', 'closed', 'cancelled') NOT NULL DEFAULT 'running',
    `wholeSpace` BOOLEAN NOT NULL,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `startedById` VARCHAR(64) NOT NULL,
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `submittedById` VARCHAR(64) NULL,
    `submittedAt` DATETIME(3) NULL,
    `closedById` VARCHAR(64) NULL,
    `closedAt` DATETIME(3) NULL,
    `countedLines` INTEGER NULL,
    `totalLines` INTEGER NULL,
    `differences` INTEGER NULL,

    INDEX `CountSession_spaceId_status_idx`(`spaceId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CountPlace` (
    `sessionId` VARCHAR(36) NOT NULL,
    `locationId` VARCHAR(191) NOT NULL,
    `root` BOOLEAN NOT NULL,

    INDEX `CountPlace_locationId_idx`(`locationId`),
    PRIMARY KEY (`sessionId`, `locationId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CountEntry` (
    `id` VARCHAR(36) NOT NULL,
    `seq` BIGINT NOT NULL AUTO_INCREMENT,
    `sessionId` VARCHAR(36) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `locationId` VARCHAR(191) NOT NULL,
    `quantity` DECIMAL(18, 3) NOT NULL,
    `rows` JSON NULL,
    `unitName` VARCHAR(32) NULL,
    `unitFactor` DECIMAL(18, 3) NULL,
    `unitQuantity` DECIMAL(18, 3) NULL,
    `expectedSeen` DECIMAL(18, 3) NULL,
    `userId` VARCHAR(64) NOT NULL,
    `countedAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `payloadHash` VARCHAR(64) NOT NULL,

    UNIQUE INDEX `CountEntry_seq_key`(`seq`),
    INDEX `CountEntry_sessionId_idx`(`sessionId`),
    INDEX `CountEntry_productId_locationId_countedAt_idx`(`productId`, `locationId`, `countedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CountLine` (
    `sessionId` VARCHAR(36) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `locationId` VARCHAR(191) NOT NULL,
    `expected` DECIMAL(18, 3) NULL,
    `counted` DECIMAL(18, 3) NULL,
    `correction` DECIMAL(18, 3) NULL,
    `skipped` ENUM('NEGATIVE', 'COUNTED_LATER') NULL,
    `rows` JSON NOT NULL,

    PRIMARY KEY (`sessionId`, `productId`, `locationId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `Movement_spaceId_createdAt_idx` ON `Movement`(`spaceId`, `createdAt`);

-- AddForeignKey
ALTER TABLE `Movement` ADD CONSTRAINT `Movement_countSessionId_fkey` FOREIGN KEY (`countSessionId`) REFERENCES `CountSession`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CountSession` ADD CONSTRAINT `CountSession_spaceId_fkey` FOREIGN KEY (`spaceId`) REFERENCES `Space`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CountPlace` ADD CONSTRAINT `CountPlace_sessionId_fkey` FOREIGN KEY (`sessionId`) REFERENCES `CountSession`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CountPlace` ADD CONSTRAINT `CountPlace_locationId_fkey` FOREIGN KEY (`locationId`) REFERENCES `Location`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CountEntry` ADD CONSTRAINT `CountEntry_sessionId_fkey` FOREIGN KEY (`sessionId`) REFERENCES `CountSession`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CountEntry` ADD CONSTRAINT `CountEntry_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CountEntry` ADD CONSTRAINT `CountEntry_locationId_fkey` FOREIGN KEY (`locationId`) REFERENCES `Location`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CountLine` ADD CONSTRAINT `CountLine_sessionId_fkey` FOREIGN KEY (`sessionId`) REFERENCES `CountSession`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CountLine` ADD CONSTRAINT `CountLine_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CountLine` ADD CONSTRAINT `CountLine_locationId_fkey` FOREIGN KEY (`locationId`) REFERENCES `Location`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Stock counts are on by default in business spaces (BAUPLAN 6.1); existing ones get them too.
UPDATE `Space` SET `modules` = JSON_ARRAY_APPEND(`modules`, '$', 'inventory') WHERE `mode` = 'business' AND NOT JSON_CONTAINS(`modules`, '"inventory"');
