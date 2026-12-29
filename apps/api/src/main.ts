import { Logger } from '@nestjs/common';
import { createApp } from './bootstrap';
import { env } from './env';

const { app } = await createApp({ corsOrigin: env.CORS_ORIGIN });
await app.listen({ port: env.PORT, host: env.HOST });
Logger.log(`API em http://localhost:${env.PORT} — docs em /docs`, 'Bootstrap');
