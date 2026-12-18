import type { ClientSession } from 'mongodb';
import type { Connection } from 'mongoose';

export async function withOptionalTransaction<T>(
  connection: Connection,
  work: (session?: ClientSession) => Promise<T>,
): Promise<T> {
  const session = await connection.startSession();
  try {
    let result!: T;
    try {
      await session.withTransaction(async () => {
        result = await work(session as unknown as ClientSession);
      });
    } catch (error) {
      const message = String(
        error && typeof error === 'object' && 'message' in error
          ? (error as { message: unknown }).message
          : error,
      );
      if (
        message.includes('Transaction numbers are only allowed') ||
        message.includes('replica set') ||
        (error &&
          typeof error === 'object' &&
          'code' in error &&
          (error as { code?: number }).code === 20)
      ) {
        result = await work(undefined);
      } else {
        throw error;
      }
    }
    return result;
  } finally {
    await session.endSession();
  }
}

export function isTransientMongoError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as {
    code?: number;
    codeName?: string;
    hasErrorLabel?: (label: string) => boolean;
    errorLabelSet?: { has?: (label: string) => boolean };
  };
  if (err.code === 112 || err.codeName === 'WriteConflict') return true;
  if (typeof err.hasErrorLabel === 'function') {
    return (
      err.hasErrorLabel('TransientTransactionError') ||
      err.hasErrorLabel('UnknownTransactionCommitResult')
    );
  }
  return Boolean(
    err.errorLabelSet &&
      typeof err.errorLabelSet.has === 'function' &&
      err.errorLabelSet.has('TransientTransactionError'),
  );
}
