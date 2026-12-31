-- AlterTable
ALTER TABLE `Movement` ADD COLUMN `orderLineId` VARCHAR(191) NULL,
    ADD COLUMN `receiptId` VARCHAR(36) NULL,
    ADD COLUMN `unitPrice` DECIMAL(18, 4) NULL;

-- CreateTable
CREATE TABLE `GoodsReceipt` (
    `id` VARCHAR(36) NOT NULL,
    `orderId` VARCHAR(36) NOT NULL,
    `userId` VARCHAR(64) NOT NULL,
    `deliveryNote` VARCHAR(255) NULL,
    `receivedOn` DATE NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `payloadHash` VARCHAR(64) NOT NULL,

    INDEX `GoodsReceipt_orderId_idx`(`orderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `GoodsReceipt` ADD CONSTRAINT `GoodsReceipt_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `PurchaseOrder`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Movement` ADD CONSTRAINT `Movement_receiptId_fkey` FOREIGN KEY (`receiptId`) REFERENCES `GoodsReceipt`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Movement` ADD CONSTRAINT `Movement_orderLineId_fkey` FOREIGN KEY (`orderLineId`) REFERENCES `PurchaseOrderLine`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
