-- DropForeignKey
ALTER TABLE `Space` DROP FOREIGN KEY `Space_organizationId_fkey`;

-- DropForeignKey
ALTER TABLE `Space` DROP FOREIGN KEY `Space_ownerUserId_fkey`;

-- AddForeignKey
ALTER TABLE `Space` ADD CONSTRAINT `Space_ownerUserId_fkey` FOREIGN KEY (`ownerUserId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Space` ADD CONSTRAINT `Space_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `Organization`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
