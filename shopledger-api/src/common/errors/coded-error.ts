import { AppError } from './app-error.js';

export function throwCoded(error: unknown): never {
  if (error instanceof AppError) throw error;
  if (
    error &&
    typeof error === 'object' &&
    'status' in error &&
    'code' in error
  ) {
    const coded = error as {
      status: number;
      code: string;
      message: string;
      details?: Record<string, unknown>;
    };
    throw new AppError(
      coded.status,
      coded.code,
      coded.message,
      coded.details || {},
    );
  }
  throw error;
}

export function codedError(
  status: number,
  code: string,
  message: string,
  details: Record<string, unknown> = {},
): AppError {
  return new AppError(status, code, message, details);
}
