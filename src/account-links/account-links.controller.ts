import { Controller } from '@nestjs/common';
import { AccountLinksService } from './account-links.service.js';

/** Rotas dos links da conta. */
@Controller('auth/email-verification')
export class AccountLinksController {
  constructor(private readonly links: AccountLinksService) {}
}
