import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Db } from 'mongodb';
import type { Connection } from 'mongoose';
import { codedError } from '../common/errors/coded-error.js';
import { getDb } from '../database/mongo.js';

const ALLOWED_MIME: Record<string, string> = Object.freeze({
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
});

const MIME_FROM_EXT: Record<string, string> = Object.freeze({
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
});

export const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;
const PRODUCT_IMAGES = 'product_images';

export function uploadsRoot() {
  if (process.env.UPLOADS_DIR) return process.env.UPLOADS_DIR;
  const local = path.join(import.meta.dirname, '..', '..', 'uploads');
  const legacy = path.resolve(
    import.meta.dirname,
    '..',
    '..',
    '..',
    'node-learning',
    'uploads',
  );
  if (!existsSync(local) && existsSync(legacy)) return legacy;
  return local;
}

export function isAllowedImageUrl(value: unknown): boolean {
  const url = String(value || '').trim();
  if (!url) return false;
  if (url.startsWith('/uploads/')) return !url.includes('..');
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function parseStoredImagePath(imageUrl: unknown) {
  const url = String(imageUrl || '').trim();
  const match = url.match(/^\/uploads\/products\/([^/]+)\/([^/]+)$/);
  if (!match) return null;
  const businessId = match[1];
  const filename = match[2];
  if (
    businessId.includes('..') ||
    filename.includes('..') ||
    !/^[A-Za-z0-9._-]+$/.test(businessId) ||
    !/^[A-Za-z0-9._-]+$/.test(filename)
  ) {
    return null;
  }
  return {
    businessId,
    filename,
    key: `${businessId}/${filename}`,
  };
}

function mimeFromFilename(filename: string) {
  const ext = path.extname(String(filename || '')).slice(1).toLowerCase();
  return MIME_FROM_EXT[ext] || 'application/octet-stream';
}

function toBuffer(data: unknown): Buffer | null {
  if (!data) return null;
  if (Buffer.isBuffer(data)) return data;
  if (typeof data === 'object' && data !== null && 'buffer' in data) {
    return Buffer.from((data as { buffer: ArrayBuffer }).buffer);
  }
  return null;
}

export function parseImageBase64(imageBase64: unknown, mimeType: unknown) {
  const raw = String(imageBase64 || '').trim();
  if (!raw) return null;

  const dataUrl = raw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/i);
  if (dataUrl) {
    return {
      mimeType: dataUrl[1].toLowerCase(),
      buffer: Buffer.from(dataUrl[2], 'base64'),
    };
  }

  const mime = String(mimeType || '')
    .trim()
    .toLowerCase();
  if (!mime) return null;
  return {
    mimeType: mime,
    buffer: Buffer.from(raw, 'base64'),
  };
}

@Injectable()
export class ProductImageService {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  private db(): Db {
    return getDb(this.connection);
  }

  private async writeDiskCopy(
    businessId: string,
    filename: string,
    buffer: Buffer,
  ) {
    const dir = path.join(uploadsRoot(), 'products', String(businessId));
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, filename), buffer);
  }

  async saveProductImageBuffer({
    businessId,
    productId,
    mimeType,
    buffer,
  }: {
    businessId: string;
    productId: unknown;
    mimeType: string;
    buffer: Buffer;
  }) {
    const ext = ALLOWED_MIME[mimeType];
    if (!ext) {
      throw codedError(
        400,
        'INVALID_IMAGE_TYPE',
        'Unsupported image type. Use jpeg, png, webp, or gif',
      );
    }
    if (!buffer || !buffer.length) {
      throw codedError(400, 'VALIDATION_ERROR', 'Image data is empty');
    }
    if (buffer.length > MAX_IMAGE_BYTES) {
      throw codedError(400, 'IMAGE_TOO_LARGE', 'Image must be 1.5MB or smaller');
    }

    const filename = `${productId}-${randomBytes(8).toString('hex')}.${ext}`;
    const key = `${businessId}/${filename}`;
    await this.db().collection(PRODUCT_IMAGES).insertOne({
      key,
      businessId,
      productId,
      filename,
      mimeType,
      data: buffer,
      createdAt: new Date(),
    });

    try {
      await this.writeDiskCopy(businessId, filename, buffer);
    } catch {
      // Read-only FS — MongoDB is the source of truth.
    }

    return `/uploads/products/${businessId}/${filename}`;
  }

  private async removeLocalProductImage(imageUrl: unknown) {
    const parsed = parseStoredImagePath(imageUrl);
    if (!parsed) return;

    const abs = path.resolve(
      uploadsRoot(),
      'products',
      parsed.businessId,
      parsed.filename,
    );
    const root = path.resolve(uploadsRoot());
    if (abs !== root && !abs.startsWith(root + path.sep)) return;
    await unlink(abs).catch(() => {});
  }

  async removeProductImage(imageUrl: unknown) {
    const parsed = parseStoredImagePath(imageUrl);
    if (parsed) {
      await this.db().collection(PRODUCT_IMAGES).deleteOne({ key: parsed.key });
    }
    await this.removeLocalProductImage(imageUrl);
  }

  async loadProductImage(parsed: ReturnType<typeof parseStoredImagePath>) {
    if (!parsed) return null;
    const db = this.db();

    const doc = await db.collection(PRODUCT_IMAGES).findOne({ key: parsed.key });
    const buffer = toBuffer(doc?.data);
    if (buffer && buffer.length) {
      return {
        buffer,
        mimeType: doc?.mimeType || mimeFromFilename(parsed.filename),
      };
    }

    const abs = path.resolve(
      uploadsRoot(),
      'products',
      parsed.businessId,
      parsed.filename,
    );
    const root = path.resolve(uploadsRoot());
    if (abs === root || !abs.startsWith(root + path.sep)) return null;

    try {
      const fileBuffer = await readFile(abs);
      await db
        .collection(PRODUCT_IMAGES)
        .updateOne(
          { key: parsed.key },
          {
            $setOnInsert: {
              key: parsed.key,
              businessId: parsed.businessId,
              filename: parsed.filename,
              mimeType: mimeFromFilename(parsed.filename),
              data: fileBuffer,
              createdAt: new Date(),
            },
          },
          { upsert: true },
        )
        .catch(() => {});
      return {
        buffer: fileBuffer,
        mimeType: mimeFromFilename(parsed.filename),
      };
    } catch {
      return null;
    }
  }
}
