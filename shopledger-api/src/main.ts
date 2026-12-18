import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { ExpressErrorFilter } from './common/filters/express-error.filter.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);
  const port = config.getOrThrow<number>('PORT');
  const host = config.getOrThrow<string>('HOST');
  const corsOrigin = config.getOrThrow<string>('CORS_ORIGIN');

  app.useGlobalFilters(new ExpressErrorFilter());
  app.enableCors({
    origin: corsOrigin.split(',').map((origin) => origin.trim()),
    credentials: true,
  });
  app.enableShutdownHooks();

  await app.listen(port, host);
  Logger.log(`ShopLedger API listening on http://${host}:${port}`, 'Bootstrap');
}

await bootstrap();
