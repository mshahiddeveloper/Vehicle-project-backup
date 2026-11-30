const path = require('path');
const fs = require('fs');

function loadEnv() {
  if (process.env.DATABASE_URL) return;
  const dotenvPath = path.resolve(__dirname, 'backend/node_modules/dotenv');
  const envFiles = [
    path.resolve(__dirname, '.env'),
    path.resolve(__dirname, 'backend/.env'),
    path.resolve(__dirname, 'frontend/.env'),
  ];
  if (fs.existsSync(dotenvPath)) {
    const dotenv = require(dotenvPath);
    for (const f of envFiles) {
      if (fs.existsSync(f)) {
        dotenv.config({ path: f });
        if (process.env.DATABASE_URL) return;
      }
    }
  }
}

loadEnv();

const { PrismaClient } = require('./backend/node_modules/@prisma/client');
const { Client } = require('./backend/node_modules/pg');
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

const PRISMA_TABLES = [
  'PlatformSettings',
  'Country',
  'CountryDocumentRequirement',
  'CountryFormField',
  'PhoneCountryCode',
  'User',
  'CustomerProfile',
  'ListerProfile',
  'DriverProfile',
  'AgentProfile',
  'SubscriptionPlan',
  'Subscription',
  'PaymentMethod',
  'PaymentRecord',
  'PaymentProof',
  'VehicleCategory',
  'VehicleManufacturer',
  'VehicleModel',
  'VehicleListing',
  'ListingImage',
  'Booking',
  'Lead',
  'DocumentUpload',
  'Review',
  'ReviewResponse',
  'Complaint',
  'ComplaintMessage',
  'AuditLog',
  'SavedVehicle',
  'ChatConversation',
  'ConversationParticipant',
  'ChatMessage',
  'AnalyticsEvent',
  'Notification',
];

const CANONICAL_SNAKE_TABLES = [
  'analytics_events',
  'audit_logs',
  'bookings',
  'chat_conversations',
  'chat_messages',
  'chauffeur_profiles',
  'document_verification_rules',
  'fleet_drivers',
  'intercity_trips',
  'international_inquiries',
  'leads',
  'mover_listings',
  'moving_quotes',
  'notifications',
  'otp_verifications',
  'payment_methods',
  'platform_staff',
  'promo_codes',
  'reviews',
  'shuttle_routes',
  'subscription_lead_followups',
  'subscription_payments',
  'subscription_plans',
  'support_ticket_messages',
  'support_tickets',
  'system_settings',
  'user_documents',
  'user_subscriptions',
  'users',
  'vehicle_listings',
  'wishlists',
];

const BLOCKED_STAFF_FKS = [
  'audit_logs_actor_id_fkey',
  'user_subscriptions_approved_by_fkey',
  'user_documents_verified_by_fkey',
  'document_verification_rules_updated_by_fkey',
];

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not configured.');
  }

  console.log('=== DATABASE AUDIT REPORT ===');
  const counts = await withRetry(async () => ({
    platformSettings: await prisma.platformSettings.count(),
    countries: await prisma.country.count(),
    countryDocumentRequirements: await prisma.countryDocumentRequirement.count(),
    countryFormFields: await prisma.countryFormField.count(),
    phoneCountryCodes: await prisma.phoneCountryCode.count(),
    users: await prisma.user.count(),
    customerProfiles: await prisma.customerProfile.count(),
    listerProfiles: await prisma.listerProfile.count(),
    driverProfiles: await prisma.driverProfile.count(),
    agentProfiles: await prisma.agentProfile.count(),
    subscriptionPlans: await prisma.subscriptionPlan.count(),
    subscriptions: await prisma.subscription.count(),
    paymentMethods: await prisma.paymentMethod.count(),
    paymentRecords: await prisma.paymentRecord.count(),
    paymentProofs: await prisma.paymentProof.count(),
    vehicleCategories: await prisma.vehicleCategory.count(),
    vehicleManufacturers: await prisma.vehicleManufacturer.count(),
    vehicleModels: await prisma.vehicleModel.count(),
    vehicleListings: await prisma.vehicleListing.count(),
    listingImages: await prisma.listingImage.count(),
    bookings: await prisma.booking.count(),
    leads: await prisma.lead.count(),
    documentUploads: await prisma.documentUpload.count(),
    reviews: await prisma.review.count(),
    reviewResponses: await prisma.reviewResponse.count(),
    complaints: await prisma.complaint.count(),
    complaintMessages: await prisma.complaintMessage.count(),
    auditLogs: await prisma.auditLog.count(),
    savedVehicles: await prisma.savedVehicle.count(),
    chatConversations: await prisma.chatConversation.count(),
    conversationParticipants: await prisma.conversationParticipant.count(),
    chatMessages: await prisma.chatMessage.count(),
    analyticsEvents: await prisma.analyticsEvent.count(),
    notifications: await prisma.notification.count(),
  }));
  console.log('\n--- 34 Prisma Models ---');
  console.table(counts);

  console.log('\n--- Sample Prisma Users ---');
  const users = await prisma.user.findMany({
    take: 10,
    select: {
      id: true,
      phone: true,
      email: true,
      userType: true,
      accountStatus: true,
      customerProfile: { select: { firstName: true, lastName: true } },
      listerProfile: { select: { businessName: true, representativeName: true } },
      driverProfile: { select: { firstName: true, lastName: true } },
      agentProfile: { select: { firstName: true, lastName: true } },
    },
  });
  console.table(
    users.map((u) => ({
      id: u.id.slice(0, 8),
      phone: u.phone,
      email: u.email,
      userType: u.userType,
      accountStatus: u.accountStatus,
      name:
        (u.customerProfile ? `${u.customerProfile.firstName} ${u.customerProfile.lastName}` : null) ||
        u.listerProfile?.businessName ||
        u.listerProfile?.representativeName ||
        (u.driverProfile ? `${u.driverProfile.firstName} ${u.driverProfile.lastName}` : null) ||
        (u.agentProfile ? `${u.agentProfile.firstName} ${u.agentProfile.lastName}` : null) ||
        'N/A',
    }))
  );

  // Direct pg check for _prisma_migrations, all 34 Prisma tables, all 31 snake_case tables, and FKs
  const pgResult = await withRetry(async () => {
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      const tablesRes = await client.query(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename"
      );
      const existingSet = new Set(tablesRes.rows.map((r) => r.tablename));

      const missingPrisma = PRISMA_TABLES.filter((t) => !existingSet.has(t));
      const missingSnake = CANONICAL_SNAKE_TABLES.filter((t) => !existingSet.has(t));

      let migrations = [];
      let migrationIssues = [];
      if (!existingSet.has('_prisma_migrations')) {
        migrationIssues.push('_prisma_migrations table is missing');
      } else {
        const migRes = await client.query(
          'SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations ORDER BY started_at ASC'
        );
        migrations = migRes.rows;
        if (migrations.length === 0) {
          migrationIssues.push('No migrations recorded in _prisma_migrations');
        }
        for (const m of migrations) {
          if (!m.finished_at || m.rolled_back_at) {
            migrationIssues.push(`Migration incomplete/rolled back: ${m.migration_name}`);
          }
        }
      }

      const fkRes = await client.query(
        'SELECT conname FROM pg_constraint WHERE conname = ANY($1::text[])',
        [BLOCKED_STAFF_FKS]
      );
      const lingeringFks = fkRes.rows.map((r) => r.conname);

      const snakeCounts = [];
      for (const tbl of CANONICAL_SNAKE_TABLES) {
        if (existingSet.has(tbl)) {
          const cRes = await client.query(`SELECT count(*)::int AS cnt FROM "${tbl}"`);
          snakeCounts.push({ table: tbl, rows: cRes.rows[0].cnt });
        } else {
          snakeCounts.push({ table: tbl, rows: -1 });
        }
      }

      return {
        totalPublicTables: existingSet.size,
        missingPrisma,
        missingSnake,
        migrations,
        migrationIssues,
        lingeringFks,
        snakeCounts,
      };
    } finally {
      await client.end();
    }
  });

  console.log('\n--- Canonical Snake-Case Neon Tables (31) ---');
  console.table(pgResult.snakeCounts);

  console.log('\n--- Prisma Migrations (_prisma_migrations) ---');
  console.table(pgResult.migrations);

  console.log(`\nTotal public tables: ${pgResult.totalPublicTables}`);
  console.log(`Missing Prisma tables (${pgResult.missingPrisma.length}):`, pgResult.missingPrisma);
  console.log(`Missing canonical snake_case tables (${pgResult.missingSnake.length}):`, pgResult.missingSnake);
  console.log(`Migration issues (${pgResult.migrationIssues.length}):`, pgResult.migrationIssues);
  console.log(`Blocking staff FKs remaining (${pgResult.lingeringFks.length}):`, pgResult.lingeringFks);

  if (
    pgResult.missingPrisma.length > 0 ||
    pgResult.missingSnake.length > 0 ||
    pgResult.migrationIssues.length > 0 ||
    pgResult.lingeringFks.length > 0
  ) {
    process.exitCode = 1;
    console.error('❌ Database audit detected unresolved mismatches!');
  } else {
    console.log('✅ Database audit passed: 34 Prisma tables, _prisma_migrations, and 31 canonical snake_case tables verified.');
  }
}

main()
  .catch((err) => {
    console.error('❌ audit_db.cjs failed:', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

