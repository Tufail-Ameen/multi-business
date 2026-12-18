import { HttpException } from '@nestjs/common';

/** Application error with Express-compatible `{ error: { code, message, details } }` shape. */
export class AppError extends HttpException {
  readonly code: string;
  readonly details: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super({ code, message, details }, status);
    this.code = code;
    this.details = details;
  }
}

export class TokenError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'TokenError';
    this.code = code;
  }
}
