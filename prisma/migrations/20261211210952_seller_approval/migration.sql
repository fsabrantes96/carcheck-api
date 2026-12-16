ALTER TABLE "Appointment" ADD COLUMN     "sellerAcceptedAt" TIMESTAMPTZ(3),
ALTER COLUMN "status" SET DEFAULT 'AWAITING_SELLER';

CREATE UNIQUE INDEX "Appointment_open_triplet_key_new"
  ON "Appointment" ("buyerId", "listingId", "inspectorUserId")
  WHERE ("status" IN ('AWAITING_SELLER', 'REQUESTED', 'ACCEPTED', 'AWAITING_PAYMENT', 'PAID', 'REPORT_SUBMITTED', 'DISPUTED'));
DROP INDEX "Appointment_open_triplet_key";
ALTER INDEX "Appointment_open_triplet_key_new" RENAME TO "Appointment_open_triplet_key";

ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_expires_chk_new" CHECK (
  ("status" NOT IN ('AWAITING_SELLER', 'REQUESTED', 'AWAITING_PAYMENT') OR "expiresAt" IS NOT NULL)
  AND ("status" <> 'ACCEPTED' OR "expiresAt" IS NULL)
);
ALTER TABLE "Appointment" DROP CONSTRAINT "Appointment_expires_chk";
ALTER TABLE "Appointment" RENAME CONSTRAINT "Appointment_expires_chk_new" TO "Appointment_expires_chk";
