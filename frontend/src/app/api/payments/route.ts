import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { logAuditEvent } from '@/lib/auditLogServer';
import { getClientIp } from '@/lib/rateLimit';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  requireSession,
  requireRoles,
  validateCsrfOrigin,
  isValidUuid,
  hasStaffPermission,
  sanitizePlainText,
  sanitizeSafeUrl,
  parseNonNegativeNumber,
  parseEnum,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const VALID_PAYMENT_DECISIONS = ['CONFIRMED', 'REJECTED', 'PENDING_APPROVAL'] as const;

/**
 * GET /api/payments - Fetch own or admin subscription_payments ledger + active payment_methods
 */
export async function GET(req: NextRequest) {
  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const sql = getNeonSqlClient();
    const isStaff = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';

    const [payments, methods] = await Promise.all([
      isStaff
        ? sql`
            SELECT sp.*, u.full_name, u.phone, u.role
            FROM subscription_payments sp
            LEFT JOIN users u ON u.id = sp.user_id
            ORDER BY sp.created_at DESC
            LIMIT 200;
          `
        : sql`
            SELECT * FROM subscription_payments
            WHERE user_id = ${session.id}::uuid
            ORDER BY created_at DESC
            LIMIT 50;
          `,
      sql`SELECT * FROM payment_methods ORDER BY title ASC;`.catch(() => []),
    ]);

    return NextResponse.json({ success: true, payments, paymentMethods: methods }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to fetch payments.');
  }
}

/**
 * POST /api/payments - Submit a subscription payment record
 */
export async function POST(req: NextRequest) {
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

    const { subscriptionId, planId, planName, amountPkr, paymentMode, paymentReference, slipUrl, promoCode, notes } =
      body as Record<string, unknown>;

    if (subscriptionId && !isValidUuid(subscriptionId)) return jsonError('Invalid subscriptionId UUID.', 400);
    if (planId && !isValidUuid(planId)) return jsonError('Invalid planId UUID.', 400);

    const parsedAmount = parseNonNegativeNumber(amountPkr, 10_000_000);
    if (parsedAmount === null) {
      return jsonError('amountPkr must be a non-negative number.', 400);
    }

    const cleanRef = sanitizePlainText(paymentReference, 120);
    if (!cleanRef && parsedAmount > 0) {
      return jsonError('paymentReference is required.', 400);
    }

    const hasSlip = slipUrl !== undefined && slipUrl !== null && String(slipUrl).trim() !== '';
    let cleanSlipUrl: string | null = null;
    if (hasSlip) {
      cleanSlipUrl = sanitizeSafeUrl(slipUrl, 1000);
      if (!cleanSlipUrl) {
        return jsonError('Invalid slipUrl. Only https:// or relative / paths are allowed.', 400);
      }
    }

    const sql = getNeonSqlClient();
    const inserted = await sql`
      INSERT INTO subscription_payments (
        user_id, subscription_id, plan_id, plan_name, amount_pkr,
        payment_mode, payment_reference, slip_url, promo_code, status, recorded_by, notes
      ) VALUES (
        ${session.id}::uuid,
        ${isValidUuid(subscriptionId) ? subscriptionId : null}::uuid,
        ${isValidUuid(planId) ? planId : null}::uuid,
        ${planName ? sanitizePlainText(planName, 150) : null},
        ${parsedAmount},
        ${sanitizePlainText(paymentMode, 80) || 'Bank Transfer'},
        ${cleanRef || `PAY-${Date.now().toString().slice(-6)}`},
        ${cleanSlipUrl},
        ${promoCode ? sanitizePlainText(promoCode, 50).toUpperCase() : null},
        'PENDING_APPROVAL',
        ${session.id}::uuid,
        ${notes ? sanitizePlainText(notes, 500) : null}
      )
      RETURNING *;
    `;

    return NextResponse.json({ success: true, payment: inserted[0] }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to record payment.');
  }
}

/**
 * PATCH /api/payments - Verify or reject a subscription payment (Admin/Agent)
 */
export async function PATCH(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const { id, status, rejectionReason, notes } = body as Record<string, unknown>;
    if (!isValidUuid(id)) {
      return jsonError('Valid payment UUID is required.', 400);
    }

    const cleanStatus = parseEnum(status, VALID_PAYMENT_DECISIONS);
    if (!cleanStatus) {
      return jsonError('status must be CONFIRMED, REJECTED, or PENDING_APPROVAL.', 400);
    }

    const sql = getNeonSqlClient();
    const permitted = await hasStaffPermission(sql, session, ['subscription.approve', 'billing.manage']);
    if (!permitted) {
      return jsonError('Forbidden: Staff account lacks payment verification permission.', 403);
    }

    const updated = await sql`
      UPDATE subscription_payments
      SET
        status = ${cleanStatus},
        verified_by = ${session.id}::uuid,
        verified_at = NOW(),
        rejection_reason = ${cleanStatus === 'REJECTED' ? sanitizePlainText(rejectionReason || 'Payment rejected.', 500) : null},
        notes = COALESCE(${notes !== undefined ? sanitizePlainText(notes, 500) : null}, notes),
        updated_at = NOW()
      WHERE id = ${id}::uuid
      RETURNING *;
    `;

    if (updated.length === 0) {
      return jsonError('Payment record not found.', 404);
    }

    const payment = updated[0];
    if (payment.subscription_id && (cleanStatus === 'CONFIRMED' || cleanStatus === 'REJECTED')) {
      const subStatus = cleanStatus === 'CONFIRMED' ? 'ACTIVE' : 'REJECTED';
      const subscriptionUpdates = await sql`
        UPDATE user_subscriptions
        SET status = ${subStatus}::subscription_status_enum,
            approved_by = ${session.id}::uuid,
            started_at = CASE WHEN ${subStatus} = 'ACTIVE' THEN COALESCE(started_at, NOW()) ELSE started_at END,
            expires_at = CASE WHEN ${subStatus} = 'ACTIVE' THEN NOW() + INTERVAL '30 days' ELSE expires_at END,
            rejection_reason = ${cleanStatus === 'REJECTED' ? payment.rejection_reason : null},
            updated_at = NOW()
        WHERE id = ${payment.subscription_id}::uuid
        RETURNING user_id;
      `.catch((error: unknown) => {
        console.error('Failed to update subscription after payment verification:', error);
        return [];
      });

      if (subscriptionUpdates[0]?.user_id) {
        const partnerRows = await sql`
          SELECT role FROM users WHERE id = ${subscriptionUpdates[0].user_id}::uuid LIMIT 1;
        `.catch((error: unknown) => {
          console.error('Could not resolve subscription recipient role:', error);
          return [];
        });
        const partnerRole = String(partnerRows[0]?.role || '').toUpperCase();
        const linkUrl = subStatus === 'REJECTED'
          ? '/subscription'
          : partnerRole === 'DRIVER'
            ? '/driver?tab=subscription'
            : partnerRole === 'PROVIDER'
              ? '/provider?tab=subscription'
              : '/lister?tab=subscription';
        await sql`
          INSERT INTO notifications (user_id, type, title, message, link_url, is_read)
          VALUES (
            ${subscriptionUpdates[0].user_id}::uuid,
            ${subStatus === 'ACTIVE' ? 'SUBSCRIPTION_APPROVED' : 'SUBSCRIPTION_EXPIRING'},
            ${subStatus === 'ACTIVE' ? 'Subscription Approved' : 'Subscription Payment Rejected'},
            ${subStatus === 'ACTIVE'
              ? 'Your subscription payment was confirmed and your plan is active.'
              : `Your subscription payment was rejected: ${payment.rejection_reason || 'Payment rejected.'}`},
            ${linkUrl},
            FALSE
          );
        `.catch((error: unknown) => {
          console.error('Failed to create payment status notification:', error);
        });
      }
    }

    await logAuditEvent({
      actorId: session.id,
      actorRole: session.role,
      actionType: `PAYMENT_${cleanStatus}`,
      targetResource: 'SUBSCRIPTION_PAYMENT',
      resourceId: payment.id,
      ipAddress: getClientIp(req),
      stateDelta: { status: cleanStatus, amountPkr: payment.amount_pkr },
    }).catch(() => {});

    return NextResponse.json({ success: true, payment }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to verify payment.');
  }
}

/**
 * PUT /api/payments - Super Admin configures receiving bank/wallet payment_methods
 */
export async function PUT(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireRoles(req, ['SUPER_ADMIN']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const {
      methodKey,
      methodType = 'BANK_TRANSFER',
      title,
      accountTitle,
      accountNumber,
      iban,
      bankName,
      instructions,
      isActive = true,
    } = body as Record<string, unknown>;

    const cleanKey = sanitizePlainText(methodKey, 60).toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    const cleanTitle = sanitizePlainText(title, 150);
    if (!cleanKey || !cleanTitle) {
      return jsonError('methodKey and title are required.', 400);
    }

    const sql = getNeonSqlClient();
    const saved = await sql`
      INSERT INTO payment_methods (
        method_key, method_type, title, account_title, account_number,
        iban, bank_name, instructions, is_active, updated_at
      ) VALUES (
        ${cleanKey},
        ${sanitizePlainText(methodType, 40) || 'BANK_TRANSFER'},
        ${cleanTitle},
        ${accountTitle ? sanitizePlainText(accountTitle, 150) : null},
        ${accountNumber ? sanitizePlainText(accountNumber, 100) : null},
        ${iban ? sanitizePlainText(iban, 60) : null},
        ${bankName ? sanitizePlainText(bankName, 120) : null},
        ${instructions ? sanitizePlainText(instructions, 1000) : null},
        ${Boolean(isActive)},
        NOW()
      )
      ON CONFLICT (method_key) DO UPDATE SET
        method_type = EXCLUDED.method_type,
        title = EXCLUDED.title,
        account_title = EXCLUDED.account_title,
        account_number = EXCLUDED.account_number,
        iban = EXCLUDED.iban,
        bank_name = EXCLUDED.bank_name,
        instructions = EXCLUDED.instructions,
        is_active = EXCLUDED.is_active,
        updated_at = NOW()
      RETURNING *;
    `;

    await logAuditEvent({
      actorId: session.id,
      actorRole: session.role,
      actionType: 'PAYMENT_METHOD_UPSERTED',
      targetResource: 'PAYMENT_METHODS',
      resourceId: saved[0]?.id,
      ipAddress: getClientIp(req),
      stateDelta: { methodKey: cleanKey, isActive: Boolean(isActive) },
    }).catch(() => {});

    return NextResponse.json({ success: true, paymentMethod: saved[0] }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to save payment method.');
  }
}
