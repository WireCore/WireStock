-- DropIndex
DROP INDEX `AuditEvent_targetUserId_idx` ON `AuditEvent`;

-- CreateIndex
CREATE INDEX `AuditEvent_targetUserId_targetKind_idx` ON `AuditEvent`(`targetUserId`, `targetKind`);
