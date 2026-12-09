import { NextRequest, NextResponse } from 'next/server';
import { encryptPii, decryptPii } from '@/lib/piiCrypto';
import { getNeonSqlClient } from '@/lib/db';
import { getSessionFromRequest } from '@/lib/session';
import { syncFeaturedColumnsAndExpiry, checkPartnerFeaturedQuota } from '@/lib/featuredHelper';
import {
  jsonError,
  safeApiError,
  requireRoles,
  validateCsrfOrigin,
  isValidUuid,
  sanitizePlainText,
  parsePositiveNumber,
  parseNonNegativeNumber,
  parseIntInRange,
  parseEnum,
  maskSensitiveDocNumber,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
  Pragma: 'no-cache',
};

const VALID_DUTY_STATUSES = ['AVAILABLE', 'BUSY', 'ON_TRIP', 'OFFLINE'] as const;

/**
 * GET /api/drivers - Fetch chauffeur / driver profiles from Neon DB (masks CNIC & license publicly)
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const city = searchParams.get('city') ? sanitizePlainText(searchParams.get('city'), 50) : null;
    const userId = searchParams.get('userId');
    const requestedIncludePaused = searchParams.get('includePaused') === 'true';

    if (userId && !isValidUuid(userId)) {
      return jsonError('Invalid userId UUID format.', 400);
    }

    const session = await getSessionFromRequest(req);
    const isStaff = session?.role === 'SUPER_ADMIN' || session?.role === 'AGENT';
    const isOwnerQuery = Boolean(userId && session?.id === userId);
    const canSeePaused = isStaff || isOwnerQuery;
    const includePaused = requestedIncludePaused && canSeePaused;

    const sql = getNeonSqlClient();
    await syncFeaturedColumnsAndExpiry(sql, 'chauffeur_profiles');

    let rows;
    if (userId) {
      rows = await sql`
        SELECT
          c.id, c.user_id, c.city, c.experience_years, c.languages,
          c.hourly_rate_pkr, c.daily_12h_rate_pkr, c.outstation_daily_rate_pkr,
          c.monthly_rate_pkr, c.duty_status, c.verified_chauffeur,
          COALESCE(c.is_featured, false) as is_featured, c.featured_activated_at, c.featured_expires_at,
          COALESCE(c.full_name, u.full_name, 'Verified Captain') as name,
          c.full_name, COALESCE(c.phone, u.phone) as driver_phone,
          c.rating, c.vehicle_expertise, c.is_paused, c.bio,
          c.operating_cities, c.unavailable_dates,
          c.with_customer_car, c.outstation_available,
          c.cnic_number, c.license_number, c.license_category,
          c.created_at, c.updated_at,
          u.kyc_status, u.is_blocked
        FROM chauffeur_profiles c
        LEFT JOIN users u ON u.id = c.user_id
        WHERE (c.user_id = ${userId}::uuid OR c.id = ${userId}::uuid)
          AND (${canSeePaused} OR (COALESCE(c.is_paused, false) = false AND COALESCE(u.is_blocked, false) = false))
        ORDER BY COALESCE(c.is_featured, false) DESC, c.featured_activated_at DESC NULLS LAST, c.created_at DESC;
      `;
    } else if (city && city !== 'All Cities' && city !== 'All') {
      rows = await sql`
        SELECT
          c.id, c.user_id, c.city, c.experience_years, c.languages,
          c.hourly_rate_pkr, c.daily_12h_rate_pkr, c.outstation_daily_rate_pkr,
          c.monthly_rate_pkr, c.duty_status, c.verified_chauffeur,
          COALESCE(c.is_featured, false) as is_featured, c.featured_activated_at, c.featured_expires_at,
          COALESCE(c.full_name, u.full_name, 'Verified Captain') as name,
          c.full_name, COALESCE(c.phone, u.phone) as driver_phone,
          c.rating, c.vehicle_expertise, c.is_paused, c.bio,
          c.operating_cities, c.unavailable_dates,
          c.with_customer_car, c.outstation_available,
          c.cnic_number, c.license_number, c.license_category,
          c.created_at, c.updated_at,
          u.kyc_status, u.is_blocked
        FROM chauffeur_profiles c
        LEFT JOIN users u ON u.id = c.user_id
        WHERE (${includePaused} OR (COALESCE(c.is_paused, false) = false AND COALESCE(u.is_blocked, false) = false))
          AND LOWER(c.city) = LOWER(${city})
        ORDER BY COALESCE(c.is_featured, false) DESC, c.featured_activated_at DESC NULLS LAST, c.created_at DESC
        LIMIT 100;
      `;
    } else {
      rows = await sql`
        SELECT
          c.id, c.user_id, c.city, c.experience_years, c.languages,
          c.hourly_rate_pkr, c.daily_12h_rate_pkr, c.outstation_daily_rate_pkr,
          c.monthly_rate_pkr, c.duty_status, c.verified_chauffeur,
          COALESCE(c.is_featured, false) as is_featured, c.featured_activated_at, c.featured_expires_at,
          COALESCE(c.full_name, u.full_name, 'Verified Captain') as name,
          c.full_name, COALESCE(c.phone, u.phone) as driver_phone,
          c.rating, c.vehicle_expertise, c.is_paused, c.bio,
          c.operating_cities, c.unavailable_dates,
          c.with_customer_car, c.outstation_available,
          c.cnic_number, c.license_number, c.license_category,
          c.created_at, c.updated_at,
          u.kyc_status, u.is_blocked
        FROM chauffeur_profiles c
        LEFT JOIN users u ON u.id = c.user_id
        WHERE (${includePaused} OR (COALESCE(c.is_paused, false) = false AND COALESCE(u.is_blocked, false) = false))
        ORDER BY COALESCE(c.is_featured, false) DESC, c.featured_activated_at DESC NULLS LAST, c.created_at DESC
        LIMIT 100;
      `;
    }

    // Check which drivers the authenticated customer has a CONFIRMED/ACTIVE/COMPLETED booking with
    const unlockedDriverIds = new Set<string>();
    if (session && !isStaff && session.role === 'CUSTOMER' && isValidUuid(session.id)) {
      const bookedRows = await sql`
        SELECT DISTINCT driver_id
        FROM bookings
        WHERE customer_id = ${session.id}::uuid
          AND driver_id IS NOT NULL
          AND booking_status IN ('CONFIRMED', 'ACTIVE', 'COMPLETED');
      `.catch(() => []);
      for (const b of bookedRows) {
        if (b.driver_id) unlockedDriverIds.add(String(b.driver_id));
      }
    }

    const sanitizedDrivers = rows.map((d: any) => {
      const canSeeUnmasked =
        isStaff ||
        (session?.id && d.user_id === session.id) ||
        unlockedDriverIds.has(String(d.user_id));

      return {
        ...d,
        cnic_number: canSeeUnmasked ? decryptPii(d.cnic_number) : maskSensitiveDocNumber(decryptPii(d.cnic_number)),
        license_number: canSeeUnmasked ? decryptPii(d.license_number) : maskSensitiveDocNumber(decryptPii(d.license_number)),
      };
    });

    return NextResponse.json(
      { success: true, drivers: sanitizedDrivers, count: sanitizedDrivers.length },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to fetch drivers.');
  }
}

/**
 * POST /api/drivers - Create or update chauffeur profile for logged-in driver
 */
export async function POST(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['DRIVER', 'SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const {
      fullName,
      city,
      experienceYears,
      languages,
      hourlyRatePkr,
      daily12hRatePkr,
      outstationDailyRatePkr,
      monthlyRatePkr,
      dutyStatus,
      vehicleExpertise,
      phone,
      bio,
      operatingCities,
      unavailableDates,
      withCustomerCar,
      outstationAvailable,
      cnicNumber,
      licenseNumber,
      licenseCategory,
    } = body as Record<string, unknown>;

    const parsedExp = experienceYears !== undefined ? parseIntInRange(experienceYears, 0, 60) : 5;
    if (parsedExp === null) {
      return jsonError('experienceYears must be an integer between 0 and 60.', 400);
    }

    const parsedHourly = hourlyRatePkr !== undefined ? parsePositiveNumber(hourlyRatePkr, 100_000) : 600;
    const parsedDaily = daily12hRatePkr !== undefined ? parsePositiveNumber(daily12hRatePkr, 500_000) : 3000;
    const parsedOutstation = outstationDailyRatePkr !== undefined ? parsePositiveNumber(outstationDailyRatePkr, 500_000) : 4000;
    const parsedMonthly = monthlyRatePkr !== undefined && monthlyRatePkr !== null ? parseNonNegativeNumber(monthlyRatePkr, 5_000_000) : 45000;

    if (parsedHourly === null || parsedDaily === null || parsedOutstation === null || parsedMonthly === null) {
      return jsonError('Driver rates must be valid positive numbers.', 400);
    }

    const cleanDuty = dutyStatus ? parseEnum(dutyStatus, VALID_DUTY_STATUSES) : 'AVAILABLE';
    if (!cleanDuty) {
      return jsonError('Invalid dutyStatus.', 400);
    }

    const cleanLangs = Array.isArray(languages)
      ? languages.map((l) => sanitizePlainText(l, 30)).filter(Boolean).slice(0, 10)
      : null;
    const cleanExpertise = Array.isArray(vehicleExpertise)
      ? vehicleExpertise.map((e) => sanitizePlainText(e, 40)).filter(Boolean).slice(0, 15)
      : null;
    const cleanOpCities = Array.isArray(operatingCities)
      ? operatingCities.map((c) => sanitizePlainText(c, 50)).filter(Boolean).slice(0, 20)
      : null;
    const cleanUnavailable = Array.isArray(unavailableDates)
      ? unavailableDates.map((d) => sanitizePlainText(d, 30)).filter(Boolean).slice(0, 365)
      : null;

    const sql = getNeonSqlClient();
    const existing = await sql`SELECT id FROM chauffeur_profiles WHERE user_id = ${session.id}::uuid LIMIT 1`;

    if (existing.length > 0) {
      const updated = await sql`
        UPDATE chauffeur_profiles
        SET
          full_name = COALESCE(${fullName ? sanitizePlainText(fullName, 150) : null}, full_name),
          city = COALESCE(${city ? sanitizePlainText(city, 50) : null}, city),
          experience_years = COALESCE(${experienceYears !== undefined ? parsedExp : null}, experience_years),
          languages = COALESCE(${cleanLangs}, languages),
          hourly_rate_pkr = COALESCE(${hourlyRatePkr !== undefined ? parsedHourly : null}, hourly_rate_pkr),
          daily_12h_rate_pkr = COALESCE(${daily12hRatePkr !== undefined ? parsedDaily : null}, daily_12h_rate_pkr),
          outstation_daily_rate_pkr = COALESCE(${outstationDailyRatePkr !== undefined ? parsedOutstation : null}, outstation_daily_rate_pkr),
          monthly_rate_pkr = COALESCE(${monthlyRatePkr !== undefined ? parsedMonthly : null}, monthly_rate_pkr),
          duty_status = COALESCE(${dutyStatus ? cleanDuty : null}, duty_status),
          vehicle_expertise = COALESCE(${cleanExpertise}, vehicle_expertise),
          phone = COALESCE(${phone ? sanitizePlainText(phone, 30) : null}, phone),
          bio = COALESCE(${bio !== undefined ? sanitizePlainText(bio, 1500) : null}, bio),
          operating_cities = COALESCE(${cleanOpCities}, operating_cities),
          unavailable_dates = COALESCE(${cleanUnavailable}, unavailable_dates),
          with_customer_car = COALESCE(${typeof withCustomerCar === 'boolean' ? withCustomerCar : null}, with_customer_car),
          outstation_available = COALESCE(${typeof outstationAvailable === 'boolean' ? outstationAvailable : null}, outstation_available),
          cnic_number = COALESCE(${cnicNumber ? encryptPii(sanitizePlainText(cnicNumber, 30)) : null}, cnic_number),
          license_number = COALESCE(${licenseNumber ? encryptPii(sanitizePlainText(licenseNumber, 50)) : null}, license_number),
          license_category = COALESCE(${licenseCategory ? sanitizePlainText(licenseCategory, 20) : null}, license_category),
          updated_at = NOW()
        WHERE id = ${existing[0].id}
        RETURNING *;
      `;
      return NextResponse.json({ success: true, driver: updated[0] }, { headers: NO_STORE_HEADERS });
    }

    const inserted = await sql`
      INSERT INTO chauffeur_profiles (
        user_id, full_name, phone, city, experience_years, languages,
        hourly_rate_pkr, daily_12h_rate_pkr, outstation_daily_rate_pkr, monthly_rate_pkr,
        duty_status, verified_chauffeur, vehicle_expertise, bio, operating_cities,
        unavailable_dates, with_customer_car, outstation_available,
        cnic_number, license_number, license_category, rating, is_paused
      ) VALUES (
        ${session.id}::uuid,
        ${sanitizePlainText(fullName, 150) || session.name},
        ${sanitizePlainText(phone, 30) || session.phone},
        ${sanitizePlainText(city, 50) || session.city || 'Karachi'},
        ${parsedExp},
        ${cleanLangs || ['Urdu', 'English']},
        ${parsedHourly},
        ${parsedDaily},
        ${parsedOutstation},
        ${parsedMonthly},
        ${cleanDuty},
        false,
        ${cleanExpertise || ['Sedan', 'SUV']},
        ${bio ? sanitizePlainText(bio, 1500) : null},
        ${cleanOpCities || [sanitizePlainText(city, 50) || session.city || 'Karachi']},
        ${cleanUnavailable || []},
        ${typeof withCustomerCar === 'boolean' ? withCustomerCar : true},
        ${typeof outstationAvailable === 'boolean' ? outstationAvailable : true},
        ${cnicNumber ? sanitizePlainText(cnicNumber, 30) : null},
        ${licenseNumber ? sanitizePlainText(licenseNumber, 50) : null},
        ${licenseCategory ? sanitizePlainText(licenseCategory, 20) : null},
        4.8,
        false
      )
      RETURNING *;
    `;

    return NextResponse.json({ success: true, driver: inserted[0] }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to save driver profile.');
  }
}

/**
 * PATCH /api/drivers - Update driver duty status, rates, or pause state
 */
export async function PATCH(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['DRIVER', 'SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const { id, dutyStatus, isPaused, isFeatured, verifiedChauffeur, hourlyRatePkr, daily12hRatePkr, outstationDailyRatePkr, monthlyRatePkr, unavailableDates, bio } =
      body as Record<string, unknown>;

    if (id !== undefined && !isValidUuid(id)) {
      return jsonError('Invalid driver profile UUID.', 400);
    }

    let cleanDuty: string | null = null;
    if (dutyStatus !== undefined) {
      cleanDuty = parseEnum(dutyStatus, VALID_DUTY_STATUSES);
      if (!cleanDuty) {
        return jsonError('Invalid dutyStatus.', 400);
      }
    }

    const isAdmin = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';
    const sql = getNeonSqlClient();
    await syncFeaturedColumnsAndExpiry(sql, 'chauffeur_profiles');

    if (typeof isFeatured === 'boolean' && !isAdmin) {
      if (isFeatured) {
        const qCheck = await checkPartnerFeaturedQuota(sql, session.id, id ? String(id) : undefined);
        if (!qCheck.ok) {
          return jsonError(qCheck.error, qCheck.status);
        }
        const featRows = await sql`
          UPDATE chauffeur_profiles
          SET is_featured = true,
              featured_activated_at = COALESCE(featured_activated_at, NOW()),
              featured_expires_at = COALESCE(featured_expires_at, NOW() + (${qCheck.featuredDurationDays} * INTERVAL '1 day')),
              updated_at = NOW()
          WHERE ((${Boolean(id)} AND id = ${id ? String(id) : null}::uuid) OR (${!id} AND user_id = ${session.id}::uuid))
            AND user_id = ${session.id}::uuid
          RETURNING *;
        `;
        if (featRows.length === 0) return jsonError('Driver profile not found or unauthorized.', 404);
        return NextResponse.json({ success: true, driver: featRows[0] }, { headers: NO_STORE_HEADERS });
      } else {
        const unfeatRows = await sql`
          UPDATE chauffeur_profiles
          SET is_featured = false, updated_at = NOW()
          WHERE ((${Boolean(id)} AND id = ${id ? String(id) : null}::uuid) OR (${!id} AND user_id = ${session.id}::uuid))
            AND user_id = ${session.id}::uuid
          RETURNING *;
        `;
        if (unfeatRows.length === 0) return jsonError('Driver profile not found or unauthorized.', 404);
        return NextResponse.json({ success: true, driver: unfeatRows[0] }, { headers: NO_STORE_HEADERS });
      }
    }

    const cleanUnavailable = Array.isArray(unavailableDates)
      ? unavailableDates.map((d) => sanitizePlainText(d, 30)).filter(Boolean).slice(0, 365)
      : null;

    const updated = await sql`
      UPDATE chauffeur_profiles
      SET
        duty_status = COALESCE(${cleanDuty}, duty_status),
        is_paused = COALESCE(${typeof isPaused === 'boolean' ? isPaused : null}, is_paused),
        verified_chauffeur = COALESCE(${isAdmin && typeof verifiedChauffeur === 'boolean' ? verifiedChauffeur : null}, verified_chauffeur),
        hourly_rate_pkr = COALESCE(${hourlyRatePkr !== undefined ? parsePositiveNumber(hourlyRatePkr, 100_000) : null}, hourly_rate_pkr),
        daily_12h_rate_pkr = COALESCE(${daily12hRatePkr !== undefined ? parsePositiveNumber(daily12hRatePkr, 500_000) : null}, daily_12h_rate_pkr),
        outstation_daily_rate_pkr = COALESCE(${outstationDailyRatePkr !== undefined ? parsePositiveNumber(outstationDailyRatePkr, 500_000) : null}, outstation_daily_rate_pkr),
        monthly_rate_pkr = COALESCE(${monthlyRatePkr !== undefined ? parseNonNegativeNumber(monthlyRatePkr, 5_000_000) : null}, monthly_rate_pkr),
        unavailable_dates = COALESCE(${cleanUnavailable}, unavailable_dates),
        bio = COALESCE(${bio !== undefined ? sanitizePlainText(bio, 1500) : null}, bio),
        updated_at = NOW()
      WHERE ((${Boolean(id)} AND id = ${id ? String(id) : null}::uuid) OR (${!id} AND user_id = ${session.id}::uuid))
        AND (${isAdmin} OR user_id = ${session.id}::uuid)
      RETURNING *;
    `;

    if (updated.length === 0) {
      return jsonError('Driver profile not found or unauthorized.', 404);
    }

    return NextResponse.json({ success: true, driver: updated[0] }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to update driver profile.');
  }
}

export async function DELETE(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['DRIVER', 'SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const id = new URL(req.url).searchParams.get('id');
    if (!isValidUuid(id)) {
      return jsonError('Valid driver profile UUID is required.', 400);
    }

    const sql = getNeonSqlClient();
    const isAdmin = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';
    const del = await sql`
      DELETE FROM chauffeur_profiles
      WHERE id = ${id}::uuid AND (${isAdmin} OR user_id = ${session.id}::uuid)
      RETURNING id;
    `;

    if (del.length === 0) {
      return jsonError('Driver profile not found or unauthorized.', 404);
    }

    return NextResponse.json({ success: true, deletedId: id }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to delete driver profile.');
  }
}
