-- CreateTable
CREATE TABLE `PurchaseOrder` (
    `id` VARCHAR(36) NOT NULL,
    `spaceId` VARCHAR(191) NOT NULL,
    `status` ENUM('draft', 'ordered', 'partial', 'delivered', 'cancelled') NOT NULL DEFAULT 'draft',
    `number` VARCHAR(32) NULL,
    `supplierId` VARCHAR(191) NOT NULL,
    `supplierName` VARCHAR(255) NULL,
    `customerNumber` VARCHAR(255) NULL,
    `deliveryOn` DATE NULL,
    `locationId` VARCHAR(191) NULL,
    `note` VARCHAR(1000) NULL,
    `createdById` VARCHAR(64) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `orderedById` VARCHAR(64) NULL,
    `orderedAt` DATETIME(3) NULL,
    `cancelledById` VARCHAR(64) NULL,
    `cancelledAt` DATETIME(3) NULL,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `PurchaseOrder_spaceId_createdAt_idx`(`spaceId`, `createdAt`),
    INDEX `PurchaseOrder_spaceId_status_idx`(`spaceId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PurchaseOrderLine` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(36) NOT NULL,
    `position` INTEGER NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `quantity` DECIMAL(18, 3) NOT NULL,
    `unitId` VARCHAR(191) NULL,
    `unitName` VARCHAR(32) NULL,
    `unitQuantity` DECIMAL(18, 3) NULL,
    `received` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    `closed` BOOLEAN NOT NULL DEFAULT false,
    `orderNumber` VARCHAR(255) NULL,
    `price` DECIMAL(18, 4) NULL,

    INDEX `PurchaseOrderLine_orderId_idx`(`orderId`),
    INDEX `PurchaseOrderLine_productId_idx`(`productId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OrderCounter` (
    `ownerKey` VARCHAR(200) NOT NULL,
    `year` INTEGER NOT NULL,
    `last` INTEGER NOT NULL,

    PRIMARY KEY (`ownerKey`, `year`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `PurchaseOrder` ADD CONSTRAINT `PurchaseOrder_spaceId_fkey` FOREIGN KEY (`spaceId`) REFERENCES `Space`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PurchaseOrder` ADD CONSTRAINT `PurchaseOrder_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `Supplier`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PurchaseOrder` ADD CONSTRAINT `PurchaseOrder_locationId_fkey` FOREIGN KEY (`locationId`) REFERENCES `Location`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PurchaseOrderLine` ADD CONSTRAINT `PurchaseOrderLine_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `PurchaseOrder`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PurchaseOrderLine` ADD CONSTRAINT `PurchaseOrderLine_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PurchaseOrderLine` ADD CONSTRAINT `PurchaseOrderLine_unitId_fkey` FOREIGN KEY (`unitId`) REFERENCES `ProductUnit`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
