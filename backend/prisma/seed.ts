import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding initial marketplace data...');

  // 1. Platform Settings - Default to PAKISTAN_ONLY mode
  const platformMode = await prisma.platformSettings.upsert({
    where: { key: 'PLATFORM_OPERATION_MODE' },
    update: {},
    create: {
      key: 'PLATFORM_OPERATION_MODE',
      value: JSON.stringify({ mode: 'PAKISTAN_ONLY' }), // 'PAKISTAN_ONLY' or 'INTERNATIONAL'
      description: 'Platform country operation mode: PAKISTAN_ONLY or INTERNATIONAL',
    },
  });

  const driverFeature = await prisma.platformSettings.upsert({
    where: { key: 'DRIVER_PORTAL_ENABLED' },
    update: {},
    create: {
      key: 'DRIVER_PORTAL_ENABLED',
      value: JSON.stringify({ enabled: true }),
      description: 'Global master toggle for Driver Portal and subscriptions',
    },
  });

  const maxCountries = await prisma.platformSettings.upsert({
    where: { key: 'MAX_ACTIVE_COUNTRIES' },
    update: {},
    create: {
      key: 'MAX_ACTIVE_COUNTRIES',
      value: JSON.stringify({ limit: 10 }),
      description: 'Maximum number of simultaneously active countries',
    },
  });

  console.log('Platform settings seeded:', { platformMode: platformMode.key, driverFeature: driverFeature.key, maxCountries: maxCountries.key });

  // 2. Initial Launch Country: Pakistan (Active, Default, Locked)
  const pakistan = await prisma.country.upsert({
    where: { code: 'PK' },
    update: {},
    create: {
      code: 'PK',
      name: 'Pakistan',
      nativeName: 'پاکستان',
      phoneCode: '+92',
      currencyCode: 'PKR',
      currencySymbol: 'Rs',
      flagEmoji: '🇵🇰',
      status: 'ACTIVE',
      displayOrder: 1,
      isDefault: true,
      registrationConfig: JSON.stringify({
        customerIdentity: 'CNIC',
        individualListerIdentity: 'CNIC',
        businessListerIdentity: 'CNIC + NTN + Business Certificate',
        driverIdentity: 'CNIC + Driving Licence',
        vehicleDocuments: 'Registration Card / Book',
      }),
      identityRequirements: JSON.stringify({
        customer: { idType: 'CNIC', regex: '^[0-9]{5}-[0-9]{7}-[0-9]{1}$', mask: 'XXXXX-XXXXXXX-X' },
        lister: { idType: 'CNIC', regex: '^[0-9]{5}-[0-9]{7}-[0-9]{1}$', mask: 'XXXXX-XXXXXXX-X' },
        driver: { idType: 'CNIC', regex: '^[0-9]{5}-[0-9]{7}-[0-9]{1}$', mask: 'XXXXX-XXXXXXX-X' },
      }),
      businessRequirements: JSON.stringify({
        taxIdentifierLabel: 'NTN (National Tax Number)',
        requiresRegistrationCertificate: true,
        requiresRepresentativeAuth: true,
      }),
      vehicleRequirements: JSON.stringify({
        documents: ['REGISTRATION_CARD', 'REGISTRATION_BOOK', 'TOKEN_TAX'],
      }),
      driverRequirements: JSON.stringify({
        documents: ['DRIVING_LICENCE', 'CNIC'],
      }),
      activatedAt: new Date(),
    },
  });

  // Phone prefix mapping
  await prisma.phoneCountryCode.upsert({
    where: { phoneCode: '+92' },
    update: {},
    create: {
      phoneCode: '+92',
      countryId: pakistan.id,
      isPrimary: true,
    },
  });

  console.log('Pakistan seeded as default active country:', pakistan.name);

  // 3. Document Requirements for Pakistan
  const docReqs = [
    { userType: 'CUSTOMER', docType: 'CNIC', label: 'CNIC (Front & Back)', mandatory: true, hasExpiry: true },
    { userType: 'INDIVIDUAL_LISTER', docType: 'CNIC', label: 'CNIC (Front & Back)', mandatory: true, hasExpiry: true },
    { userType: 'BUSINESS_LISTER', docType: 'CNIC', label: 'Owner / Rep CNIC', mandatory: true, hasExpiry: true },
    { userType: 'BUSINESS_LISTER', docType: 'NTN', label: 'NTN Certificate', mandatory: true, hasExpiry: false },
    { userType: 'BUSINESS_LISTER', docType: 'BUSINESS_REG', label: 'Company Registration / Incorporation', mandatory: true, hasExpiry: false },
    { userType: 'DRIVER', docType: 'CNIC', label: 'CNIC (Front & Back)', mandatory: true, hasExpiry: true },
    { userType: 'DRIVER', docType: 'DRIVING_LICENCE', label: 'Valid Driving Licence', mandatory: true, hasExpiry: true },
  ];

  for (const doc of docReqs) {
    const existingDoc = await prisma.countryDocumentRequirement.findFirst({
      where: {
        countryId: pakistan.id,
        userType: doc.userType,
        documentType: doc.docType,
      },
    });
    if (!existingDoc) {
      await prisma.countryDocumentRequirement.create({
        data: {
          countryId: pakistan.id,
          userType: doc.userType,
          documentType: doc.docType,
          documentLabel: doc.label,
          isMandatory: doc.mandatory,
          hasExpiry: doc.hasExpiry,
        },
      });
    }
  }

  // 4. Subscription Plans for Pakistan (Listers & Drivers separate)
  const plans = [
    {
      countryId: pakistan.id,
      targetType: 'LISTER',
      name: 'Standard Lister Plan',
      description: 'Starter plan for individual vehicle owners',
      billingCycle: 'MONTHLY',
      price: 2500.00,
      currencyCode: 'PKR',
      maxListings: 3,
      maxFeaturedListings: 0,
      features: JSON.stringify({ prioritySupport: false, whatsappLeads: true, callLeads: true }),
    },
    {
      countryId: pakistan.id,
      targetType: 'LISTER',
      name: 'Business Pro Fleet',
      description: 'Professional tier for rental agencies and fleet owners',
      billingCycle: 'MONTHLY',
      price: 10000.00,
      currencyCode: 'PKR',
      maxListings: 25,
      maxFeaturedListings: 5,
      features: JSON.stringify({ prioritySupport: true, whatsappLeads: true, callLeads: true, analytics: true }),
    },
    {
      countryId: pakistan.id,
      targetType: 'DRIVER',
      name: 'Verified Driver Membership',
      description: 'Monthly access pass for certified freelance/rental drivers',
      billingCycle: 'MONTHLY',
      price: 1500.00,
      currencyCode: 'PKR',
      maxListings: null,
      maxFeaturedListings: 0,
      features: JSON.stringify({ profileVerificationBadge: true, directCustomerConnect: true }),
    },
  ];

  for (const p of plans) {
    const existing = await prisma.subscriptionPlan.findFirst({
      where: { countryId: p.countryId, name: p.name },
    });
    if (!existing) {
      await prisma.subscriptionPlan.create({ data: p });
    }
  }

  // 5. Initial Payment Method for Pakistan (Manual Bank Transfer & QR)
  const existingPayMethod = await prisma.paymentMethod.findFirst({
    where: { countryId: pakistan.id, name: 'Direct Bank Transfer' },
  });

  if (!existingPayMethod) {
    await prisma.paymentMethod.create({
      data: {
        countryId: pakistan.id,
        methodType: 'BANK_TRANSFER',
        name: 'Direct Bank Transfer',
        currencyCode: 'PKR',
        bankName: 'Meezan Bank Limited',
        accountHolderName: 'Vehicle Rental Marketplace Pvt Ltd',
        accountNumber: '01020304050607',
        iban: 'PK12MEZN0001020304050607',
        branchInfo: 'Gulberg Branch, Lahore',
        paymentInstructions: 'Please transfer subscription fee to the bank details above. Upload screenshot receipt and enter reference transaction ID.',
        requireTransactionRef: true,
        requirePaymentProof: true,
        isActive: true,
        displayOrder: 1,
      },
    });
  }

  // 6. Base Vehicle Categories
  const categories = [
    { name: 'Cars', slug: 'cars', displayOrder: 1 },
    { name: 'Motorcycles', slug: 'motorcycles', displayOrder: 2 },
    { name: 'Scooters', slug: 'scooters', displayOrder: 3 },
    { name: 'Vans', slug: 'vans', displayOrder: 4 },
    { name: 'Buses', slug: 'buses', displayOrder: 5 },
    { name: 'Pickup Trucks', slug: 'pickup-trucks', displayOrder: 6 },
    { name: 'Commercial Trucks', slug: 'commercial-trucks', displayOrder: 7 },
    { name: 'Heavy Trucks', slug: 'heavy-trucks', displayOrder: 8 },
    { name: 'Trailers', slug: 'trailers', displayOrder: 9 },
    { name: 'Construction Vehicles', slug: 'construction-vehicles', displayOrder: 10 },
    { name: 'Agricultural Vehicles', slug: 'agricultural-vehicles', displayOrder: 11 },
    { name: 'Special-Purpose Vehicles', slug: 'special-purpose-vehicles', displayOrder: 12 },
  ];

  for (const cat of categories) {
    await prisma.vehicleCategory.upsert({
      where: { slug: cat.slug },
      update: {},
      create: cat,
    });
  }

  // 7. Seed Sample Manufacturers & Models for Cars
  const carsCategory = await prisma.vehicleCategory.findUnique({ where: { slug: 'cars' } });
  if (carsCategory) {
    const findOrCreateManufacturer = async (name: string, slug: string) => {
      const existing = await prisma.vehicleManufacturer.findFirst({
        where: { name, categoryId: carsCategory.id },
      });
      if (existing) return existing;
      return prisma.vehicleManufacturer.create({
        data: { name, slug, categoryId: carsCategory.id },
      });
    };

    const findOrCreateModel = async (manufacturerId: string, name: string, slug: string) => {
      const existing = await prisma.vehicleModel.findFirst({
        where: { manufacturerId, name },
      });
      if (existing) return existing;
      return prisma.vehicleModel.create({
        data: { name, slug, manufacturerId },
      });
    };

    const toyota = await findOrCreateManufacturer('Toyota', 'toyota');
    const honda = await findOrCreateManufacturer('Honda', 'honda');
    const suzuki = await findOrCreateManufacturer('Suzuki', 'suzuki');

    // Models
    await findOrCreateModel(toyota.id, 'Corolla', 'corolla');
    await findOrCreateModel(honda.id, 'Civic', 'civic');
    await findOrCreateModel(suzuki.id, 'Alto', 'alto');
  }

  console.log('Seed completed successfully!');
}

main()
  .catch((e) => {
    console.error('Seeding error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

