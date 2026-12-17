-- CreateTable
CREATE TABLE `Product` (
    `id` VARCHAR(191) NOT NULL,
    `ownerUserId` VARCHAR(191) NULL,
    `organizationId` VARCHAR(191) NULL,
    `name` VARCHAR(255) NOT NULL,
    `category` VARCHAR(255) NULL,
    `tags` JSON NOT NULL,
    `baseUnit` VARCHAR(32) NOT NULL DEFAULT 'Stück',
    `manufacturer` VARCHAR(255) NULL,
    `manufacturerNumber` VARCHAR(255) NULL,
    `tracking` VARCHAR(16) NOT NULL DEFAULT 'none',
    `shelfLifeDays` INTEGER NULL,
    `wcpdProductId` VARCHAR(64) NULL,
    `imageFileId` VARCHAR(64) NULL,
    `searchText` TEXT NOT NULL,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `deletedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Product_ownerUserId_idx`(`ownerUserId`),
    INDEX `Product_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ProductCode` (
    `id` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `code` VARCHAR(64) NOT NULL,
    `ownerKey` VARCHAR(200) NOT NULL,

    INDEX `ProductCode_productId_idx`(`productId`),
    UNIQUE INDEX `ProductCode_ownerKey_code_key`(`ownerKey`, `code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Product` ADD CONSTRAINT `Product_ownerUserId_fkey` FOREIGN KEY (`ownerUserId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Product` ADD CONSTRAINT `Product_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `Organization`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProductCode` ADD CONSTRAINT `ProductCode_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
