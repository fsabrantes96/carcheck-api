import type { UserResponseDto } from '../dto/user-response.dto.js';

/**
 * O que o AuthService.login entrega ao controller. Não é o DTO da resposta: o
 * token vai só para o cookie de sessão, nunca para o corpo.
 */
export interface LoginSession {
  accessToken: string;
  user: UserResponseDto;
}
