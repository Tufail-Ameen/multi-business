import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { AppError, TokenError } from '../errors/app-error.js';

type ErrorBody = {
  error: {
    code: string;
    message: string;
    details: Record<string, unknown>;
  };
};

@Catch()
export class ExpressErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(ExpressErrorFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();

    if (exception instanceof TokenError) {
      res.status(HttpStatus.UNAUTHORIZED).json({
        error: { code: exception.code, message: exception.message, details: {} },
      } satisfies ErrorBody);
      return;
    }

    if (exception instanceof AppError) {
      const status = exception.getStatus();
      res.status(status).json({
        error: {
          code: exception.code,
          message:
            status >= 500
              ? 'An unexpected server error occurred'
              : exception.message,
          details: exception.details ?? {},
        },
      } satisfies ErrorBody);
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const message =
        typeof body === 'string'
          ? body
          : Array.isArray((body as { message?: unknown }).message)
            ? ((body as { message: string[] }).message).join('; ')
            : String(
                (body as { message?: string }).message ?? exception.message,
              );
      const code =
        typeof body === 'object' &&
        body !== null &&
        typeof (body as { code?: unknown }).code === 'string'
          ? (body as { code: string }).code
          : status === HttpStatus.NOT_FOUND
            ? 'ROUTE_NOT_FOUND'
            : status === HttpStatus.BAD_REQUEST
              ? 'VALIDATION_ERROR'
              : status === HttpStatus.UNAUTHORIZED
                ? 'AUTHENTICATION_REQUIRED'
                : status === HttpStatus.FORBIDDEN
                  ? 'PERMISSION_DENIED'
                  : 'HTTP_ERROR';

      res.status(status).json({
        error: {
          code,
          message:
            status >= 500 ? 'An unexpected server error occurred' : message,
          details:
            typeof body === 'object' &&
            body !== null &&
            typeof (body as { details?: unknown }).details === 'object' &&
            (body as { details: Record<string, unknown> }).details
              ? (body as { details: Record<string, unknown> }).details
              : {},
        },
      } satisfies ErrorBody);
      return;
    }

    if (
      exception instanceof SyntaxError &&
      'status' in exception &&
      (exception as SyntaxError & { status?: number }).status === 400 &&
      'body' in exception
    ) {
      res.status(HttpStatus.BAD_REQUEST).json({
        error: {
          code: 'INVALID_JSON',
          message: 'Request body contains invalid JSON',
          details: {},
        },
      } satisfies ErrorBody);
      return;
    }

    this.logger.error(exception);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected server error occurred',
        details: {},
      },
    } satisfies ErrorBody);
  }
}
