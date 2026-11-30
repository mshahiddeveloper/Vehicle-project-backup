import { NextRequest, NextResponse } from 'next/server';
import { testNeonDatabaseConnection, getDatabaseConnectionInfo } from '@/lib/db';
import { testNeonStorageConnection } from '@/lib/neonStorage';
import { getSessionFromRequest } from '@/lib/session';
import { NO_STORE_HEADERS } from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(): Promise<NextResponse>;
export async function GET(req: NextRequest): Promise<NextResponse>;
export async function GET(req?: NextRequest): Promise<NextResponse> {
  const session = req ? await getSessionFromRequest(req) : null;
  const isStaff = session?.role === 'SUPER_ADMIN' || session?.role === 'AGENT';

  const dbInfo = getDatabaseConnectionInfo();
  const dbHealth = await testNeonDatabaseConnection();
  const storageHealth = await testNeonStorageConnection();

  const allHealthy = dbHealth.connected && storageHealth.connected;

  return NextResponse.json(
    {
      status: allHealthy ? 'healthy' : 'degraded',
      services: {
        postgres: isStaff
          ? {
              connected: dbHealth.connected,
              isPooled: dbInfo.isPooled,
              tablesCount: dbHealth.tablesCount,
            }
          : {
              connected: dbHealth.connected,
            },
        objectStorage: isStaff
          ? {
              connected: storageHealth.connected,
              bucket: storageHealth.bucket,
              objectCount: storageHealth.objectCount,
            }
          : {
              connected: storageHealth.connected,
            },
      },
      timestamp: new Date().toISOString(),
    },
    { status: allHealthy ? 200 : 503, headers: NO_STORE_HEADERS }
  );
}
