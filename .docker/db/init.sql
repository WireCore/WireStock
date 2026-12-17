-- Runs once on the first start of wirestock_db. The integration tests and the
-- Myventory probe use their own databases so that they never touch development data.
CREATE DATABASE IF NOT EXISTS wirestock_test;
CREATE DATABASE IF NOT EXISTS myventory_probe;
CREATE DATABASE IF NOT EXISTS myventory_probe_test;
GRANT ALL PRIVILEGES ON wirestock_test.* TO 'wirestock'@'%';
GRANT ALL PRIVILEGES ON myventory_probe.* TO 'wirestock'@'%';
GRANT ALL PRIVILEGES ON myventory_probe_test.* TO 'wirestock'@'%';
-- `prisma migrate dev` creates and drops a shadow database of this name.
GRANT ALL PRIVILEGES ON `prisma\_migrate\_shadow\_db\_%`.* TO 'wirestock'@'%';
