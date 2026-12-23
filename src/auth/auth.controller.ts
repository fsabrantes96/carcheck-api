import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import {
  ApiBodyErrorResponses,
  ApiCommonErrorResponses,
  ApiOperationId,
  throttleDescription,
  UNAUTHORIZED_OR_DELETED_ACCOUNT_DESCRIPTION,
} from '../common/swagger/api-responses.js';
import { AUTH_THROTTLE } from '../common/throttler/throttler.config.js';
import {
  SESSION_COOKIE_CONFIG,
  sessionCookieName,
} from '../config/session-cookie-config.js';
import type { SessionCookieConfig } from '../config/session-cookie-config.js';
import { AuthService } from './auth.service.js';
import { CurrentUser } from './current-user.decorator.js';
import { CurrentUserResponseDto } from './dto/current-user-response.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { LoginResponseDto } from './dto/login-response.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { UserResponseDto } from './dto/user-response.dto.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { sessionCookieOptions } from './session-cookie.js';
import type { JwtPayload } from './types/jwt-payload.js';

const NO_STORE_HEADER = {
  description: 'no-store: a resposta não deve ser guardada em cache',
  schema: { type: 'string' },
};

@ApiTags('auth')
@ApiCommonErrorResponses()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(SESSION_COOKIE_CONFIG)
    private readonly cookie: SessionCookieConfig,
  ) {}

  @Post('register')
  @ApiOperationId('registerUser')
  @Throttle(AUTH_THROTTLE)
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: throttleDescription(AUTH_THROTTLE.default.limit),
  })
  @ApiCreatedResponse({ type: UserResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Dados inválidos (lista em errors) ou corpo malformado',
  })
  @ApiBodyErrorResponses()
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'E-mail já cadastrado',
  })
  register(@Body() dto: RegisterDto): Promise<UserResponseDto> {
    return this.auth.register(dto);
  }

  @Post('login')
  @ApiOperationId('login')
  @Throttle(AUTH_THROTTLE)
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: throttleDescription(AUTH_THROTTLE.default.limit),
  })
  @HttpCode(200)
  // A resposta leva o token (no cookie): não fica em cache.
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    type: LoginResponseDto,
    headers: {
      'Set-Cookie': {
        description: `Cookie de sessão com o JWT: HttpOnly, SameSite=Strict, Path=/, sem Domain e com Max-Age igual à duração do token. Nome ${sessionCookieName(true)}, com Secure; em desenvolvimento em http (COOKIE_SECURE=false), ${sessionCookieName(false)}, sem Secure`,
        schema: { type: 'string' },
      },
      'Cache-Control': NO_STORE_HEADER,
    },
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Dados inválidos (lista em errors) ou corpo malformado',
  })
  @ApiBodyErrorResponses()
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: 'E-mail ou senha inválidos',
  })
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResponseDto> {
    const session = await this.auth.login(dto);
    // Só depois do sucesso: um login que falha não grava cookie.
    res.cookie(this.cookie.name, session.accessToken, {
      ...sessionCookieOptions(this.cookie),
      // O Express recebe milissegundos e escreve o Max-Age em segundos.
      maxAge: this.cookie.maxAgeSeconds * 1000,
    });
    // Campo a campo: o token da sessão não pode chegar ao corpo.
    return { user: session.user };
  }

  // Sem guard de propósito: quem está com a sessão vencida precisa sair. Só
  // apaga o cookie do navegador; o JWT continua valendo até vencer (risco 10).
  @Post('logout')
  @ApiOperationId('logout')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  @ApiNoContentResponse({
    description:
      'Cookie de sessão apagado (responde igual sem cookie ou com cookie inválido). Não revoga o token',
    headers: {
      'Set-Cookie': {
        description:
          'O cookie de sessão vazio e vencido, com o mesmo nome e os mesmos atributos do login',
        schema: { type: 'string' },
      },
      'Cache-Control': NO_STORE_HEADER,
    },
  })
  logout(@Res({ passthrough: true }) res: Response): void {
    res.clearCookie(this.cookie.name, sessionCookieOptions(this.cookie));
  }

  @Get('me')
  @ApiOperationId('getCurrentUser')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('session')
  // Dados pessoais e roles: não ficam em cache (o filtro de erros já faz o
  // mesmo nas respostas de erro).
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    type: CurrentUserResponseDto,
    headers: {
      'Cache-Control': {
        description: 'no-store: a resposta não deve ser guardada em cache',
        schema: { type: 'string' },
      },
    },
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_OR_DELETED_ACCOUNT_DESCRIPTION,
  })
  me(@CurrentUser() user: JwtPayload): Promise<CurrentUserResponseDto> {
    return this.auth.me(user.sub);
  }
}
