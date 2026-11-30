export const SAFE_USER_SELECT = {
  id: true,
  phone: true,
  phoneCountryCode: true,
  email: true,
  phoneVerified: true,
  emailVerified: true,
  userType: true,
  accountStatus: true,
  countryId: true,
  rejectionReason: true,
  approvedById: true,
  approvedAt: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

const SENSITIVE_USER_KEYS = ['passwordHash', 'lastLoginIp', 'deletedAt'];
const PRIVATE_SPEC_KEYS = [
  'ownerCnic',
  'cnicNumber',
  'cnicFrontUrl',
  'cnicBackUrl',
  'smartCardUrl',
  'authorityDocumentUrl',
  'secondaryPhone',
];

export function sanitizeUser<T extends Record<string, any> | null | undefined>(user: T): T {
  if (!user || typeof user !== 'object') return user;
  const clone: Record<string, any> = { ...user };
  for (const key of SENSITIVE_USER_KEYS) {
    delete clone[key];
  }
  return clone as T;
}

export function sanitizeRecordUsers<T>(record: T): T {
  if (record === null || record === undefined || typeof record !== 'object') {
    return record;
  }
  if (record instanceof Date) {
    return record;
  }
  if (Array.isArray(record)) {
    return record.map((item) => sanitizeRecordUsers(item)) as unknown as T;
  }

  const obj = record as Record<string, any>;
  const copy: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (SENSITIVE_USER_KEYS.includes(key)) {
      continue;
    }
    copy[key] = sanitizeRecordUsers(value);
  }
  return copy as T;
}

export function sanitizeListerForPublic(lister: any): any {
  if (!lister || typeof lister !== 'object') return lister;
  const cleanLister = sanitizeRecordUsers({ ...lister });
  delete cleanLister.taxNumber;
  delete cleanLister.businessRegNumber;
  if (cleanLister.user && typeof cleanLister.user === 'object') {
    cleanLister.user = {
      id: cleanLister.user.id,
      phone: cleanLister.user.phone,
      phoneCountryCode: cleanLister.user.phoneCountryCode,
      accountStatus: cleanLister.user.accountStatus,
    };
  }
  return cleanLister;
}

export function sanitizeListingForPublic(listing: any, includePrivate = false): any {
  if (!listing || typeof listing !== 'object') return listing;
  const clean = sanitizeRecordUsers(listing);

  if (includePrivate) {
    return clean;
  }

  delete clean.registrationNumber;
  delete clean.engineNumber;
  delete clean.chassisNumber;
  delete clean.bookings;

  if (clean.additionalSpecs && typeof clean.additionalSpecs === 'string') {
    try {
      const specs = JSON.parse(clean.additionalSpecs);
      for (const key of PRIVATE_SPEC_KEYS) {
        delete specs[key];
      }
      clean.additionalSpecs = JSON.stringify(specs);
    } catch {
      delete clean.additionalSpecs;
    }
  } else if (clean.additionalSpecs && typeof clean.additionalSpecs === 'object') {
    const specs = { ...clean.additionalSpecs };
    for (const key of PRIVATE_SPEC_KEYS) {
      delete specs[key];
    }
    clean.additionalSpecs = specs;
  }

  if (clean.lister && typeof clean.lister === 'object') {
    clean.lister = sanitizeListerForPublic(clean.lister);
  }

  return clean;
}
