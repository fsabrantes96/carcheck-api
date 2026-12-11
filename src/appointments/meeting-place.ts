/** O que o pedido lê do perfil do avaliador para copiar o local. */
export const MEETING_PLACE_SELECT = {
  city: true,
  state: true,
  addressStreet: true,
  addressNumber: true,
  addressComplement: true,
  addressNeighborhood: true,
  addressZipCode: true,
} as const;

type InspectorPlace = {
  city: string;
  state: string;
  addressStreet: string | null;
  addressNumber: string | null;
  addressComplement: string | null;
  addressNeighborhood: string | null;
  addressZipCode: string | null;
};

/** As colunas do agendamento com a cópia do local. */
export type MeetingPlace = {
  meetingAddress: string;
  meetingNeighborhood: string;
  meetingCity: string;
  meetingState: string;
};

/**
 * O local da avaliação, copiado do perfil do avaliador no pedido
 * (docs/appointments-design.md, seção 11), ou null se o perfil não tem
 * endereço. O endereço vira um texto só, que não muda depois.
 */
export function meetingPlaceFrom(profile: InspectorPlace): MeetingPlace | null {
  const {
    city,
    state,
    addressStreet,
    addressNumber,
    addressComplement,
    addressNeighborhood,
    addressZipCode,
  } = profile;
  // O CHECK InspectorProfile_address_chk garante todos ou nenhum.
  if (
    addressStreet === null ||
    addressNumber === null ||
    addressNeighborhood === null ||
    addressZipCode === null
  )
    return null;

  // No perfil, o CEP tem só os 8 dígitos.
  const zipCode = `${addressZipCode.slice(0, 5)}-${addressZipCode.slice(5)}`;
  const parts = [
    addressStreet,
    addressNumber,
    addressComplement,
    addressNeighborhood,
    `${city} - ${state}`,
    `CEP ${zipCode}`,
  ];
  return {
    meetingAddress: parts.filter((part) => part !== null).join(', '),
    meetingNeighborhood: addressNeighborhood,
    meetingCity: city,
    meetingState: state,
  };
}
