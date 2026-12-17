/*
  Warnings:

  - A unique constraint covering the columns `[membershipKey]` on the table `TeamMember` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE `Team` ADD COLUMN `memberCount` INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `TeamMember` ADD COLUMN `membershipKey` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `User` ADD COLUMN `locale` VARCHAR(8) NOT NULL DEFAULT 'de';

-- CreateIndex
CREATE UNIQUE INDEX `TeamMember_membershipKey_key` ON `TeamMember`(`membershipKey`);
