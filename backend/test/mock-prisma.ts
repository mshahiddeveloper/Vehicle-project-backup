import bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';

function pickSelect(obj: any, select?: Record<string, any>): any {
  if (!obj || !select) return obj;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(select)) {
    if (v === true) {
      out[k] = obj[k];
    } else if (v && typeof v === 'object' && 'select' in v && obj[k] && typeof obj[k] === 'object') {
      out[k] = pickSelect(obj[k], v.select);
    }
  }
  return out;
}

function matchesWhere(item: any, where: any): boolean {
  if (!where) return true;
  for (const [key, cond] of Object.entries(where)) {
    if (key === 'OR' && Array.isArray(cond)) {
      if (cond.length > 0 && !cond.some((sub) => matchesWhere(item, sub))) return false;
      continue;
    }
    if (key === 'AND' && Array.isArray(cond)) {
      if (!cond.every((sub) => matchesWhere(item, sub))) return false;
      continue;
    }
    if (cond === undefined) continue;
    if (cond === null) {
      if (item[key] !== null && item[key] !== undefined) return false;
      continue;
    }
    if (typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date)) {
      const c = cond as Record<string, any>;
      if ('in' in c) {
        if (!c.in.includes(item[key])) return false;
      }
      if ('contains' in c) {
        if (!String(item[key] ?? '').toLowerCase().includes(String(c.contains).toLowerCase())) {
          return false;
        }
      }
      if ('gte' in c) {
        if (item[key] < c.gte) return false;
      }
      if ('lte' in c) {
        if (item[key] > c.lte) return false;
      }
      if ('some' in c) {
        const arr = Array.isArray(item[key]) ? item[key] : [];
        if (!arr.some((el: any) => matchesWhere(el, c.some))) return false;
      }
      continue;
    }
    if (item[key] !== cond) return false;
  }
  return true;
}

export function createInMemoryPrismaMock() {
  const now = new Date();
  const future = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const passwordHash = bcrypt.hashSync('Password123!', 4);

  const store = {
    countries: [
      {
        id: 'country-pk',
        code: 'PK',
        name: 'Pakistan',
        phoneCode: '+92',
        currencyCode: 'PKR',
        currencySymbol: 'Rs',
        status: 'ACTIVE',
        displayOrder: 1,
        deletedAt: null,
      },
    ],
    platformSettings: [
      { key: 'PLATFORM_OPERATION_MODE', value: JSON.stringify({ mode: 'PAKISTAN_ONLY' }) },
      { key: 'DRIVER_PORTAL_ENABLED', value: JSON.stringify({ enabled: true }) },
    ] as any[],
    users: [
      {
        id: 'user-admin',
        phone: '+923000000001',
        phoneCountryCode: '+92',
        email: 'admin@safarpk.com',
        passwordHash,
        userType: 'SUPER_ADMIN',
        accountStatus: 'APPROVED',
        countryId: 'country-pk',
        deletedAt: null,
        lastLoginIp: '127.0.0.1',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'user-agent',
        phone: '+923000000002',
        phoneCountryCode: '+92',
        email: 'agent@safarpk.com',
        passwordHash,
        userType: 'AGENT',
        accountStatus: 'APPROVED',
        countryId: 'country-pk',
        deletedAt: null,
        lastLoginIp: '127.0.0.1',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'user-cust-a',
        phone: '+923001111111',
        phoneCountryCode: '+92',
        email: 'custa@safarpk.com',
        passwordHash,
        userType: 'CUSTOMER',
        accountStatus: 'APPROVED',
        countryId: 'country-pk',
        deletedAt: null,
        lastLoginIp: '127.0.0.1',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'user-cust-b',
        phone: '+923002222222',
        phoneCountryCode: '+92',
        email: 'custb@safarpk.com',
        passwordHash,
        userType: 'CUSTOMER',
        accountStatus: 'APPROVED',
        countryId: 'country-pk',
        deletedAt: null,
        lastLoginIp: '127.0.0.1',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'user-lister-a',
        phone: '+923003333333',
        phoneCountryCode: '+92',
        email: 'listera@safarpk.com',
        passwordHash,
        userType: 'INDIVIDUAL_LISTER',
        accountStatus: 'APPROVED',
        countryId: 'country-pk',
        deletedAt: null,
        lastLoginIp: '127.0.0.1',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'user-driver-a',
        phone: '+923004444444',
        phoneCountryCode: '+92',
        email: 'drivera@safarpk.com',
        passwordHash,
        userType: 'DRIVER',
        accountStatus: 'APPROVED',
        countryId: 'country-pk',
        deletedAt: null,
        lastLoginIp: '127.0.0.1',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'user-blocked',
        phone: '+923005555555',
        phoneCountryCode: '+92',
        email: 'blocked@safarpk.com',
        passwordHash,
        userType: 'CUSTOMER',
        accountStatus: 'BLOCKED',
        countryId: 'country-pk',
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'user-deleted',
        phone: '+923006666666',
        phoneCountryCode: '+92',
        email: 'deleted@safarpk.com',
        passwordHash,
        userType: 'CUSTOMER',
        accountStatus: 'APPROVED',
        countryId: 'country-pk',
        deletedAt: now,
        createdAt: now,
        updatedAt: now,
      },
    ] as any[],
    customerProfiles: [
      { id: 'cp-a', userId: 'user-cust-a', firstName: 'Ali', lastName: 'Khan', city: 'Lahore' },
      { id: 'cp-b', userId: 'user-cust-b', firstName: 'Bilal', lastName: 'Raza', city: 'Karachi' },
    ] as any[],
    listerProfiles: [
      {
        id: 'lister-a',
        userId: 'user-lister-a',
        listerType: 'INDIVIDUAL_LISTER',
        firstName: 'Usman',
        lastName: 'Tariq',
        displayName: 'Usman Fleet',
        taxNumber: 'TAX-SECRET-999',
        businessRegNumber: 'BRN-SECRET-888',
        city: 'Lahore',
        verificationStatus: 'VERIFIED',
        operatingHours: null,
      },
    ] as any[],
    driverProfiles: [
      {
        id: 'driver-a',
        userId: 'user-driver-a',
        firstName: 'Kamran',
        lastName: 'Akmal',
        displayName: 'Kamran Chauffeur',
        licenceNumber: 'SECRET-LIC-9988',
        dateOfBirth: new Date('1990-01-01'),
        address: 'House 99 Secret Street, Lahore',
        city: 'Lahore',
        availabilityStatus: 'AVAILABLE',
        verificationStatus: 'VERIFIED',
        ratingAverage: 4.9,
      },
    ] as any[],
    agentProfiles: [
      {
        id: 'agent-1',
        userId: 'user-agent',
        firstName: 'Sara',
        lastName: 'Malik',
        employeeId: 'AGY-PK-100',
        department: JSON.stringify(['listing.view', 'payment.verify']),
        isActive: true,
        createdAt: now,
      },
    ] as any[],
    categories: [{ id: 'cat-cars', name: 'Cars', slug: 'cars', isActive: true, displayOrder: 1 }] as any[],
    manufacturers: [
      { id: 'mfg-toyota', name: 'Toyota', slug: 'toyota', categoryId: 'cat-cars', isActive: true },
    ] as any[],
    models: [
      { id: 'mdl-corolla', name: 'Corolla', slug: 'corolla', manufacturerId: 'mfg-toyota', isActive: true },
    ] as any[],
    plans: [
      {
        id: 'plan-pro',
        countryId: 'country-pk',
        targetType: 'LISTER',
        name: 'Pro Fleet',
        cycleDays: 30,
        price: 5000,
        currencyCode: 'PKR',
        maxListings: 10,
        isActive: true,
        displayOrder: 1,
        deletedAt: null,
      },
    ] as any[],
    subscriptions: [
      {
        id: 'sub-lister-a',
        userId: 'user-lister-a',
        planId: 'plan-pro',
        countryId: 'country-pk',
        status: 'ACTIVE',
        startsAt: now,
        expiresAt: future,
        createdAt: now,
      },
    ] as any[],
    paymentMethods: [
      {
        id: 'pm-bank',
        countryId: 'country-pk',
        methodType: 'BANK_TRANSFER',
        name: 'Meezan Bank',
        currencyCode: 'PKR',
        isActive: true,
        displayOrder: 1,
        deletedAt: null,
      },
    ] as any[],
    paymentRecords: [] as any[],
    paymentProofs: [] as any[],
    listings: [
      {
        id: 'listing-live-a',
        listingRef: 'LST-100001',
        listerId: 'lister-a',
        countryId: 'country-pk',
        categoryId: 'cat-cars',
        manufacturerId: 'mfg-toyota',
        modelId: 'mdl-corolla',
        productionYear: 2024,
        colour: 'White',
        registrationNumber: 'LEA-9999-SECRET',
        engineNumber: 'ENG-SECRET-123',
        chassisNumber: 'CHS-SECRET-456',
        city: 'Lahore',
        dailyRate: 8000,
        driverDailyCharge: 2500,
        driverAvailable: true,
        driverMandatory: false,
        currencyCode: 'PKR',
        status: 'LIVE',
        serviceType: 'CAR_RENTAL',
        viewCount: 0,
        inquiryCount: 0,
        bookingCount: 0,
        additionalSpecs: JSON.stringify({
          seats: 5,
          ownerCnic: '35202-1234567-1',
          cnicFrontUrl: 'https://private.example/cnic.jpg',
          secondaryPhone: '+923009999999',
        }),
        deletedAt: null,
        createdAt: now,
      },
    ] as any[],
    listingImages: [] as any[],
    bookings: [
      {
        id: 'booking-a',
        bookingRef: 'SF-100001',
        customerId: 'user-cust-a',
        isGuest: false,
        customerName: 'Ali Khan',
        customerPhone: '+923001111111',
        customerCnic: '35201-0000001-1',
        listingId: 'listing-live-a',
        status: 'CONFIRMED',
        totalDays: 2,
        dailyRate: 8000,
        driverCharge: 0,
        subtotal: 16000,
        totalAmount: 16000,
        currencyCode: 'PKR',
        startDate: now,
        endDate: future,
        createdAt: now,
      },
    ] as any[],
    leads: [
      {
        id: 'lead-a',
        leadRef: 'LEAD-100001',
        customerId: 'user-cust-a',
        listingId: 'listing-live-a',
        listerId: 'lister-a',
        contactType: 'WHATSAPP',
        message: 'Is this available?',
        status: 'NEW',
        createdAt: now,
      },
    ] as any[],
    documentUploads: [] as any[],
    reviews: [
      {
        id: 'review-a',
        bookingId: 'booking-a',
        reviewerId: 'user-cust-a',
        revieweeId: 'user-lister-a',
        rating: 5,
        comment: 'Great car!',
        isPublished: true,
        createdAt: now,
      },
    ] as any[],
    reviewResponses: [] as any[],
    complaints: [
      {
        id: 'complaint-a',
        ticketRef: 'TKT-100001',
        userId: 'user-cust-a',
        subject: 'Question',
        description: 'Need help',
        category: 'GENERAL',
        status: 'OPEN',
        createdAt: now,
      },
    ] as any[],
    complaintMessages: [] as any[],
    auditLogs: [] as any[],
    savedVehicles: [] as any[],
    chatConversations: [
      {
        id: 'conv-a',
        bookingRef: 'SF-100001',
        about: 'Listing:listing-live-a',
        customerPhone: '+923001111111',
        customerName: 'Ali Khan',
        listerPhone: '+923003333333',
        listerName: 'Usman Tariq',
        unreadCountCustomer: 0,
        unreadCountLister: 0,
        lastMessageText: 'Hello',
        lastMessageAt: now,
        createdAt: now,
      },
    ] as any[],
    chatParticipants: [
      {
        id: 'part-1',
        conversationId: 'conv-a',
        userId: 'user-cust-a',
        role: 'CUSTOMER',
        name: 'Ali Khan',
        phone: '+923001111111',
      },
      {
        id: 'part-2',
        conversationId: 'conv-a',
        userId: 'user-lister-a',
        role: 'LISTER',
        name: 'Usman Tariq',
        phone: '+923003333333',
      },
    ] as any[],
    chatMessages: [] as any[],
    analyticsEvents: [] as any[],
  };

  function hydrateUser(u: any, selectOrInclude?: any): any {
    if (!u) return null;
    const base = {
      ...u,
      country: store.countries.find((c) => c.id === u.countryId) || null,
      customerProfile: store.customerProfiles.find((p) => p.userId === u.id) || null,
      listerProfile: store.listerProfiles.find((p) => p.userId === u.id) || null,
      driverProfile: store.driverProfiles.find((p) => p.userId === u.id) || null,
      agentProfile: store.agentProfiles.find((p) => p.userId === u.id) || null,
      documentUploads: store.documentUploads.filter((d) => d.userId === u.id),
      subscriptions: store.subscriptions
        .filter((s) => s.userId === u.id)
        .map((s) => ({ ...s, plan: store.plans.find((p) => p.id === s.planId) || null })),
    };
    if (selectOrInclude?.select) {
      return pickSelect(base, selectOrInclude.select);
    }
    return base;
  }

  function hydrateListing(l: any, include?: any): any {
    if (!l) return null;
    const lister = store.listerProfiles.find((p) => p.id === l.listerId);
    const listerUser = lister ? store.users.find((u) => u.id === lister.userId) : null;
    const userSelect = include?.lister?.include?.user?.select;
    return {
      ...l,
      category: store.categories.find((c) => c.id === l.categoryId) || null,
      manufacturer: store.manufacturers.find((m) => m.id === l.manufacturerId) || null,
      model: store.models.find((m) => m.id === l.modelId) || null,
      images: store.listingImages.filter((img) => img.listingId === l.id),
      lister: lister
        ? {
            ...lister,
            user: listerUser ? (userSelect ? pickSelect(listerUser, userSelect) : { ...listerUser }) : null,
          }
        : null,
      bookings: store.bookings.filter((b) => b.listingId === l.id),
    };
  }

  function hydrateConv(c: any): any {
    return {
      ...c,
      participants: store.chatParticipants.filter((p) => p.conversationId === c.id),
      messages: store.chatMessages.filter((m) => m.conversationId === c.id),
    };
  }

  return {
    $connect: async () => undefined,
    $disconnect: async () => undefined,
    $queryRaw: async () => [{ '?column?': 1 }],
    checkHealth: async () => ({ connected: true, latencyMs: 1 }),
    isDatabaseConnected: () => true,

    platformSettings: {
      findMany: async () => store.platformSettings,
      findUnique: async ({ where }: any) =>
        store.platformSettings.find((s) => s.key === where.key) || null,
      upsert: async ({ where, update, create }: any) => {
        const idx = store.platformSettings.findIndex((s) => s.key === where.key);
        if (idx >= 0) {
          store.platformSettings[idx] = { ...store.platformSettings[idx], ...update };
          return store.platformSettings[idx];
        }
        store.platformSettings.push(create);
        return create;
      },
    },

    country: {
      findMany: async ({ where }: any = {}) =>
        store.countries.filter((c) => matchesWhere(c, where)),
      findFirst: async ({ where }: any = {}) =>
        store.countries.find((c) => matchesWhere(c, where)) || null,
      findUnique: async ({ where }: any) =>
        store.countries.find((c) => (where.id ? c.id === where.id : c.code === where.code)) || null,
      update: async ({ where, data }: any) => {
        const idx = store.countries.findIndex((c) =>
          where.id ? c.id === where.id : c.code === where.code,
        );
        if (idx < 0) throw new Error('Not found');
        store.countries[idx] = { ...store.countries[idx], ...data };
        return store.countries[idx];
      },
    },

    user: {
      count: async ({ where }: any = {}) =>
        store.users.filter((u) => matchesWhere(u, where)).length,
      findMany: async ({ where, select }: any = {}) =>
        store.users
          .filter((u) => matchesWhere(u, where))
          .map((u) => hydrateUser(u, select ? { select } : undefined)),
      findFirst: async ({ where, select }: any) => {
        const found = store.users.find((u) => matchesWhere(u, where));
        return found ? hydrateUser(found, select ? { select } : undefined) : null;
      },
      findUnique: async ({ where, select }: any) => {
        const found = store.users.find((u) =>
          where.id ? u.id === where.id : where.phone ? u.phone === where.phone : u.email === where.email,
        );
        return found ? hydrateUser(found, select ? { select } : undefined) : null;
      },
      create: async ({ data }: any) => {
        const rec = {
          id: randomUUID(),
          ...data,
          deletedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        store.users.push(rec);
        return rec;
      },
      update: async ({ where, data, select }: any) => {
        const idx = store.users.findIndex((u) => u.id === where.id);
        if (idx < 0) throw new Error('Not found');
        store.users[idx] = { ...store.users[idx], ...data, updatedAt: new Date() };
        return select ? pickSelect(store.users[idx], select) : store.users[idx];
      },
    },

    customerProfile: {
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), ...data };
        store.customerProfiles.push(rec);
        return rec;
      },
    },

    listerProfile: {
      count: async () => store.listerProfiles.length,
      findUnique: async ({ where }: any) =>
        store.listerProfiles.find((p) => (where.id ? p.id === where.id : p.userId === where.userId)) ||
        null,
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), ...data };
        store.listerProfiles.push(rec);
        return rec;
      },
      update: async ({ where, data }: any) => {
        const idx = store.listerProfiles.findIndex((p) => p.id === where.id);
        store.listerProfiles[idx] = { ...store.listerProfiles[idx], ...data };
        return store.listerProfiles[idx];
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        store.listerProfiles.forEach((p, idx) => {
          if (matchesWhere(p, where)) {
            store.listerProfiles[idx] = { ...p, ...data };
            count++;
          }
        });
        return { count };
      },
    },

    driverProfile: {
      findMany: async ({ where, select }: any = {}) =>
        store.driverProfiles
          .filter((d) => {
            const u = store.users.find((usr) => usr.id === d.userId);
            return matchesWhere({ ...d, user: u }, where);
          })
          .map((d) => {
            const u = store.users.find((usr) => usr.id === d.userId);
            const hydrated = { ...d, user: u };
            return select ? pickSelect(hydrated, select) : hydrated;
          }),
      findFirst: async ({ where, select }: any) => {
        const found = store.driverProfiles.find((d) => {
          const u = store.users.find((usr) => usr.id === d.userId);
          return matchesWhere({ ...d, user: u }, where);
        });
        if (!found) return null;
        const u = store.users.find((usr) => usr.id === found.userId);
        return select ? pickSelect({ ...found, user: u }, select) : { ...found, user: u };
      },
      findUnique: async ({ where }: any) =>
        store.driverProfiles.find((d) => (where.id ? d.id === where.id : d.userId === where.userId)) ||
        null,
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), ...data };
        store.driverProfiles.push(rec);
        return rec;
      },
      update: async ({ where, data }: any) => {
        const idx = store.driverProfiles.findIndex((d) => d.id === where.id);
        store.driverProfiles[idx] = { ...store.driverProfiles[idx], ...data };
        return store.driverProfiles[idx];
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        store.driverProfiles.forEach((d, idx) => {
          if (matchesWhere(d, where)) {
            store.driverProfiles[idx] = { ...d, ...data };
            count++;
          }
        });
        return { count };
      },
    },

    agentProfile: {
      findMany: async ({ include }: any = {}) =>
        store.agentProfiles.map((a) => {
          const u = store.users.find((usr) => usr.id === a.userId) || null;
          return {
            ...a,
            user: u ? (include?.user?.select ? pickSelect(u, include.user.select) : u) : null,
          };
        }),
      findUnique: async ({ where, include }: any) => {
        const a = store.agentProfiles.find((ag) => ag.id === where.id);
        if (!a) return null;
        const u = store.users.find((usr) => usr.id === a.userId) || null;
        return {
          ...a,
          user: u ? (include?.user?.select ? pickSelect(u, include.user.select) : u) : null,
        };
      },
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), isActive: true, ...data, createdAt: new Date() };
        store.agentProfiles.push(rec);
        return rec;
      },
      update: async ({ where, data, include }: any) => {
        const idx = store.agentProfiles.findIndex((a) => a.id === where.id);
        store.agentProfiles[idx] = { ...store.agentProfiles[idx], ...data };
        const u = store.users.find((usr) => usr.id === store.agentProfiles[idx].userId) || null;
        return {
          ...store.agentProfiles[idx],
          user: u ? (include?.user?.select ? pickSelect(u, include.user.select) : u) : null,
        };
      },
    },

    vehicleCategory: {
      findMany: async () => store.categories,
      findFirst: async ({ where }: any = {}) =>
        store.categories.find((c) => matchesWhere(c, where)) || null,
      findUnique: async ({ where }: any) =>
        store.categories.find((c) => c.id === where.id) || null,
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), isActive: true, ...data };
        store.categories.push(rec);
        return rec;
      },
    },

    vehicleManufacturer: {
      findMany: async ({ where }: any = {}) =>
        store.manufacturers.filter((m) => matchesWhere(m, where)),
      findFirst: async ({ where }: any = {}) =>
        store.manufacturers.find((m) => matchesWhere(m, where)) || null,
      findUnique: async ({ where }: any) =>
        store.manufacturers.find((m) => m.id === where.id) || null,
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), isActive: true, ...data };
        store.manufacturers.push(rec);
        return rec;
      },
    },

    vehicleModel: {
      findMany: async ({ where }: any = {}) =>
        store.models.filter((m) => matchesWhere(m, where)),
      findFirst: async ({ where }: any = {}) =>
        store.models.find((m) => matchesWhere(m, where)) || null,
      findUnique: async ({ where }: any) =>
        store.models.find((m) => m.id === where.id) || null,
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), isActive: true, ...data };
        store.models.push(rec);
        return rec;
      },
    },

    subscriptionPlan: {
      findMany: async ({ where }: any = {}) =>
        store.plans.filter((p) => matchesWhere(p, where)),
      findUnique: async ({ where }: any) =>
        store.plans.find((p) => p.id === where.id) || null,
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), deletedAt: null, ...data };
        store.plans.push(rec);
        return rec;
      },
      update: async ({ where, data }: any) => {
        const idx = store.plans.findIndex((p) => p.id === where.id);
        store.plans[idx] = { ...store.plans[idx], ...data };
        return store.plans[idx];
      },
    },

    subscription: {
      findMany: async ({ where }: any = {}) =>
        store.subscriptions
          .filter((s) => matchesWhere(s, where))
          .map((s) => ({ ...s, plan: store.plans.find((p) => p.id === s.planId) || null })),
      findFirst: async ({ where }: any = {}) => {
        const found = store.subscriptions.find((s) => matchesWhere(s, where));
        return found
          ? { ...found, plan: store.plans.find((p) => p.id === found.planId) || null }
          : null;
      },
      findUnique: async ({ where }: any) => {
        const found = store.subscriptions.find((s) => s.id === where.id);
        return found
          ? { ...found, plan: store.plans.find((p) => p.id === found.planId) || null }
          : null;
      },
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), createdAt: new Date(), ...data };
        store.subscriptions.push(rec);
        return { ...rec, plan: store.plans.find((p) => p.id === rec.planId) || null };
      },
      update: async ({ where, data }: any) => {
        const idx = store.subscriptions.findIndex((s) => s.id === where.id);
        store.subscriptions[idx] = { ...store.subscriptions[idx], ...data };
        return store.subscriptions[idx];
      },
    },

    paymentMethod: {
      findUnique: async ({ where }: any) =>
        store.paymentMethods.find((p) => p.id === where.id) || null,
    },

    paymentRecord: {
      count: async ({ where }: any = {}) =>
        store.paymentRecords.filter((p) => matchesWhere(p, where)).length,
      findMany: async ({ where, include }: any = {}) =>
        store.paymentRecords
          .filter((p) => matchesWhere(p, where))
          .map((p) => {
            const u = store.users.find((usr) => usr.id === p.userId) || null;
            const sub = store.subscriptions.find((s) => s.id === p.subscriptionId) || null;
            return {
              ...p,
              user: u ? (include?.user?.select ? pickSelect(u, include.user.select) : u) : null,
              subscription: sub
                ? { ...sub, plan: store.plans.find((pl) => pl.id === sub.planId) || null }
                : null,
              paymentMethod: store.paymentMethods.find((pm) => pm.id === p.paymentMethodId) || null,
              proofs: store.paymentProofs.filter((pr) => pr.paymentRecordId === p.id),
            };
          }),
      findUnique: async ({ where, include }: any) => {
        const p = store.paymentRecords.find((pr) => pr.id === where.id) || null;
        if (!p) return null;
        const u = store.users.find((usr) => usr.id === p.userId) || null;
        const sub = store.subscriptions.find((s) => s.id === p.subscriptionId) || null;
        return {
          ...p,
          user: u ? (include?.user?.select ? pickSelect(u, include.user.select) : u) : null,
          subscription: sub
            ? { ...sub, plan: store.plans.find((pl) => pl.id === sub.planId) || null }
            : null,
          paymentMethod: store.paymentMethods.find((pm) => pm.id === p.paymentMethodId) || null,
          proofs: store.paymentProofs.filter((pr) => pr.paymentRecordId === p.id),
        };
      },
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), createdAt: new Date(), ...data };
        store.paymentRecords.push(rec);
        return rec;
      },
      update: async ({ where, data }: any) => {
        const idx = store.paymentRecords.findIndex((p) => p.id === where.id);
        store.paymentRecords[idx] = { ...store.paymentRecords[idx], ...data };
        return store.paymentRecords[idx];
      },
    },

    paymentProof: {
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), ...data };
        store.paymentProofs.push(rec);
        return rec;
      },
    },

    vehicleListing: {
      count: async ({ where }: any = {}) =>
        store.listings.filter((l) => matchesWhere(l, where)).length,
      findMany: async ({ where, skip = 0, take, include }: any = {}) => {
        const list = store.listings
          .filter((l) => matchesWhere(l, where))
          .map((l) => hydrateListing(l, include));
        return take ? list.slice(skip, skip + take) : list;
      },
      findUnique: async ({ where, include }: any) => {
        const found = store.listings.find((l) => l.id === where.id);
        return found ? hydrateListing(found, include) : null;
      },
      create: async ({ data }: any) => {
        const rec = {
          id: randomUUID(),
          deletedAt: null,
          viewCount: 0,
          inquiryCount: 0,
          bookingCount: 0,
          createdAt: new Date(),
          ...data,
        };
        store.listings.push(rec);
        return rec;
      },
      update: async ({ where, data }: any) => {
        const idx = store.listings.findIndex((l) => l.id === where.id);
        if (idx < 0) throw new Error('Not found');
        const next = { ...store.listings[idx] };
        for (const [k, v] of Object.entries(data)) {
          if (v && typeof v === 'object' && 'increment' in (v as any)) {
            next[k] = (next[k] || 0) + (v as any).increment;
          } else {
            next[k] = v;
          }
        }
        store.listings[idx] = next;
        return next;
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        store.listings.forEach((l, idx) => {
          if (matchesWhere(l, where)) {
            store.listings[idx] = { ...l, ...data };
            count++;
          }
        });
        return { count };
      },
    },

    listingImage: {
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), ...data };
        store.listingImages.push(rec);
        return rec;
      },
    },

    booking: {
      findMany: async ({ where, include }: any = {}) =>
        store.bookings
          .filter((b) => matchesWhere(b, where))
          .map((b) => {
            const cust = store.users.find((u) => u.id === b.customerId) || null;
            return {
              ...b,
              listing: hydrateListing(
                store.listings.find((l) => l.id === b.listingId),
                include?.listing?.include,
              ),
              customer: cust
                ? include?.customer?.select
                  ? pickSelect(hydrateUser(cust), include.customer.select)
                  : cust
                : null,
            };
          }),
      findFirst: async ({ where }: any = {}) =>
        store.bookings.find((b) => matchesWhere(b, where)) || null,
      findUnique: async ({ where, include }: any) => {
        const b = store.bookings.find((bk) => bk.id === where.id);
        if (!b) return null;
        const cust = store.users.find((u) => u.id === b.customerId) || null;
        return {
          ...b,
          listing: hydrateListing(
            store.listings.find((l) => l.id === b.listingId),
            include?.listing?.include,
          ),
          customer: cust
            ? include?.customer?.select
              ? pickSelect(hydrateUser(cust), include.customer.select)
              : cust
            : null,
        };
      },
      create: async ({ data, include }: any) => {
        const rec = { id: randomUUID(), createdAt: new Date(), ...data };
        store.bookings.push(rec);
        if (!include) return rec;
        return {
          ...rec,
          listing: include.listing
            ? hydrateListing(
                store.listings.find((l) => l.id === rec.listingId),
                include.listing?.include,
              )
            : undefined,
        };
      },
      update: async ({ where, data }: any) => {
        const idx = store.bookings.findIndex((b) => b.id === where.id);
        store.bookings[idx] = { ...store.bookings[idx], ...data };
        return store.bookings[idx];
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        store.bookings.forEach((b, idx) => {
          if (matchesWhere(b, where)) {
            store.bookings[idx] = { ...b, ...data };
            count++;
          }
        });
        return { count };
      },
    },

    lead: {
      findMany: async ({ where, include }: any = {}) =>
        store.leads
          .filter((l) => matchesWhere(l, where))
          .map((l) => {
            const cust = store.users.find((u) => u.id === l.customerId) || null;
            const lister = store.listerProfiles.find((p) => p.id === l.listerId) || null;
            const listerUser = lister
              ? store.users.find((u) => u.id === lister.userId) || null
              : null;
            const listerUserSelect = include?.lister?.include?.user?.select;
            return {
              ...l,
              customer: cust
                ? include?.customer?.select
                  ? pickSelect(cust, include.customer.select)
                  : cust
                : null,
              listing: hydrateListing(
                store.listings.find((lst) => lst.id === l.listingId),
                include?.listing?.include,
              ),
              lister: lister
                ? {
                    ...lister,
                    ...(include?.lister?.include?.user
                      ? {
                          user: listerUser
                            ? listerUserSelect
                              ? pickSelect(listerUser, listerUserSelect)
                              : listerUser
                            : null,
                        }
                      : {}),
                  }
                : null,
            };
          }),
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), createdAt: new Date(), ...data };
        store.leads.push(rec);
        return rec;
      },
    },

    documentUpload: {
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), createdAt: new Date(), ...data };
        store.documentUploads.push(rec);
        return rec;
      },
    },

    review: {
      findMany: async ({ where }: any = {}) =>
        store.reviews.filter((r) => matchesWhere(r, where)),
      findUnique: async ({ where }: any) =>
        store.reviews.find((r) =>
          where.id ? r.id === where.id : r.bookingId === where.bookingId,
        ) || null,
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), createdAt: new Date(), ...data };
        store.reviews.push(rec);
        return rec;
      },
    },

    reviewResponse: {
      findUnique: async ({ where }: any) =>
        store.reviewResponses.find((r) => r.reviewId === where.reviewId) || null,
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), createdAt: new Date(), ...data };
        store.reviewResponses.push(rec);
        return rec;
      },
    },

    complaint: {
      findMany: async ({ where, include }: any = {}) =>
        store.complaints
          .filter((c) => matchesWhere(c, where))
          .map((c) => {
            const u = store.users.find((usr) => usr.id === c.userId) || null;
            return {
              ...c,
              user: u ? (include?.user?.select ? pickSelect(u, include.user.select) : u) : null,
              messages: store.complaintMessages.filter((m) => m.complaintId === c.id),
            };
          }),
      findUnique: async ({ where }: any) =>
        store.complaints.find((c) => c.id === where.id) || null,
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), createdAt: new Date(), messages: [], ...data };
        store.complaints.push(rec);
        return rec;
      },
    },

    complaintMessage: {
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), createdAt: new Date(), ...data };
        store.complaintMessages.push(rec);
        return rec;
      },
    },

    auditLog: {
      findMany: async () => store.auditLogs,
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), createdAt: new Date(), ...data };
        store.auditLogs.push(rec);
        return rec;
      },
    },

    savedVehicle: {
      findMany: async ({ where }: any = {}) =>
        store.savedVehicles
          .filter((s) => matchesWhere(s, where))
          .map((s) => ({
            ...s,
            listing: hydrateListing(store.listings.find((l) => l.id === s.listingId)),
          })),
      findUnique: async ({ where }: any) => {
        const key = where.customerId_listingId;
        return (
          store.savedVehicles.find(
            (s) => s.customerId === key.customerId && s.listingId === key.listingId,
          ) || null
        );
      },
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), createdAt: new Date(), ...data };
        store.savedVehicles.push(rec);
        return rec;
      },
      delete: async ({ where }: any) => {
        const idx = store.savedVehicles.findIndex((s) => s.id === where.id);
        store.savedVehicles.splice(idx, 1);
      },
    },

    chatConversation: {
      findMany: async ({ where }: any = {}) =>
        store.chatConversations
          .map(hydrateConv)
          .filter((c) => matchesWhere(c, where)),
      findFirst: async ({ where }: any = {}) =>
        store.chatConversations
          .map(hydrateConv)
          .find((c) => matchesWhere(c, where)) || null,
      findUnique: async ({ where }: any) => {
        const found = store.chatConversations.find((c) => c.id === where.id);
        return found ? hydrateConv(found) : null;
      },
      create: async ({ data }: any) => {
        const id = randomUUID();
        const { participants, ...rest } = data;
        const conv = { id, createdAt: new Date(), unreadCountCustomer: 0, unreadCountLister: 0, ...rest };
        store.chatConversations.push(conv);
        if (participants?.create) {
          for (const p of participants.create) {
            store.chatParticipants.push({ id: randomUUID(), conversationId: id, ...p });
          }
        }
        return hydrateConv(conv);
      },
      update: async ({ where, data }: any) => {
        const idx = store.chatConversations.findIndex((c) => c.id === where.id);
        store.chatConversations[idx] = { ...store.chatConversations[idx], ...data };
        return store.chatConversations[idx];
      },
    },

    chatMessage: {
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), read: false, createdAt: new Date(), ...data };
        store.chatMessages.push(rec);
        return rec;
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        store.chatMessages.forEach((m, idx) => {
          if (matchesWhere(m, where)) {
            store.chatMessages[idx] = { ...m, ...data };
            count++;
          }
        });
        return { count };
      },
    },

    analyticsEvent: {
      findMany: async ({ where }: any = {}) =>
        store.analyticsEvents.filter((e) => matchesWhere(e, where)),
      create: async ({ data }: any) => {
        const rec = { id: randomUUID(), createdAt: new Date(), ...data };
        store.analyticsEvents.push(rec);
        return rec;
      },
    },
  };
}
