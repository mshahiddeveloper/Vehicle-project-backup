import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureApp(app);

  const port = process.env.PORT || 3001;
  await app.listen(port);
  console.log(`[NestJS Backend] Marketplace API running on http://localhost:${port}`);
}
bootstrap().catch((error: unknown) => {
  console.error('[NestJS Backend] Failed to start.', error);
  process.exitCode = 1;
});
