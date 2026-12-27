import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class VerifiedEmailGuard implements CanActivate {
  constructor(readonly prisma: PrismaService) {}

  canActivate(_context: ExecutionContext): Promise<boolean> {
    return Promise.resolve(true);
  }
}
