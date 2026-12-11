-- Bairro, cidade e estado da avaliação: os três juntos ou nenhum.
-- O Prisma não enxerga o CHECK; não o remova sem atualizar o desenho.
ALTER TABLE "Appointment"
  ADD COLUMN "meetingNeighborhood" TEXT,
  ADD COLUMN "meetingCity" TEXT,
  ADD COLUMN "meetingState" TEXT,
  ADD CONSTRAINT "Appointment_meeting_area_chk"
    CHECK (num_nonnulls("meetingNeighborhood", "meetingCity", "meetingState") IN (0, 3));
