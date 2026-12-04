CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE "AuditLog"
ADD COLUMN "userAgent" TEXT,
ADD COLUMN "actorRole" TEXT,
ADD COLUMN "previousHash" TEXT,
ADD COLUMN "currentHash" TEXT;

CREATE UNIQUE INDEX "AuditLog_currentHash_key" ON "AuditLog"("currentHash");

ALTER TABLE "AuditLog"
DROP CONSTRAINT "AuditLog_userId_fkey";

ALTER TABLE "AuditLog"
ADD CONSTRAINT "AuditLog_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

DO $$
DECLARE
  audit_row RECORD;
  previous_hash TEXT := repeat('0', 64);
  current_hash TEXT;
BEGIN
  FOR audit_row IN
    SELECT id, "userId", action, "createdAt"
    FROM "AuditLog"
    ORDER BY "createdAt", id
  LOOP
    current_hash := encode(
      digest(
        previous_hash || '||' ||
        COALESCE(audit_row."userId", '00000000-0000-0000-0000-000000000000') || '||' ||
        audit_row.action || '||' ||
        audit_row."createdAt"::TEXT,
        'sha256'
      ),
      'hex'
    );

    UPDATE "AuditLog"
    SET "previousHash" = previous_hash,
        "currentHash" = current_hash
    WHERE id = audit_row.id;

    previous_hash := current_hash;
  END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION set_audit_log_hash()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  previous_hash TEXT;
  previous_created_at TIMESTAMP(3);
BEGIN
  PERFORM pg_advisory_xact_lock(347284901);

  SELECT "currentHash", "createdAt"
  INTO previous_hash, previous_created_at
  FROM "AuditLog"
  WHERE "currentHash" IS NOT NULL
  ORDER BY "createdAt" DESC, id DESC
  LIMIT 1;

  IF previous_created_at IS NOT NULL THEN
    NEW."createdAt" := GREATEST(NEW."createdAt", previous_created_at + INTERVAL '1 millisecond');
  END IF;

  NEW."previousHash" := COALESCE(previous_hash, repeat('0', 64));
  NEW."currentHash" := encode(
    digest(
      NEW."previousHash" || '||' ||
      COALESCE(NEW."userId", '00000000-0000-0000-0000-000000000000') || '||' ||
      NEW.action || '||' ||
      NEW."createdAt"::TEXT,
      'sha256'
    ),
    'hex'
  );

  RETURN NEW;
END
$$;

CREATE TRIGGER "AuditLog_hash_before_insert"
BEFORE INSERT ON "AuditLog"
FOR EACH ROW
EXECUTE FUNCTION set_audit_log_hash();

CREATE OR REPLACE FUNCTION reject_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'AuditLog entries are immutable';
END
$$;

CREATE TRIGGER "AuditLog_immutable"
BEFORE UPDATE OR DELETE ON "AuditLog"
FOR EACH ROW
EXECUTE FUNCTION reject_audit_log_mutation();
