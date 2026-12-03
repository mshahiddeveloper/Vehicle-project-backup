import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { getSessionFromRequest } from '@/lib/session';
import { syncFeaturedColumnsAndExpiry, checkPartnerFeaturedQuota } from '@/lib/featuredHelper';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  requireRoles,
  validateCsrfOrigin,
  isValidUuid,
  sanitizePlainText,
  parsePositiveNumber,
  parseNonNegativeNumber,
  parseIntInRange,
  parseIsoDate,
  parseEnum,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const VALID_BOOKING_MODES = ['SEATS', 'FULL_CAR', 'BOTH'] as const;
const VALID_TRIP_STATUSES = ['SCHEDULED', 'BOARDING', 'DEPARTED', 'COMPLETED', 'CANCELLED'] as const;

/**
 * GET /api/intercity - Search and list scheduled intercity trips (Vertical 3 - City to City)
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const origin = searchParams.get('originCity') || searchParams.get('from');
    const destination = searchParams.get('destinationCity') || searchParams.get('to');
    const providerId = searchParams.get('providerId');
    const requestedIncludePaused = searchParams.get('includePaused') === 'true';

    if (providerId && !isValidUuid(providerId)) {
      return jsonError('Invalid providerId UUID format.', 400);
    }

    const session = await getSessionFromRequest(req);
    const isStaff = session?.role === 'SUPER_ADMIN' || session?.role === 'AGENT';
    const isOwnerQuery = Boolean(providerId && session?.id === providerId);
    const canSeePaused = isStaff || isOwnerQuery;
    const includePaused = requestedIncludePaused && canSeePaused;

    const cleanOrigin = origin ? sanitizePlainText(origin, 50) : null;
    const cleanDest = destination ? sanitizePlainText(destination, 50) : null;

    const sql = getNeonSqlClient();
    await syncFeaturedColumnsAndExpiry(sql, 'intercity_trips');

    let trips;
    if (providerId) {
      trips = await sql`
        SELECT
          t.id, t.provider_id, t.origin_city, t.destination_city, t.route_via,
          t.departure_time, t.vehicle_type, t.total_seats, t.available_seats,
          t.per_seat_fare_pkr, t.full_car_fare_pkr, t.booking_mode, t.rating,
          t.is_paused, t.status, t.created_at,
          COALESCE(t.is_featured, false) as is_featured, t.featured_activated_at, t.featured_expires_at,
          COALESCE(t.operator_name, u.business_name, u.full_name) as operator_name,
          COALESCE(t.phone, u.phone) as phone,
          u.full_name as provider_name, u.phone as provider_phone
        FROM intercity_trips t
        JOIN users u ON u.id = t.provider_id
        WHERE t.provider_id = ${providerId}::uuid
          AND (${canSeePaused} OR (COALESCE(t.is_paused, false) = false AND COALESCE(u.is_blocked, false) = false))
        ORDER BY COALESCE(t.is_featured, false) DESC, t.featured_activated_at DESC NULLS LAST, t.created_at DESC;
      `;
    } else if (cleanOrigin && cleanDest) {
      trips = await sql`
        SELECT
          t.id, t.provider_id, t.origin_city, t.destination_city, t.route_via,
          t.departure_time, t.vehicle_type, t.total_seats, t.available_seats,
          t.per_seat_fare_pkr, t.full_car_fare_pkr, t.booking_mode, t.rating,
          t.is_paused, t.status, t.created_at,
          COALESCE(t.is_featured, false) as is_featured, t.featured_activated_at, t.featured_expires_at,
          COALESCE(t.operator_name, u.business_name, u.full_name) as operator_name,
          COALESCE(t.phone, u.phone) as phone,
          u.full_name as provider_name, u.phone as provider_phone
        FROM intercity_trips t
        JOIN users u ON u.id = t.provider_id
        WHERE LOWER(t.origin_city) = LOWER(${cleanOrigin})
          AND LOWER(t.destination_city) = LOWER(${cleanDest})
          AND t.status = 'SCHEDULED'
          AND t.available_seats > 0
          AND (${includePaused} OR (COALESCE(t.is_paused, false) = false AND COALESCE(u.is_blocked, false) = false))
        ORDER BY COALESCE(t.is_featured, false) DESC, t.featured_activated_at DESC NULLS LAST, t.created_at DESC;
      `;
    } else if (cleanOrigin) {
      trips = await sql`
        SELECT
          t.id, t.provider_id, t.origin_city, t.destination_city, t.route_via,
          t.departure_time, t.vehicle_type, t.total_seats, t.available_seats,
          t.per_seat_fare_pkr, t.full_car_fare_pkr, t.booking_mode, t.rating,
          t.is_paused, t.status, t.created_at,
          COALESCE(t.is_featured, false) as is_featured, t.featured_activated_at, t.featured_expires_at,
          COALESCE(t.operator_name, u.business_name, u.full_name) as operator_name,
          COALESCE(t.phone, u.phone) as phone,
          u.full_name as provider_name, u.phone as provider_phone
        FROM intercity_trips t
        JOIN users u ON u.id = t.provider_id
        WHERE LOWER(t.origin_city) = LOWER(${cleanOrigin})
          AND t.status = 'SCHEDULED'
          AND t.available_seats > 0
          AND (${includePaused} OR (COALESCE(t.is_paused, false) = false AND COALESCE(u.is_blocked, false) = false))
        ORDER BY COALESCE(t.is_featured, false) DESC, t.featured_activated_at DESC NULLS LAST, t.created_at DESC;
      `;
    } else {
      trips = await sql`
        SELECT
          t.id, t.provider_id, t.origin_city, t.destination_city, t.route_via,
          t.departure_time, t.vehicle_type, t.total_seats, t.available_seats,
          t.per_seat_fare_pkr, t.full_car_fare_pkr, t.booking_mode, t.rating,
          t.is_paused, t.status, t.created_at,
          COALESCE(t.is_featured, false) as is_featured, t.featured_activated_at, t.featured_expires_at,
          COALESCE(t.operator_name, u.business_name, u.full_name) as operator_name,
          COALESCE(t.phone, u.phone) as phone,
          u.full_name as provider_name, u.phone as provider_phone
        FROM intercity_trips t
        JOIN users u ON u.id = t.provider_id
        WHERE t.status = 'SCHEDULED'
          AND t.available_seats > 0
          AND (${includePaused} OR (COALESCE(t.is_paused, false) = false AND COALESCE(u.is_blocked, false) = false))
        ORDER BY COALESCE(t.is_featured, false) DESC, t.featured_activated_at DESC NULLS LAST, t.created_at DESC
        LIMIT 100;
      `;
    }

    return NextResponse.json(
      {
        success: true,
        trips,
        count: trips.length,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to fetch intercity trips.');
  }
}

/**
 * POST /api/intercity - Provider schedules a new intercity route
 */
export async function POST(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['PROVIDER', 'LISTER', 'SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const {
      originCity,
      destinationCity,
      routeVia,
      departureTime,
      vehicleType,
      totalSeats = 4,
      perSeatFarePkr,
      fullCarFarePkr = 0,
      bookingMode = 'BOTH',
      operatorName,
      phone,
    } = body as Record<string, unknown>;

    const cleanOrigin = sanitizePlainText(originCity, 50);
    const cleanDest = sanitizePlainText(destinationCity, 50);
    const cleanVia = sanitizePlainText(routeVia, 120);
    const parsedDep = parseIsoDate(departureTime);
    const parsedFare = parsePositiveNumber(perSeatFarePkr, 500_000);
    const parsedFullCar = parseNonNegativeNumber(fullCarFarePkr, 2_000_000) ?? 0;
    const parsedSeats = parseIntInRange(totalSeats, 1, 60);
    const cleanBookingMode = parseEnum(bookingMode || 'BOTH', VALID_BOOKING_MODES);

    if (!cleanOrigin || !cleanDest || !cleanVia || !parsedDep || parsedFare === null) {
      return jsonError('originCity, destinationCity, routeVia, valid departureTime, and positive perSeatFarePkr are required.', 400);
    }
    if (parsedSeats === null) {
      return jsonError('totalSeats must be an integer between 1 and 60.', 400);
    }
    if (!cleanBookingMode) {
      return jsonError('Invalid bookingMode. Expected SEATS, FULL_CAR, or BOTH.', 400);
    }

    const sql = getNeonSqlClient();
    const rows = await sql`
      INSERT INTO intercity_trips (
        provider_id, origin_city, destination_city, route_via, departure_time,
        vehicle_type, total_seats, available_seats, per_seat_fare_pkr,
        full_car_fare_pkr, booking_mode, operator_name, phone, rating, is_paused,
        status, created_at
      ) VALUES (
        ${session.id}::uuid,
        ${cleanOrigin},
        ${cleanDest},
        ${cleanVia},
        ${new Date(parsedDep).toISOString()}::timestamptz,
        ${sanitizePlainText(vehicleType, 60) || 'Executive Sedan'},
        ${parsedSeats},
        ${parsedSeats},
        ${parsedFare},
        ${parsedFullCar},
        ${cleanBookingMode},
        ${sanitizePlainText(operatorName, 150) || session.name},
        ${sanitizePlainText(phone, 30) || session.phone},
        4.8,
        false,
        'SCHEDULED',
        NOW()
      )
      RETURNING *;
    `;

    return NextResponse.json(
      {
        success: true,
        trip: rows[0],
        message: 'Intercity trip scheduled successfully.',
      },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to schedule intercity trip.');
  }
}

/**
 * PATCH /api/intercity - Update trip schedule, fares, seats, or pause status
 */
export async function PATCH(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['PROVIDER', 'LISTER', 'SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const {
      id,
      isPaused,
      isFeatured,
      status,
      availableSeats,
      perSeatFarePkr,
      fullCarFarePkr,
      bookingMode,
      departureTime,
      routeVia,
      vehicleType,
    } = body as Record<string, unknown>;

    if (!isValidUuid(id)) {
      return jsonError('Valid intercity trip UUID is required.', 400);
    }

    let cleanStatus: string | null = null;
    if (status !== undefined) {
      cleanStatus = parseEnum(status, VALID_TRIP_STATUSES);
      if (!cleanStatus) return jsonError('Invalid trip status.', 400);
    }

    let cleanMode: string | null = null;
    if (bookingMode !== undefined) {
      cleanMode = parseEnum(bookingMode, VALID_BOOKING_MODES);
      if (!cleanMode) return jsonError('Invalid bookingMode.', 400);
    }

    const sql = getNeonSqlClient();
    const isAdmin = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';
    await syncFeaturedColumnsAndExpiry(sql, 'intercity_trips');

    if (typeof isFeatured === 'boolean' && !isAdmin) {
      if (isFeatured) {
        const qCheck = await checkPartnerFeaturedQuota(sql, session.id, String(id));
        if (!qCheck.ok) return jsonError(qCheck.error, qCheck.status);
        const featRows = await sql`
          UPDATE intercity_trips
          SET is_featured = true,
              featured_activated_at = COALESCE(featured_activated_at, NOW()),
              featured_expires_at = COALESCE(featured_expires_at, NOW() + (${qCheck.featuredDurationDays} * INTERVAL '1 day'))
          WHERE id = ${id}::uuid AND provider_id = ${session.id}::uuid
          RETURNING *;
        `;
        if (featRows.length === 0) return jsonError('Intercity trip not found or unauthorized.', 404);
        return NextResponse.json({ success: true, trip: featRows[0] }, { headers: NO_STORE_HEADERS });
      } else {
        const unfeatRows = await sql`
          UPDATE intercity_trips SET is_featured = false
          WHERE id = ${id}::uuid AND provider_id = ${session.id}::uuid
          RETURNING *;
        `;
        if (unfeatRows.length === 0) return jsonError('Intercity trip not found or unauthorized.', 404);
        return NextResponse.json({ success: true, trip: unfeatRows[0] }, { headers: NO_STORE_HEADERS });
      }
    }

    const updated = await sql`
      UPDATE intercity_trips
      SET
        is_paused = COALESCE(${typeof isPaused === 'boolean' ? isPaused : null}, is_paused),
        status = COALESCE(${cleanStatus}, status),
        available_seats = COALESCE(${availableSeats !== undefined ? parseIntInRange(availableSeats, 0, 60) : null}, available_seats),
        per_seat_fare_pkr = COALESCE(${perSeatFarePkr !== undefined ? parsePositiveNumber(perSeatFarePkr, 500_000) : null}, per_seat_fare_pkr),
        full_car_fare_pkr = COALESCE(${fullCarFarePkr !== undefined ? parseNonNegativeNumber(fullCarFarePkr, 2_000_000) : null}, full_car_fare_pkr),
        booking_mode = COALESCE(${cleanMode}, booking_mode),
        departure_time = COALESCE(${departureTime ? parseIsoDate(departureTime) : null}::timestamptz, departure_time),
        route_via = COALESCE(${routeVia ? sanitizePlainText(routeVia, 120) : null}, route_via),
        vehicle_type = COALESCE(${vehicleType ? sanitizePlainText(vehicleType, 60) : null}, vehicle_type)
      WHERE id = ${id}::uuid
        AND (${isAdmin} OR provider_id = ${session.id}::uuid)
      RETURNING *;
    `;

    if (updated.length === 0) {
      return jsonError('Intercity trip not found or unauthorized.', 404);
    }

    return NextResponse.json({ success: true, trip: updated[0] }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to update intercity trip.');
  }
}

/**
 * DELETE /api/intercity?id=...
 */
export async function DELETE(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['PROVIDER', 'LISTER', 'SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const id = new URL(req.url).searchParams.get('id');
    if (!isValidUuid(id)) {
      return jsonError('Valid intercity trip UUID is required.', 400);
    }

    const sql = getNeonSqlClient();
    const isAdmin = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';
    await syncFeaturedColumnsAndExpiry(sql, 'intercity_trips');

    if (typeof isFeatured === 'boolean' && !isAdmin) {
      if (isFeatured) {
        const qCheck = await checkPartnerFeaturedQuota(sql, session.id, String(id));
        if (!qCheck.ok) return jsonError(qCheck.error, qCheck.status);
        const featRows = await sql`
          UPDATE intercity_trips
          SET is_featured = true,
              featured_activated_at = COALESCE(featured_activated_at, NOW()),
              featured_expires_at = COALESCE(featured_expires_at, NOW() + (${qCheck.featuredDurationDays} * INTERVAL '1 day'))
          WHERE id = ${id}::uuid AND provider_id = ${session.id}::uuid
          RETURNING *;
        `;
        if (featRows.length === 0) return jsonError('Intercity trip not found or unauthorized.', 404);
        return NextResponse.json({ success: true, trip: featRows[0] }, { headers: NO_STORE_HEADERS });
      } else {
        const unfeatRows = await sql`
          UPDATE intercity_trips SET is_featured = false
          WHERE id = ${id}::uuid AND provider_id = ${session.id}::uuid
          RETURNING *;
        `;
        if (unfeatRows.length === 0) return jsonError('Intercity trip not found or unauthorized.', 404);
        return NextResponse.json({ success: true, trip: unfeatRows[0] }, { headers: NO_STORE_HEADERS });
      }
    }
    const del = await sql`
      DELETE FROM intercity_trips
      WHERE id = ${id}::uuid AND (${isAdmin} OR provider_id = ${session.id}::uuid)
      RETURNING id;
    `;

    if (del.length === 0) {
      return jsonError('Intercity trip not found or unauthorized.', 404);
    }

    return NextResponse.json({ success: true, deletedId: id }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to delete intercity trip.');
  }
}
