-- CreateTable
CREATE TABLE `ContractEvent` (
    `id` VARCHAR(191) NOT NULL,
    `issuer` VARCHAR(255) NOT NULL,
    `eventId` VARCHAR(191) NOT NULL,
    `scopeKey` VARCHAR(200) NOT NULL,
    `sequence` BIGINT NOT NULL,
    `type` VARCHAR(48) NOT NULL,
    `appliedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ContractEvent_issuer_scopeKey_sequence_idx`(`issuer`, `scopeKey`, `sequence`),
    UNIQUE INDEX `ContractEvent_issuer_eventId_key`(`issuer`, `eventId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Suspension` (
    `ownerKey` VARCHAR(64) NOT NULL,
    `since` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`ownerKey`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
