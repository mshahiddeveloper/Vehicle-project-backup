const path = require('path');
try {
  require('./node_modules/dotenv').config({ path: path.resolve(__dirname, '.env') });
} catch (_) {}

const { PrismaClient } = require('./node_modules/@prisma/client');
const prisma = new PrismaClient();

async function withRetry(fn, retries = 2, delayMs = 2000) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i < retries) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }
  throw lastErr;
}

async function main() {
  const users = await withRetry(() =>
    prisma.user.findMany({
      select: {
        id: true,
        phone: true,
        email: true,
        userType: true,
        accountStatus: true,
        customerProfile: { select: { firstName: true, lastName: true } },
        listerProfile: { select: { businessName: true, listerType: true, representativeName: true } },
        driverProfile: { select: { firstName: true, lastName: true, licenceNumber: true } },
        agentProfile: { select: { firstName: true, lastName: true, department: true } },
      },
    })
  );
  console.log('\n--- Users by Role & Profile ---');
  console.table(
    users.map((u) => ({
      id: u.id.slice(0, 8),
      phone: u.phone,
      email: u.email,
      userType: u.userType,
      status: u.accountStatus,
      profileName:
        (u.customerProfile ? `${u.customerProfile.firstName} ${u.customerProfile.lastName}` : null) ||
        u.listerProfile?.businessName ||
        u.listerProfile?.representativeName ||
        (u.driverProfile ? `${u.driverProfile.firstName} ${u.driverProfile.lastName}` : null) ||
        (u.agentProfile ? `${u.agentProfile.firstName} ${u.agentProfile.lastName}` : null) ||
        'N/A',
    }))
  );
}

main()
  .catch((err) => {
    console.error('❌ backend/audit_db.cjs failed:', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
