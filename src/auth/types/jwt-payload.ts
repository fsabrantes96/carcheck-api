import type { Request } from 'express';

export interface JwtPayload {
  sub: string;
  email: string;
  /**
   * O sessionVersion da conta na hora do login. Se a senha mudar depois, os
   * números deixam de bater e o token não vale mais. Um token sem o campo
   * (emitido antes dele existir) conta como 0.
   */
  ver?: number;
}

export type AuthenticatedRequest = Request & { user?: JwtPayload };
