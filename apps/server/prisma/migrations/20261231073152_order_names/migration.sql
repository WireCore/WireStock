-- AlterTable
ALTER TABLE `PurchaseOrder` ADD COLUMN `createHash` CHAR(64) NULL,
    ADD COLUMN `updateHash` CHAR(64) NULL;

-- AlterTable
ALTER TABLE `PurchaseOrderLine` ADD COLUMN `baseUnit` VARCHAR(32) NULL,
    ADD COLUMN `productName` VARCHAR(255) NULL;
