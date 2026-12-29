-- AlterTable
ALTER TABLE `Movement` MODIFY `type` ENUM('receive', 'consume', 'move', 'adjust', 'empty', 'container_move', 'migration', 'open') NOT NULL;

-- AlterTable
ALTER TABLE `Product` ADD COLUMN `openedLifeDays` INTEGER NULL;

-- AlterTable
ALTER TABLE `StockItem` ADD COLUMN `openedOn` DATE NULL;
