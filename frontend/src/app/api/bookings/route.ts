import { NextRequest, NextResponse } from 'next/server';
import { ensureLegacyUserRow } from '@/lib/legacyUserMirror';
import { getNeonSqlClient } from '@/lib/db';
import { logAuditEvent } from '@/lib/auditLogServer';
import {
  jsonError,
  safeApiError,
  requireSession,
  validateCsrfOrigin,
  isValidUuid,
  sanitizePlainText,
  sanitizeJsonMetadata,
  parseNonNegativeNumber,
  parseIsoDate,
  parseEnum,
  VALID_BOOKING_STATUSES,
  canTransitionBookingStatus,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, max-age=0',
  Pragma: 'no-cache',
};

const VALID_SERVICE_TYPES = [
  'RENT_A_CAR',
  'HIRE_A_DRIVER',
  'CITY_TO_CITY',
  'PICK_AND_DROP',
  'HOME_SHIFTING',
] as const;

function maskBookingPii(row: any, sessionUserId: string, isStaff: boolean) {
  const isProvider = row.lister_id === sessionUserId || row.driver_id === sessionUserId;
  const isUnlocked =
    isStaff ||
    isProvider ||
    ['CONFIRMED', 'ACTIVE', 'COMPLETED'].includes(String(row.booking_status || '').toUpperCase());

  if (isUnlocked) return row;

  const cloned = { ...row };
  if (cloned.metadata && typeof cloned.metadata === 'object') {
    const meta = { ...cloned.metadata };
    if (meta.driverCnic) meta.driverCnic = '****-*******-*';
    if (meta.driverLicense) meta.driverLicense = '****';
    cloned.metadata = meta;
  }
  return cloned;
}

/**
 * GET /api/bookings - Fetch bookings for current user (customer, lister, driver, or admin)
 */
export async function GET(req: NextRequest) {
  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const sql = getNeonSqlClient();
    const isAdmin = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';

    const rows = isAdmin
      ? await sql`
          SELECT b.*,
                 COALESCE(b.customer_name, cu.full_name) as customer_name,
                 COALESCE(b.customer_phone, cu.phone) as customer_phone,
                 lu.full_name as lister_name, lu.business_name as lister_business_name, lu.phone as lister_phone,
                 v.title as vehicle_title, v.registration_number as vehicle_reg, v.city as vehicle_city
          FROM bookings b
          LEFT JOIN users cu ON cu.id = b.customer_id
          LEFT JOIN users lu ON lu.id = b.lister_id
          LEFT JOIN vehicle_listings v ON v.id = b.vehicle_id
          ORDER BY b.created_at DESC
          LIMIT 200;
        `
      : await sql`
          SELECT b.*,
                 COALESCE(b.customer_name, cu.full_name) as customer_name,
                 COALESCE(b.customer_phone, cu.phone) as customer_phone,
                 lu.full_name as lister_name, lu.business_name as lister_business_name, lu.phone as lister_phone,
                 v.title as vehicle_title, v.registration_number as vehicle_reg, v.city as vehicle_city
          FROM bookings b
          LEFT JOIN users cu ON cu.id = b.customer_id
          LEFT JOIN users lu ON lu.id = b.lister_id
          LEFT JOIN vehicle_listings v ON v.id = b.vehicle_id
          WHERE b.customer_id = ${session.id}::uuid
             OR b.lister_id = ${session.id}::uuid
             OR b.driver_id = ${session.id}::uuid
          ORDER BY b.created_at DESC
          LIMIT 100;
        `;

    const maskedRows = rows.map((r: any) => maskBookingPii(r, session.id, isAdmin));

    return NextResponse.json(
      { success: true, bookings: maskedRows, count: maskedRows.length },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to fetch bookings.');
  }
}

/**
 * POST /api/bookings - Create a new booking in Neon DB with server-side validation
 */
export async function POST(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const { session } = auth;
  await ensureLegacyUserRow(session).catch(() => {});

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const {
      listerId,
      driverId,
      vehicleId,
      listingId,
      listingTitle,
      serviceType,
      startDate,
      endDate,
      pickupLocation,
      dropoffLocation,
      totalAmountPkr,
      customerCnic,
      dutyType,
      vehicleProvided,
      specialRequests,
      metadata,
    } = body as Record<string, unknown>;

    const cleanService = parseEnum(serviceType || 'RENT_A_CAR', VALID_SERVICE_TYPES);
    if (!cleanService) {
      return jsonError('Invalid serviceType.', 400);
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    const startStr = startDate ? parseIsoDate(startDate) : todayStr;
    const endStr = endDate ? parseIsoDate(endDate) : startStr;
    if (!startStr || !endStr) {
      return jsonError('Invalid startDate or endDate (expected YYYY-MM-DD).', 400);
    }

    const startDt = new Date(startStr.slice(0, 10));
    const endDt = new Date(endStr.slice(0, 10));
    if (endDt.getTime() < startDt.getTime()) {
      return jsonError('endDate cannot be before startDate.', 400);
    }

    const days = Math.max(1, Math.round((endDt.getTime() - startDt.getTime()) / 86_400_000) + 1);
    if (days > 365) {
      return jsonError('Booking duration cannot exceed 365 days.', 400);
    }

    if (listerId && !isValidUuid(listerId)) return jsonError('Invalid listerId UUID.', 400);
    if (driverId && !isValidUuid(driverId)) return jsonError('Invalid driverId UUID.', 400);
    if (vehicleId && !isValidUuid(vehicleId)) return jsonError('Invalid vehicleId UUID.', 400);

    const sql = getNeonSqlClient();

    let resolvedListerId: string | null = isValidUuid(listerId) ? listerId : null;
    let resolvedListingTitle = sanitizePlainText(listingTitle, 200) || null;
    let verifiedAmount = parseNonNegativeNumber(totalAmountPkr, 100_000_000);
    if (verifiedAmount === null) {
      return jsonError('totalAmountPkr must be a non-negative number.', 400);
    }

    // Server-side verification when booking an actual DB vehicle listing
    if (isValidUuid(vehicleId)) {
      const vehRows = await sql`
        SELECT id, owner_id, title, daily_rate_pkr, is_paused
        FROM vehicle_listings
        WHERE id = ${vehicleId}::uuid
        LIMIT 1;
      `;
      if (vehRows.length === 0) {
        return jsonError('Selected vehicle listing was not found.', 404);
      }
      const veh = vehRows[0];
      if (veh.is_paused) {
        return jsonError('This vehicle listing is currently paused and unavailable.', 409);
      }
      resolvedListerId = veh.owner_id;
      resolvedListingTitle = resolvedListingTitle || veh.title;
      const dailyRate = Number(veh.daily_rate_pkr || 0);
      if (dailyRate > 0) {
        verifiedAmount = dailyRate * days;
      }
    }

    const ref = `BKG-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
    const cleanPickup = sanitizePlainText(pickupLocation, 250) || session.city || 'Karachi';
    const cleanDropoff = sanitizePlainText(dropoffLocation, 250) || cleanPickup;
    const cleanListingIdStr = listingId ? sanitizePlainText(listingId, 100) : (isValidUuid(vehicleId) ? vehicleId : null);

    const inserted = await sql`
      INSERT INTO bookings (
        booking_reference, customer_id, lister_id, driver_id, service_type,
        vehicle_id, listing_id, listing_title, start_date, end_date, days,
        pickup_location, dropoff_location, total_amount_pkr, payment_status, booking_status,
        customer_name, customer_phone, customer_cnic, duty_type, vehicle_provided,
        special_requests, metadata
      ) VALUES (
        ${ref},
        ${session.id}::uuid,
        ${resolvedListerId}::uuid,
        ${isValidUuid(driverId) ? driverId : null}::uuid,
        ${cleanService},
        ${isValidUuid(vehicleId) ? vehicleId : null}::uuid,
        ${cleanListingIdStr},
        ${resolvedListingTitle},
        ${startStr.slice(0, 10)}::date,
        ${endStr.slice(0, 10)}::date,
        ${days},
        ${cleanPickup},
        ${cleanDropoff},
        ${verifiedAmount},
        'PAY_ON_PICKUP',
        'PENDING',
        ${session.name},
        ${session.phone},
        ${customerCnic ? sanitizePlainText(customerCnic, 30) : null},
        ${dutyType ? sanitizePlainText(dutyType, 50) : null},
        ${vehicleProvided ? sanitizePlainText(vehicleProvided, 150) : null},
        ${specialRequests ? sanitizePlainText(specialRequests, 1000) : null},
        ${JSON.stringify(metadata && typeof metadata === 'object' ? sanitizeJsonMetadata(metadata) : {})}::jsonb
      )
      RETURNING *;
    `;

    logAuditEvent({
      actorId: session.id,
      actorRole: session.role,
      actionType: 'BOOKING_CREATED',
      targetResource: 'BOOKING',
      resourceId: inserted[0].id,
      stateDelta: { serviceType: cleanService, days, totalAmountPkr: verifiedAmount },
    }).catch(() => {});

    const bookingLink = resolvedListerId
      ? session.role === 'DRIVER'
        ? '/driver?tab=requests'
        : '/lister?tab=requests'
      : '/customer?tab=bookings';
    const recipients = [
      ...(resolvedListerId ? [{ userId: resolvedListerId, title: 'New booking request' }] : []),
      ...(isValidUuid(driverId) && driverId !== resolvedListerId
        ? [{ userId: driverId, title: 'New booking request' }]
        : []),
      { userId: session.id, title: 'Booking request sent' },
    ];
    for (const recipient of recipients) {
      const isCustomer = recipient.userId === session.id;
      const linkUrl = isCustomer
        ? '/customer?tab=bookings'
        : recipient.userId === driverId
          ? '/driver?tab=requests'
          : bookingLink;
      await sql`
        INSERT INTO notifications (user_id, type, title, message, link_url, is_read)
        VALUES (
          ${recipient.userId}::uuid,
          'BOOKING_ALERT',
          ${recipient.title},
          ${isCustomer
            ? `Your booking request for ${resolvedListingTitle || 'a listing'} was sent.`
            : `${session.name} requested ${resolvedListingTitle || 'a booking'} (${ref}).`},
          ${linkUrl},
          FALSE
        );
      `.catch((error: unknown) => {
        console.error('Failed to create booking notification:', error);
      });
    }

    const created = inserted[0];
    if (created.lister_id) {
      await sql`
        INSERT INTO notifications (user_id, type, title, message, link_url)
        VALUES (
          ${created.lister_id}::uuid,
          'BOOKING_REQUEST',
          ${`New booking request ${created.booking_reference}`},
          ${`${created.customer_name || 'A customer'} requested ${created.listing_title || 'your vehicle'} from ${String(created.start_date).slice(0, 10)} to ${String(created.end_date).slice(0, 10)}.`},
          '/lister?tab=requests'
        );
      `.catch(() => {});
    }

    return NextResponse.json({ success: true, booking: created }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to create booking.');
  }
}

/**
 * PATCH /api/bookings - Update booking status with strict role state-transition RBAC
 */
export async function PATCH(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const {
      id,
      bookingStatus,
      cancellationReason,
      assignedDriverName,
      assignedDriverPhone,
      assignedVehicleReg,
    } = body as Record<string, unknown>;

    if (!isValidUuid(id)) {
      return jsonError('Valid booking UUID is required.', 400);
    }

    const nextStatus = bookingStatus ? parseEnum(bookingStatus, VALID_BOOKING_STATUSES) : null;
    if (bookingStatus !== undefined && !nextStatus) {
      return jsonError('Invalid bookingStatus.', 400);
    }

    const sql = getNeonSqlClient();
    const existingRows = await sql`
      SELECT id, booking_reference, listing_title, customer_id, lister_id, driver_id, booking_status
      FROM bookings
      WHERE id = ${id}::uuid
      LIMIT 1;
    `;

    if (existingRows.length === 0) {
      return jsonError('Booking not found.', 404);
    }

    const b = existingRows[0];
    const isStaff = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';
    const isCustomer = b.customer_id === session.id;
    const isProvider = b.lister_id === session.id || b.driver_id === session.id;

    if (!isStaff && !isCustomer && !isProvider) {
      return jsonError('Forbidden: You are not a participant of this booking.', 403);
    }

    if (
      nextStatus &&
      !canTransitionBookingStatus(session.role, b.booking_status, nextStatus, {
        isCustomer,
        isProvider,
        isStaff,
      })
    ) {
      return jsonError(
        `Forbidden: Role ${session.role} cannot transition booking from ${b.booking_status} to ${nextStatus}.`,
        403
      );
    }

    const canAssignDriver = isStaff || isProvider;
    const updated = await sql`
      UPDATE bookings
      SET
        booking_status = COALESCE(${nextStatus}::booking_status_enum, booking_status),
        confirmed_at = CASE WHEN ${nextStatus} = 'CONFIRMED' AND confirmed_at IS NULL THEN NOW() ELSE confirmed_at END,
        cancellation_reason = COALESCE(${cancellationReason ? sanitizePlainText(cancellationReason, 500) : null}, cancellation_reason),
        assigned_driver_name = COALESCE(${canAssignDriver && assignedDriverName ? sanitizePlainText(assignedDriverName, 100) : null}, assigned_driver_name),
        assigned_driver_phone = COALESCE(${canAssignDriver && assignedDriverPhone ? sanitizePlainText(assignedDriverPhone, 20) : null}, assigned_driver_phone),
        assigned_vehicle_reg = COALESCE(${canAssignDriver && assignedVehicleReg ? sanitizePlainText(assignedVehicleReg, 50) : null}, assigned_vehicle_reg),
        updated_at = NOW()
      WHERE id = ${id}::uuid
      RETURNING *;
    `;

    logAuditEvent({
      actorId: session.id,
      actorRole: session.role,
      actionType: 'BOOKING_UPDATED',
      targetResource: 'BOOKING',
      resourceId: id,
      stateDelta: { fromStatus: b.booking_status, toStatus: nextStatus },
    }).catch(() => {});

    if (nextStatus && nextStatus !== b.booking_status) {
      const recipients = [b.customer_id, b.lister_id, b.driver_id]
        .filter((userId): userId is string => Boolean(userId) && userId !== session.id);
      const statusMessage = `Booking ${b.booking_reference || ''} for ${b.listing_title || 'your listing'} is now ${nextStatus}.`.trim();
      for (const userId of Array.from(new Set(recipients))) {
        const linkUrl = userId === b.customer_id
          ? '/customer?tab=bookings'
          : userId === b.driver_id
            ? '/driver?tab=requests'
            : '/lister?tab=requests';
        await sql`
          INSERT INTO notifications (user_id, type, title, message, link_url, is_read)
          VALUES (
            ${userId}::uuid,
            'BOOKING_UPDATE',
            ${`Booking ${nextStatus.toLowerCase().replaceAll('_', ' ')}`},
            ${statusMessage},
            ${linkUrl},
            FALSE
          );
        `.catch((error: unknown) => {
          console.error('Failed to create booking status notification:', error);
        });
      }
    }

    return NextResponse.json(
      { success: true, booking: maskBookingPii(updated[0], session.id, isStaff) },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to update booking.');
  }
}
