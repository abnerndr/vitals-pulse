-- AlterEnum
ALTER TYPE "ItemStatus" ADD VALUE 'QUEUED';

-- CreateEnum
CREATE TYPE "FieldScope" AS ENUM ('URL', 'ORIGIN');

-- Rename columns, keeping data: INP always came from field data; "ttfbMs" was the lab
-- server-response-time audit.
ALTER TABLE "pagespeed_runs" RENAME COLUMN "inpMs" TO "fieldInpMs";
ALTER TABLE "pagespeed_runs" RENAME COLUMN "ttfbMs" TO "serverResponseMs";

-- AlterTable (old runs keep fieldScope NULL: their scope is unknown)
ALTER TABLE "pagespeed_runs"
  ADD COLUMN "fieldLcpMs" DOUBLE PRECISION,
  ADD COLUMN "fieldCls" DOUBLE PRECISION,
  ADD COLUMN "fieldFcpMs" DOUBLE PRECISION,
  ADD COLUMN "fieldTtfbMs" DOUBLE PRECISION,
  ADD COLUMN "fieldScope" "FieldScope",
  ADD COLUMN "scheduledFor" TIMESTAMP(3),
  ADD COLUMN "sampleCount" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "samplesJson" JSONB,
  ADD COLUMN "lighthouseVersion" TEXT,
  ADD COLUMN "fetchTime" TIMESTAMP(3),
  ADD COLUMN "runWarnings" JSONB;
