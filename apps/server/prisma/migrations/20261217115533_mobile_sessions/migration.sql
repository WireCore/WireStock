-- AlterTable
ALTER TABLE `Session` ADD COLUMN `clientKind` VARCHAR(16) NOT NULL DEFAULT 'web',
    ADD COLUMN `deviceLabel` VARCHAR(64) NULL;

-- CreateTable
CREATE TABLE `MobileConnectCode` (
    `id` VARCHAR(191) NOT NULL,
    `codeHash` BINARY(32) NOT NULL,
    `challenge` VARCHAR(43) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `MobileConnectCode_codeHash_key`(`codeHash`),
    INDEX `MobileConnectCode_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `MobileConnectCode` ADD CONSTRAINT `MobileConnectCode_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
