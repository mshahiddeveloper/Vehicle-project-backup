import { NextRequest, NextResponse } from 'next/server';
import { encryptPii, decryptPii } from '@/lib/piiCrypto';
import { getNeonSqlClient } from '@/lib/db';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  requireRoles,
  validateCsrfOrigin,
  isValidUuid,
  sanitizePlainText,
  normalizePakistaniPhone,
  parseEnum,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const VALID_FLEET_DRIVER_STATUSES = ['ACTIVE', 'ON_TRIP', 'OFF_DUTY', 'SUSPENDED'] as const;

/**
 * GET /api/fleet-drivers - List fleet driver roster for authenticated Lister/Provider/Staff
 */
function revealFleetDriver(row: Record<string, unknown>) {
  return { ...row, cnic: decryptPii(row.cnic as string | null), license_number: decryptPii(row.license_number as string | null) };
}

export async function GET(req: NextRequest) {
  const auth = await requireRoles(req, ['LISTER', 'PROVIDER', 'SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const sql = getNeonSqlClient();
    const isStaff = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';
    const ownerIdParam = new URL(req.url).searchParams.get('ownerId');

    if (ownerIdParam && !isValidUuid(ownerIdParam)) {
      return jsonError('Invalid ownerId UUID.', 400);
    }

    const targetOwnerId = isStaff && ownerIdParam ? ownerIdParam : session.id;
    const rows =
      isStaff && !ownerIdParam
        ? await sql`SELECT * FROM fleet_drivers ORDER BY created_at DESC LIMIT 200;`
        : await sql`
            SELECT * FROM fleet_drivers
            WHERE owner_id = ${targetOwnerId}::uuid
            ORDER BY created_at DESC
            LIMIT 100;
          `;

    return NextResponse.json({ success: true, drivers: rows.map(revealFleetDriver), count: rows.length }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to fetch fleet drivers.');
  }
}

/**
 * POST /api/fleet-drivers - Add a driver to Lister/Provider roster
 */
export async function POST(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['LISTER', 'PROVIDER', 'SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const {
      fullName,
      phone,
      cnic,
      licenseNumber,
      licenseCategory,
      assignedVehicleId,
      assignedVehicleLabel,
      status = 'ACTIVE',
      ownerId,
    } = body as Record<string, unknown>;

    const cleanName = sanitizePlainText(fullName, 150);
    if (cleanName.length < 2) {
      return jsonError('Driver fullName is required.', 400);
    }

    const normPhone = normalizePakistaniPhone(phone);
    if (!phone || !normPhone.isValid) {
      return jsonError('Valid driver phone number is required.', 400);
    }

    const cleanStatus = parseEnum(status || 'ACTIVE', VALID_FLEET_DRIVER_STATUSES);
    if (!cleanStatus) {
      return jsonError('Invalid status.', 400);
    }

    const isStaff = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';
    const resolvedOwnerId = isStaff && isValidUuid(ownerId) ? ownerId : session.id;

    const sql = getNeonSqlClient();
    const inserted = await sql`
      INSERT INTO fleet_drivers (
        owner_id, full_name, phone, cnic, license_number, license_category,
        assigned_vehicle_id, assigned_vehicle_label, status
      ) VALUES (
        ${resolvedOwnerId}::uuid,
        ${cleanName},
        ${normPhone.waStandard},
        ${cnic ? encryptPii(sanitizePlainText(cnic, 30)) : null},
        ${licenseNumber ? encryptPii(sanitizePlainText(licenseNumber, 50)) : null},
        ${licenseCategory ? sanitizePlainText(licenseCategory, 20) : null},
        ${assignedVehicleId ? sanitizePlainText(assignedVehicleId, 100) : null},
        ${assignedVehicleLabel ? sanitizePlainText(assignedVehicleLabel, 150) : null},
        ${cleanStatus}
      )
      RETURNING *;
    `;

    return NextResponse.json({ success: true, driver: revealFleetDriver(inserted[0]) }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to add fleet driver.');
  }
}

/**
 * PATCH /api/fleet-drivers - Update fleet driver details or assigned vehicle
 */
export async function PATCH(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['LISTER', 'PROVIDER', 'SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const {
      id,
      fullName,
      phone,
      cnic,
      licenseNumber,
      licenseCategory,
      assignedVehicleId,
      assignedVehicleLabel,
      status,
    } = body as Record<string, unknown>;

    if (!isValidUuid(id)) {
      return jsonError('Valid fleet driver UUID is required.', 400);
    }

    let cleanStatus: string | null = null;
    if (status !== undefined) {
      cleanStatus = parseEnum(status, VALID_FLEET_DRIVER_STATUSES);
      if (!cleanStatus) return jsonError('Invalid driver status.', 400);
    }

    let cleanPhone: string | null = null;
    if (phone !== undefined) {
      const norm = normalizePakistaniPhone(phone);
      if (!norm.isValid) return jsonError('Invalid phone number format.', 400);
      cleanPhone = norm.waStandard;
    }

    const isStaff = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';
    const sql = getNeonSqlClient();

    const updated = await sql`
      UPDATE fleet_drivers
      SET
        full_name = COALESCE(${fullName ? sanitizePlainText(fullName, 150) : null}, full_name),
        phone = COALESCE(${cleanPhone}, phone),
        cnic = COALESCE(${cnic !== undefined ? encryptPii(sanitizePlainText(cnic, 30)) : null}, cnic),
        license_number = COALESCE(${licenseNumber !== undefined ? encryptPii(sanitizePlainText(licenseNumber, 50)) : null}, license_number),
        license_category = COALESCE(${licenseCategory !== undefined ? sanitizePlainText(licenseCategory, 20) : null}, license_category),
        assigned_vehicle_id = COALESCE(${assignedVehicleId !== undefined ? sanitizePlainText(assignedVehicleId, 100) : null}, assigned_vehicle_id),
        assigned_vehicle_label = COALESCE(${assignedVehicleLabel !== undefined ? sanitizePlainText(assignedVehicleLabel, 150) : null}, assigned_vehicle_label),
        status = COALESCE(${cleanStatus}, status),
        updated_at = NOW()
      WHERE id = ${id}::uuid
        AND (${isStaff} OR owner_id = ${session.id}::uuid)
      RETURNING *;
    `;

    if (updated.length === 0) {
      return jsonError('Fleet driver not found or unauthorized.', 404);
    }

    return NextResponse.json({ success: true, driver: revealFleetDriver(updated[0]) }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to update fleet driver.');
  }
}

/**
 * DELETE /api/fleet-drivers?id=...
 */
export async function DELETE(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['LISTER', 'PROVIDER', 'SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const id = new URL(req.url).searchParams.get('id');
    if (!isValidUuid(id)) {
      return jsonError('Valid fleet driver UUID is required.', 400);
    }

    const isStaff = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';
    const sql = getNeonSqlClient();

    const deleted = await sql`
      DELETE FROM fleet_drivers
      WHERE id = ${id}::uuid
        AND (${isStaff} OR owner_id = ${session.id}::uuid)
      RETURNING id;
    `;

    if (deleted.length === 0) {
      return jsonError('Fleet driver not found or unauthorized.', 404);
    }

    return NextResponse.json({ success: true, deletedId: id }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to delete fleet driver.');
  }
}
