import { Controller, Get, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../common/decorators/public.decorator.js';
import {
  parseStoredImagePath,
  ProductImageService,
} from './product-image.service.js';

@Controller('uploads/products')
export class UploadsController {
  constructor(private readonly images: ProductImageService) {}

  @Public()
  @Get(':businessId/:filename')
  async getImage(
    @Param('businessId') businessId: string,
    @Param('filename') filename: string,
    @Res() res: Response,
  ) {
    const parsed = parseStoredImagePath(
      `/uploads/products/${businessId}/${filename}`,
    );
    if (!parsed) {
      res.status(404).end();
      return;
    }
    const image = await this.images.loadProductImage(parsed);
    if (!image) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', image.mimeType);
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    res.send(image.buffer);
  }
}
