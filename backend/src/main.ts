import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { loadEnv } from './config/env';

// Valores monetários são BigInt no banco; a API devolve como número (centavos) via DTOs.
// Este fallback garante que nenhum BigInt quebre a serialização JSON.
(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function (this: bigint) {
  return this.toString();
};

async function bootstrap(): Promise<void> {
  const env = loadEnv(); // falha rápido se a configuração estiver errada
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true, bufferLogs: false });

  app.set('trust proxy', 1); // atrás de Nginx/Cloudflare: IP real para rate limit e auditoria
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: env.corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-API-Key'],
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();

  if (!env.isProduction) {
    const doc = new DocumentBuilder()
      .setTitle('ZaitPay API')
      .setDescription('API do banco digital ZaitPay (Fase 1)')
      .setVersion('1.0')
      .addBearerAuth()
      .addApiKey({ type: 'apiKey', name: 'X-API-Key', in: 'header' }, 'apiKey')
      .build();
    SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, doc));
  }

  await app.listen(env.port, '0.0.0.0');
  new Logger('Bootstrap').log(`ZaitPay API em :${env.port} (${env.nodeEnv}, PSP=${env.pspProvider})`);
}

void bootstrap();
