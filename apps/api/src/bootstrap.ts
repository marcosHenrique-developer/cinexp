import 'reflect-metadata';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

/** Monta a aplicação (usado pelo servidor, pelos testes e pelo export do OpenAPI). */
export async function createApp(opts: { logger?: boolean; corsOrigin?: string } = {}) {
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), {
    logger: opts.logger === false ? false : undefined,
  });

  // Valida @Body/@Query/@Param com os schemas Zod (e aplica coerção/defaults).
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.enableCors({ origin: !opts.corsOrigin || opts.corsOrigin === '*' ? true : opts.corsOrigin.split(',') });
  app.enableShutdownHooks();

  const config = new DocumentBuilder()
    .setTitle('Cinex API')
    .setDescription('Filmes, favoritos, notas e recomendações')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('docs', app, document);

  return { app, document };
}
