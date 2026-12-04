import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { AuthModule } from '../src/modules/auth/auth.module.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { getJwtSecret } from '../src/common/utils/jwt-secret.js';
import { createInMemoryPrismaMock } from './mock-prisma.js';

describe('Marketplace Backend Security & CRUD (e2e)', () => {
  let app: INestApplication<App>;
  let mockPrisma: ReturnType<typeof createInMemoryPrismaMock>;

  let adminToken = '';
  let agentToken = '';
  let custAToken = '';
  let custBToken = '';
  let listerAToken = '';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    mockPrisma = createInMemoryPrismaMock();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(mockPrisma)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();

    const loginAs = async (email: string) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password: 'Password123!' });
      return res.body.data.accessToken as string;
    };

    adminToken = await loginAs('admin@safarpk.com');
    agentToken = await loginAs('agent@safarpk.com');
    custAToken = await loginAs('custa@safarpk.com');
    custBToken = await loginAs('custb@safarpk.com');
    listerAToken = await loginAs('listera@safarpk.com');
  });

  afterAll(async () => {
    await app.close();
  });

  describe('1. Health & Transport Security Headers / CORS', () => {
    it('GET / and GET /health return 200 JSON status ok', async () => {
      const rootRes = await request(app.getHttpServer()).get('/').expect(200);
      expect(rootRes.body.status).toBe('ok');

      const healthRes = await request(app.getHttpServer()).get('/health').expect(200);
      expect(healthRes.body.status).toBe('ok');
      expect(healthRes.body.database).toBe('connected');
    });

    it('applies Helmet headers and removes x-powered-by', async () => {
      const res = await request(app.getHttpServer()).get('/health').expect(200);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['x-powered-by']).toBeUndefined();
    });

    it('enforces strict CORS allowlist', async () => {
      const evil = await request(app.getHttpServer())
        .get('/health')
        .set('Origin', 'https://evil.example.com')
        .expect(200);
      expect(evil.headers['access-control-allow-origin']).toBeUndefined();

      const allowed = await request(app.getHttpServer())
        .get('/health')
        .set('Origin', 'http://localhost:3000')
        .expect(200);
      expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');
      expect(allowed.headers['access-control-allow-credentials']).toBe('true');
    });
  });

  describe('2. AuthN Hardening & PII Stripping', () => {
    it('rejects self-registration for SUPER_ADMIN and AGENT', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          phone: '+923007777771',
          password: 'Password123!',
          userType: 'SUPER_ADMIN',
        })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          phone: '+923007777772',
          password: 'Password123!',
          userType: 'AGENT',
        })
        .expect(400);
    });

    it('registers CUSTOMER without exposing passwordHash', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          phone: '+923008888881',
          email: 'newcust@safarpk.com',
          password: 'Password123!',
          userType: 'CUSTOMER',
          profileData: {
            firstName: 'Zain',
            lastName: 'Ahmed',
            city: 'Lahore',
          },
        })
        .expect(201);

      expect(res.body.success).toBe(true);
      expect(res.body.data.accessToken).toBeDefined();
      expect(res.body.data.user.passwordHash).toBeUndefined();
    });

    it('rejects plaintext identity numbers in registration payloads', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          phone: '+923008888882',
          password: 'Password123!',
          userType: 'CUSTOMER',
          profileData: {
            firstName: 'Test',
            lastName: 'Customer',
            idNumber: '35202-1111111-1',
          },
        })
        .expect(400);
    });

    it('rejects duplicate email on register with 409', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          phone: '+923008888889',
          email: 'custa@safarpk.com',
          password: 'Password123!',
          userType: 'CUSTOMER',
        })
        .expect(409);
    });

    it('blocks passwordless login bypass and rejects BLOCKED / deleted accounts', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'admin@safarpk.com' })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'admin@safarpk.com', password: '' })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'admin@safarpk.com', password: 'WrongPassword!' })
        .expect(401);

      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'blocked@safarpk.com', password: 'Password123!' })
        .expect(403);

      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'deleted@safarpk.com', password: 'Password123!' })
        .expect(401);
    });

    it('GET /api/v1/auth/me requires JWT and strips passwordHash/lastLoginIp/deletedAt', async () => {
      await request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);

      const res = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${custAToken}`)
        .expect(200);

      expect(res.body.data.id).toBe('user-cust-a');
      expect(res.body.data.passwordHash).toBeUndefined();
      expect(res.body.data.lastLoginIp).toBeUndefined();
      expect(res.body.data.deletedAt).toBeUndefined();
    });
  });

  describe('3. RBAC (401 / 403) & Anti-IDOR Protection', () => {
    it('returns 401 on unauthenticated protected routes', async () => {
      const protectedCalls = [
        request(app.getHttpServer()).get('/api/v1/admin/overview-full'),
        request(app.getHttpServer()).get('/api/v1/agent/dashboard'),
        request(app.getHttpServer()).post('/api/v1/catalogue/categories').send({ name: 'SUV' }),
        request(app.getHttpServer()).post('/api/v1/listings').send({}),
        request(app.getHttpServer()).get('/api/v1/listings/lister/user-lister-a'),
        request(app.getHttpServer()).post('/api/v1/bookings').send({}),
        request(app.getHttpServer()).get('/api/v1/bookings/search'),
        request(app.getHttpServer())
          .patch('/api/v1/bookings/booking-a/status')
          .send({ status: 'CANCELLED' }),
        request(app.getHttpServer()).get('/api/v1/users/saved-vehicles'),
        request(app.getHttpServer()).post('/api/v1/payments/submit-proof').send({}),
        request(app.getHttpServer()).get('/api/v1/payments/user/user-cust-a'),
        request(app.getHttpServer()).get('/api/v1/subscriptions/user/user-lister-a'),
        request(app.getHttpServer()).post('/api/v1/documents/upload').send({}),
        request(app.getHttpServer()).get('/api/v1/chat/conversations'),
        request(app.getHttpServer()).post('/api/v1/complaints').send({}),
        request(app.getHttpServer()).get('/api/v1/analytics/lister/lister-a'),
      ];

      const results = await Promise.all(protectedCalls);
      for (const res of results) {
        expect(res.status).toBe(401);
      }
    });

    it('enforces RBAC 403 across roles', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/admin/overview-full')
        .set('Authorization', `Bearer ${custAToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .get('/api/v1/admin/overview-full')
        .set('Authorization', `Bearer ${agentToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .get('/api/v1/agent/dashboard')
        .set('Authorization', `Bearer ${custAToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .post('/api/v1/catalogue/categories')
        .set('Authorization', `Bearer ${custAToken}`)
        .send({ name: 'Trucks' })
        .expect(403);

      await request(app.getHttpServer())
        .post('/api/v1/listings/draft')
        .set('Authorization', `Bearer ${custAToken}`)
        .send({
          categoryId: 'cat-cars',
          manufacturerId: 'mfg-toyota',
          modelId: 'mdl-corolla',
          productionYear: 2024,
          colour: 'White',
          registrationNumber: 'ABC-123',
          dailyRate: 5000,
          city: 'Lahore',
        })
        .expect(403);
    });

    it('prevents cross-user IDOR across listings, payments, subscriptions, chat, analytics, bookings, reviews, complaints', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/listings/lister/user-lister-a')
        .set('Authorization', `Bearer ${custBToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .get('/api/v1/payments/user/user-cust-a')
        .set('Authorization', `Bearer ${custBToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .get('/api/v1/subscriptions/user/user-lister-a')
        .set('Authorization', `Bearer ${custBToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .get('/api/v1/chat/conversations/conv-a')
        .set('Authorization', `Bearer ${custBToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .get('/api/v1/analytics/lister/lister-a')
        .set('Authorization', `Bearer ${custBToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .patch('/api/v1/bookings/booking-a/status')
        .set('Authorization', `Bearer ${custBToken}`)
        .send({ status: 'CANCELLED' })
        .expect(403);

      await request(app.getHttpServer())
        .post('/api/v1/reviews/review-a/response')
        .set('Authorization', `Bearer ${custBToken}`)
        .send({ response: 'Unauthorized reply' })
        .expect(403);

      await request(app.getHttpServer())
        .post('/api/v1/complaints/complaint-a/message')
        .set('Authorization', `Bearer ${custBToken}`)
        .send({ message: 'Sneaky message' })
        .expect(403);
    });
  });

  describe('4. PII Stripping, Runtime Fixes, ValidationPipe & Error Filter', () => {
    it('strips sensitive vehicle & driver PII from public endpoints', async () => {
      const listRes = await request(app.getHttpServer()).get('/api/v1/listings').expect(200);
      const item = listRes.body.data[0];
      expect(item.registrationNumber).toBeUndefined();
      expect(item.engineNumber).toBeUndefined();
      expect(item.chassisNumber).toBeUndefined();
      expect(item.lister.user.passwordHash).toBeUndefined();
      expect(JSON.parse(item.additionalSpecs).ownerCnic).toBeUndefined();

      const detailRes = await request(app.getHttpServer())
        .get('/api/v1/listings/listing-live-a')
        .expect(200);
      expect(detailRes.body.data.registrationNumber).toBeUndefined();
      expect(detailRes.body.data.bookings).toBeUndefined();

      const drvRes = await request(app.getHttpServer()).get('/api/v1/users/drivers').expect(200);
      expect(drvRes.body.data[0].licenceNumber).toBeUndefined();
      expect(drvRes.body.data[0].dateOfBirth).toBeUndefined();
      expect(drvRes.body.data[0].address).toBeUndefined();
    });

    it('creates catalogue items and chat conversation with listingId without Prisma crashes', async () => {
      const catRes = await request(app.getHttpServer())
        .post('/api/v1/catalogue/categories')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'SUVs', icon: 'suv-icon' })
        .expect(201);
      expect(catRes.body.data.iconUrl).toBe('suv-icon');

      const mfgRes = await request(app.getHttpServer())
        .post('/api/v1/catalogue/manufacturers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Honda', categoryId: catRes.body.data.id })
        .expect(201);

      await request(app.getHttpServer())
        .post('/api/v1/catalogue/models')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'BR-V', manufacturerId: mfgRes.body.data.id })
        .expect(201);

      const chatRes = await request(app.getHttpServer())
        .post('/api/v1/chat/conversations')
        .set('Authorization', `Bearer ${custAToken}`)
        .send({
          listingId: 'listing-live-a',
          customerPhone: '+923001111111',
          customerName: 'Ali Khan',
          listerPhone: '+923003333333',
          listerName: 'Usman Tariq',
          initialMessage: 'Is this available tomorrow?',
        })
        .expect(201);
      expect(chatRes.body.about).toContain('listing-live-a');
    });

    it('hashes agent credentials on createAgent and resetAgentPassword', async () => {
      const createRes = await request(app.getHttpServer())
        .post('/api/v1/admin/agents')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Nadia Khan',
          phone: '+923009876543',
          permissions: ['listing.view'],
        })
        .expect(201);

      expect(createRes.body.user.passwordHash).toBeUndefined();
      expect(createRes.body.tempKey).toBeDefined();

      const resetRes = await request(app.getHttpServer())
        .post(`/api/v1/admin/agents/${createRes.body.agent.id}/reset-password`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({})
        .expect(201);

      expect(resetRes.body.tempKey).toBeDefined();
      const storedAgentUser = await mockPrisma.user.findUnique({
        where: { id: createRes.body.user.id },
      });
      expect(storedAgentUser.passwordHash).not.toBe(resetRes.body.tempKey);
      expect(storedAgentUser.passwordHash.startsWith('$2')).toBe(true);
    });

    it('rejects unknown fields, XSS payloads (400), SVG uploads (400), and returns clean 404 without stack leaks', async () => {
      const extraField = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'custa@safarpk.com', password: 'Password123!', isAdmin: true })
        .expect(400);
      expect(extraField.body.stack).toBeUndefined();

      await request(app.getHttpServer())
        .post('/api/v1/complaints')
        .set('Authorization', `Bearer ${custAToken}`)
        .send({
          subject: '<script>alert(1)</script>',
          description: 'Test complaint',
        })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/v1/documents/upload')
        .set('Authorization', `Bearer ${listerAToken}`)
        .send({
          filename: 'evil.svg',
          fileType: 'image/svg+xml',
          base64Data: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
        })
        .expect(400);

      const missingRes = await request(app.getHttpServer())
        .patch('/api/v1/bookings/non-existent-booking/status')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'CONFIRMED' })
        .expect(404);
      expect(missingRes.body.success).toBe(false);
      expect(missingRes.body.stack).toBeUndefined();
    });
  });

  describe('5. Rate Limiting (429)', () => {
    it('returns 429 Too Many Requests when login threshold is exceeded', async () => {
      const authLimit = Number(process.env.THROTTLE_AUTH_LIMIT || 15);
      const throttledModule: TestingModule = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ isGlobal: true }),
          ThrottlerModule.forRoot([{ name: 'default', ttl: 60000, limit: 120 }]),
          DatabaseModule,
          AuthModule,
        ],
        providers: [
          {
            provide: APP_GUARD,
            useClass: ThrottlerGuard,
          },
        ],
      })
        .overrideProvider(PrismaService)
        .useValue(mockPrisma)
        .compile();

      const throttledApp = throttledModule.createNestApplication();
      configureApp(throttledApp);
      await throttledApp.init();

      try {
        for (let i = 0; i < authLimit; i++) {
          await request(throttledApp.getHttpServer())
            .post('/api/v1/auth/login')
            .send({ email: 'custa@safarpk.com', password: 'WrongPassword!' })
            .expect(401);
        }

        await request(throttledApp.getHttpServer())
          .post('/api/v1/auth/login')
          .send({ email: 'custa@safarpk.com', password: 'WrongPassword!' })
          .expect(429);
      } finally {
        await throttledApp.close();
      }
    });
  });

  describe('6. Iteration 2 Security & Validation Regressions', () => {
    it('blocks cross-user guest booking association (403) and allows own verified phone', async () => {
      // Seed a guest booking belonging to Customer A's phone (+923001111111)
      await mockPrisma.booking.create({
        data: {
          bookingRef: 'SF-GUEST-9001',
          customerId: null,
          isGuest: true,
          customerName: 'Ali Guest',
          customerPhone: '+923001111111',
          listingId: 'listing-live-a',
          status: 'REQUESTED',
          totalDays: 1,
          dailyRate: 8000,
          driverCharge: 0,
          subtotal: 8000,
          totalAmount: 8000,
          currencyCode: 'PKR',
          startDate: new Date(),
          endDate: new Date(Date.now() + 86400000),
        },
      });

      // Customer B attempts to hijack Customer A's guest booking
      await request(app.getHttpServer())
        .post('/api/v1/bookings/associate-guest')
        .set('Authorization', `Bearer ${custBToken}`)
        .send({ phone: '+923001111111' })
        .expect(403);

      // Customer A associates their own guest booking
      const ownRes = await request(app.getHttpServer())
        .post('/api/v1/bookings/associate-guest')
        .set('Authorization', `Bearer ${custAToken}`)
        .send({ phone: '+923001111111' })
        .expect(201);
      expect(ownRes.body.count).toBeGreaterThanOrEqual(1);
    });

    it('blocks chat conversation hijacking by bookingRef (403) without injecting messages, and fails closed without phone', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/chat/conversations')
        .set('Authorization', `Bearer ${custBToken}`)
        .send({
          bookingRef: 'SF-100001',
          customerPhone: '+923002222222',
          customerName: 'Bilal Raza',
          listerPhone: '+923003333333',
          listerName: 'Usman Tariq',
          initialMessage: 'Injected evil message',
        })
        .expect(403);

      const convRes = await request(app.getHttpServer())
        .get('/api/v1/chat/conversations/conv-a')
        .set('Authorization', `Bearer ${custAToken}`)
        .expect(200);
      const texts = (convRes.body.messages || []).map((m: any) => m.text);
      expect(texts).not.toContain('Injected evil message');

      // Token missing phone claim must fail closed with 403
      const noPhoneJwt = new JwtService({ secret: getJwtSecret() }).sign({
        sub: 'user-cust-b',
        userType: 'CUSTOMER',
      });
      await request(app.getHttpServer())
        .post('/api/v1/chat/conversations')
        .set('Authorization', `Bearer ${noPhoneJwt}`)
        .send({
          customerPhone: '+923002222222',
          customerName: 'Bilal Raza',
          listerPhone: '+923003333333',
          listerName: 'Usman Tariq',
        })
        .expect(403);
    });

    it('sanitizes nested listing and lister PII across customer bookings and leads', async () => {
      const myBookings = await request(app.getHttpServer())
        .get('/api/v1/bookings/my')
        .set('Authorization', `Bearer ${custAToken}`)
        .expect(200);
      const b1 = myBookings.body.data[0];
      expect(b1.listing).toBeDefined();
      expect(b1.listing.registrationNumber).toBeUndefined();
      expect(b1.listing.engineNumber).toBeUndefined();
      expect(b1.listing.chassisNumber).toBeUndefined();
      expect(b1.listing.lister?.taxNumber).toBeUndefined();
      expect(b1.listing.lister?.businessRegNumber).toBeUndefined();
      expect(JSON.parse(b1.listing.additionalSpecs).ownerCnic).toBeUndefined();
      expect(JSON.parse(b1.listing.additionalSpecs).cnicFrontUrl).toBeUndefined();

      const custBookings = await request(app.getHttpServer())
        .get('/api/v1/users/customer/bookings')
        .set('Authorization', `Bearer ${custAToken}`)
        .expect(200);
      const b2 = custBookings.body.data[0];
      expect(b2.listing).toBeDefined();
      expect(b2.listing.registrationNumber).toBeUndefined();
      expect(b2.listing.engineNumber).toBeUndefined();
      expect(b2.listing.chassisNumber).toBeUndefined();
      expect(JSON.parse(b2.listing.additionalSpecs).ownerCnic).toBeUndefined();
      expect(JSON.parse(b2.listing.additionalSpecs).cnicFrontUrl).toBeUndefined();

      const custLeads = await request(app.getHttpServer())
        .get('/api/v1/users/customer/leads')
        .set('Authorization', `Bearer ${custAToken}`)
        .expect(200);
      const lead = custLeads.body.data[0];
      expect(lead.listing.registrationNumber).toBeUndefined();
      expect(lead.listing.engineNumber).toBeUndefined();
      expect(lead.listing.chassisNumber).toBeUndefined();
      expect(lead.lister.taxNumber).toBeUndefined();
      expect(lead.lister.businessRegNumber).toBeUndefined();
    });

    it('allows ~150KB PNG upload (201, not 413) and rejects >2MB VEHICLE_IMAGE with 400', async () => {
      const valid150KbBase64 = Buffer.alloc(150 * 1024, 0x41).toString('base64');
      const uploadRes = await request(app.getHttpServer())
        .post('/api/v1/documents/upload')
        .set('Authorization', `Bearer ${listerAToken}`)
        .send({
          filename: 'car-front.png',
          fileType: 'image/png',
          base64Data: `data:image/png;base64,${valid150KbBase64}`,
          category: 'VEHICLE_IMAGE',
        })
        .expect(201);
      expect(uploadRes.body.success).toBe(true);
      expect(uploadRes.body.fileSize).toBe(150 * 1024);

      if (uploadRes.body.filename) {
        const tmpFile = path.join(
          os.tmpdir(),
          'safarpk-uploads',
          'vehicles',
          uploadRes.body.filename,
        );
        if (fs.existsSync(tmpFile)) {
          fs.unlinkSync(tmpFile);
        }
      }

      const oversizedBase64 = Buffer.alloc(2 * 1024 * 1024 + 1024, 0x42).toString('base64');
      await request(app.getHttpServer())
        .post('/api/v1/documents/upload')
        .set('Authorization', `Bearer ${listerAToken}`)
        .send({
          filename: 'too-big.png',
          fileType: 'image/png',
          base64Data: `data:image/png;base64,${oversizedBase64}`,
          category: 'VEHICLE_IMAGE',
        })
        .expect(400);
    });

    it('rejects javascript: and control-char obfuscated dangerous URIs across DTO URL fields (400)', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/listings')
        .set('Authorization', `Bearer ${listerAToken}`)
        .send({
          city: 'Lahore',
          websiteUrl: 'javascript:alert(1)',
        })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/v1/listings')
        .set('Authorization', `Bearer ${listerAToken}`)
        .send({
          city: 'Lahore',
          imageUrl: 'j\na\tv\na\rscript:alert(1)',
        })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/v1/documents/ocr')
        .set('Authorization', `Bearer ${listerAToken}`)
        .send({
          documentType: 'CNIC',
          fileUrl: 'javascript:alert(1)',
        })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/v1/payments/submit-proof')
        .set('Authorization', `Bearer ${listerAToken}`)
        .send({
          paymentMethodId: 'pm-bank',
          transactionRef: 'TXN-XSS-1',
          proofUrl: 'javascript:alert(1)',
        })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/v1/admin/promotional-popup')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          enabled: true,
          title: 'Sale',
          message: 'Summer deal',
          linkUrl: 'javascript:alert(1)',
        })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/v1/bookings')
        .set('Authorization', `Bearer ${custAToken}`)
        .send({
          listingId: 'listing-live-a',
          startDate: '2027-01-10',
          endDate: '2027-01-12',
          drivingLicenceUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
        })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/v1/chat/conversations/conv-a/messages')
        .set('Authorization', `Bearer ${custAToken}`)
        .send({
          text: 'Check this',
          attachments: 'javascript:alert(1)',
        })
        .expect(400);
    });

    it('accepts optional listerProfileType in POST /api/v1/listings', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/listings')
        .set('Authorization', `Bearer ${listerAToken}`)
        .send({
          city: 'Lahore',
          listerProfileType: 'INDIVIDUAL',
          imageUrl: 'https://cdn.example.com/car.jpg',
        })
        .expect(201);
      expect(res.body.success).toBe(true);
    });
  });
});
