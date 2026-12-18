import type { Connection } from 'mongoose';
import type { Db } from 'mongodb';

export function getDb(connection: Connection): Db {
  const db = connection.db;
  if (!db) {
    throw new Error('MongoDB is not connected');
  }
  return db as unknown as Db;
}
