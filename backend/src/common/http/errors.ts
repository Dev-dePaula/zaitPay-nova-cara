import { HttpException, HttpStatus } from '@nestjs/common';

/** Erros de domínio com código estável para o frontend/integradores tratarem. */
export class DomainError extends HttpException {
  constructor(
    public readonly code: string,
    message: string,
    status: HttpStatus = HttpStatus.UNPROCESSABLE_ENTITY,
  ) {
    super({ statusCode: status, code, message }, status);
  }
}

export class InsufficientFundsError extends DomainError {
  constructor() {
    super('INSUFFICIENT_FUNDS', 'Saldo insuficiente');
  }
}

export class IdempotencyConflictError extends DomainError {
  constructor() {
    super('IDEMPOTENCY_KEY_REUSED', 'Idempotency-Key já usada com dados diferentes', HttpStatus.CONFLICT);
  }
}

export class LimitExceededError extends DomainError {
  constructor() {
    super('DAILY_LIMIT_EXCEEDED', 'Limite diário de saídas excedido');
  }
}

export class StepUpRequiredError extends DomainError {
  constructor(code: 'TWO_FACTOR_SETUP_REQUIRED' | 'TWO_FACTOR_CODE_REQUIRED' | 'TWO_FACTOR_CODE_INVALID') {
    const msg = {
      TWO_FACTOR_SETUP_REQUIRED: 'Ative a autenticação em dois fatores para movimentar dinheiro',
      TWO_FACTOR_CODE_REQUIRED: 'Informe o código do autenticador',
      TWO_FACTOR_CODE_INVALID: 'Código do autenticador inválido ou já utilizado',
    }[code];
    super(code, msg, HttpStatus.FORBIDDEN);
  }
}
