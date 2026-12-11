-- Endereço do avaliador: inteiro ou ausente (complement é livre).
-- O Prisma não enxerga o CHECK; não o remova sem atualizar o desenho.
ALTER TABLE "InspectorProfile"
  ADD COLUMN "addressStreet" TEXT,
  ADD COLUMN "addressNumber" TEXT,
  ADD COLUMN "addressComplement" TEXT,
  ADD COLUMN "addressNeighborhood" TEXT,
  ADD COLUMN "addressZipCode" TEXT,
  ADD CONSTRAINT "InspectorProfile_address_chk"
    CHECK (num_nonnulls("addressStreet", "addressNumber", "addressNeighborhood", "addressZipCode") IN (0, 4));
