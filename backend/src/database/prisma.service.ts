import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);
  private connected = false;

  constructor() {
    super({
      log:
        process.env.NODE_ENV === 'development'
          ? ['error', 'warn']
          : ['error'],
    });
  }

  async onModuleInit() {
    try {
      await this.$connect();
      this.connected = true;
      this.logger.log('Prisma connected to Neon PostgreSQL (pooled connection) cleanly.');
    } catch (err) {
      this.connected = false;
      this.logger.error(
        `Database connection failed (${err instanceof Error ? err.name : 'unknown error'})`,
      );
      if (
        process.env.REQUIRE_DB_ON_BOOT === 'true' ||
        process.env.NODE_ENV === 'production'
      ) {
        throw new Error(
          'Database connection failed; verify DATABASE_URL and database availability.',
        );
      }
    }
  }

  async checkHealth(): Promise<{ connected: boolean; latencyMs?: number }> {
    const start = Date.now();
    try {
      await this.$queryRaw`SELECT 1`;
      this.connected = true;
      return { connected: true, latencyMs: Date.now() - start };
    } catch {
      this.connected = false;
      return { connected: false };
    }
  }

  isDatabaseConnected(): boolean {
    return this.connected;
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
