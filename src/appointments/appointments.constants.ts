import type { AppointmentStatus } from '../generated/prisma/client.js';

/**
 * Nome do índice único parcial do trio em aberto (comprador, anúncio,
 * avaliador), criado à mão na migration seller_approval (antes, na
 * add_appointments). O service
 * reconhece o P2002 por este nome; o e2e do pedido duplicado prova que ele
 * bate com o da migration.
 */
export const APPOINTMENT_OPEN_TRIPLET_INDEX = 'Appointment_open_triplet_key';

/** Estados "em andamento" do índice único parcial do trio (mesma lista da migration). */
export const OPEN_TRIPLET_STATUSES: AppointmentStatus[] = [
  'AWAITING_SELLER',
  'REQUESTED',
  'ACCEPTED',
  'AWAITING_PAYMENT',
  'PAID',
  'REPORT_SUBMITTED',
  'DISPUTED',
];

/**
 * Estados em que os participantes veem o endereço completo (meetingAddress):
 * do aceite em diante, e nunca num agendamento encerrado antes da avaliação.
 * É um Record para que um estado acrescentado ao enum não compile sem essa decisão.
 */
export const MEETING_ADDRESS_VISIBLE: Record<AppointmentStatus, boolean> = {
  AWAITING_SELLER: false,
  REQUESTED: false,
  ACCEPTED: true,
  AWAITING_PAYMENT: true,
  PAID: true,
  REPORT_SUBMITTED: true,
  DISPUTED: true,
  COMPLETED: true,
  DECLINED: false,
  CANCELLED: false,
  EXPIRED: false,
};

/** Horizonte máximo para agendar, em dias. */
export const MAX_ADVANCE_DAYS = 60;

/**
 * Máximo de pedidos que uma conta cria, como compradora, dentro da janela. O
 * limite por IP da rota é outro e não depende deste.
 */
export const APPOINTMENT_DAILY_MAX = 10;
export const APPOINTMENT_DAILY_WINDOW_HOURS = 24;
export const APPOINTMENT_DAILY_WINDOW_MS =
  APPOINTMENT_DAILY_WINDOW_HOURS * 3_600_000;

/** Prazos de cada etapa (docs/appointments-design.md, seções 4 e 11). */
export const SELLER_RESPONSE_WINDOW_MINUTES = 24 * 60;
export const INSPECTOR_RESPONSE_WINDOW_MINUTES = 24 * 60;
export const PAYMENT_WINDOW_MINUTES = 30;

/**
 * Antecedência do lembrete por e-mail de uma avaliação confirmada: entra na
 * fila quando falta este tempo para o horário, e só se ela foi confirmada com
 * pelo menos este tempo de antecedência.
 */
export const REMINDER_LEAD_HOURS = 24;

/*
 * Ocupam o horário do avaliador: ACCEPTED, AWAITING_PAYMENT e PAID (mesmos da
 * exclusion constraint), divididos abaixo em sem prazo e com prazo.
 */

/**
 * Ocupam o horário sem prazo: nunca são expirados nem tratados como livres,
 * mesmo com expiresAt preenchido.
 */
export const PERMANENT_SLOT_STATUSES: AppointmentStatus[] = [
  'ACCEPTED',
  'PAID',
];

/** Ocupam o horário E podem vencer. */
export const EXPIRING_SLOT_STATUSES: AppointmentStatus[] = ['AWAITING_PAYMENT'];

const EXPIRABLE = [
  'AWAITING_SELLER',
  'REQUESTED',
  'AWAITING_PAYMENT',
] as const satisfies readonly AppointmentStatus[];

/** Estados que têm prazo para a próxima etapa (derivado de EXPIRABLE_STATUSES). */
export type ExpirableStatus = (typeof EXPIRABLE)[number];

/**
 * Estados com prazo de expiração (expiresAt obrigatório; mesma lista do
 * Appointment_expires_chk).
 */
export const EXPIRABLE_STATUSES: readonly AppointmentStatus[] = EXPIRABLE;

/**
 * Estados que a transição do anúncio (pausar, vender, arquivar) cancela: os
 * mesmos em que algum participante pode cancelar (o spec confere contra a
 * máquina de estados).
 */
export const LISTING_CANCELLABLE_STATUSES: readonly AppointmentStatus[] = [
  'AWAITING_SELLER',
  'REQUESTED',
  'ACCEPTED',
  'AWAITING_PAYMENT',
];
