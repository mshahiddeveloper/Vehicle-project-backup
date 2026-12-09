import { NextRequest, NextResponse } from 'next/server';
import { ensureLegacyUserRow } from '@/lib/legacyUserMirror';
import { getNeonSqlClient } from '@/lib/db';
import { getSessionFromRequest } from '@/lib/session';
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
  parseIntInRange,
  parseEnum,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const VALID_SUB_ACTIONS = ['APPROVE', 'REJECT', 'EXTEND', 'PAUSE', 'RESUME'] as const;

/**
 * GET /api/subscriptions - Plans, payment methods, and user/admin subscriptions
 */
export async function GET(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req);
    const sql = getNeonSqlClient();

    const [plans, paymentMethods] = await Promise.all([
      sql`
        SELECT * FROM subscription_plans
        WHERE is_active = true
        ORDER BY display_order ASC, price_pkr ASC;
      `,
      sql`
        SELECT id, method_key, method_type, title, account_title, account_number, iban, bank_name, instructions, is_active
        FROM payment_methods
        WHERE is_active = true
        ORDER BY title ASC;
      `.catch(() => []),
    ]);

    let subscriptions: any[] = [];
    let freeTrialPolicy: any = { enabled: false, mode: 'DISABLED', afterDays: 3, allowedUserIds: [] };
    let freeTrialUsed = false;

    try {
      const policyRows = await sql`
        SELECT value FROM system_settings WHERE key = 'free_trial_policy' LIMIT 1;
      `;
      if (policyRows.length > 0 && policyRows[0].value) {
        freeTrialPolicy = policyRows[0].value;
      }
    } catch {}

    if (session && isValidUuid(session.id)) {
      const isStaff = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';

      if (!isStaff) {
        await sql`
          ALTER TABLE user_subscriptions
          ADD COLUMN IF NOT EXISTS has_been_extended BOOLEAN DEFAULT false,
          ADD COLUMN IF NOT EXISTS extended_days_total INTEGER DEFAULT 0;
        `.catch(() => {});

        // 1. Auto-expire subscriptions whose expires_at has passed & pause all partner listings/profiles
        const expiredNow = await sql`
          UPDATE user_subscriptions
          SET status = 'EXPIRED'::subscription_status_enum, updated_at = NOW()
          WHERE user_id = ${session.id}::uuid
            AND status = 'ACTIVE'::subscription_status_enum
            AND expires_at IS NOT NULL
            AND expires_at <= NOW()
          RETURNING id, plan_name;
        `.catch(() => []);

        if (expiredNow.length > 0) {
          await Promise.all([
            sql`UPDATE vehicle_listings SET is_paused = true, pause_reason = 'Subscription Expired — Renew to Reactivate', updated_at = NOW() WHERE owner_id = ${session.id}::uuid AND is_paused = false;`.catch(() => {}),
            sql`UPDATE chauffeur_profiles SET is_paused = true, updated_at = NOW() WHERE user_id = ${session.id}::uuid AND COALESCE(is_paused, false) = false;`.catch(() => {}),
            sql`UPDATE shuttle_routes SET is_active = false, updated_at = NOW() WHERE provider_id = ${session.id}::uuid AND is_active = true;`.catch(() => {}),
            sql`UPDATE mover_listings SET is_paused = true, updated_at = NOW() WHERE provider_id = ${session.id}::uuid AND COALESCE(is_paused, false) = false;`.catch(() => {}),
            sql`UPDATE intercity_trips SET is_paused = true, updated_at = NOW() WHERE provider_id = ${session.id}::uuid AND COALESCE(is_paused, false) = false;`.catch(() => {}),
            sql`
              INSERT INTO notifications (user_id, type, title, message, link_url, is_read)
              VALUES (
                ${session.id}::uuid,
                'SUBSCRIPTION_EXPIRING',
                'Subscription Expired — Listings & Profile Paused ⚠️',
                ${`Your "${expiredNow[0].plan_name || 'Partner'}" plan has expired. Your listings and profile have been paused until you renew.`},
                '/subscription',
                FALSE
              );
            `.catch(() => {}),
          ]);
        }
      }

      subscriptions = isStaff
        ? await sql`
            SELECT s.*, u.full_name, u.phone, u.role, p.plan_name as catalog_plan_name, p.price_pkr
            FROM user_subscriptions s
            LEFT JOIN users u ON u.id = s.user_id
            LEFT JOIN subscription_plans p ON p.id = s.plan_id
            ORDER BY s.created_at DESC
            LIMIT 200;
          `
        : await sql`
            SELECT s.*, p.plan_name as catalog_plan_name, p.price_pkr, p.billing_cycle, p.max_listings_quota, p.featured_quota
            FROM user_subscriptions s
            LEFT JOIN subscription_plans p ON p.id = s.plan_id
            WHERE s.user_id = ${session.id}::uuid
            ORDER BY (s.status = 'ACTIVE') DESC, s.expires_at DESC NULLS LAST, s.created_at DESC
            LIMIT 20;
          `;
      freeTrialUsed = subscriptions.some((s: any) => s.promo_code === 'FREE_TRIAL_7D');

      // 2. 2-day expiry warning notification (sent at most once per 24 hours)
      if (!isStaff) {
        const activeSub = subscriptions.find((s: any) => s.status === 'ACTIVE' && s.expires_at);
        if (activeSub) {
          const msLeft = new Date(activeSub.expires_at).getTime() - Date.now();
          if (msLeft > 0 && msLeft <= 2 * 86_400_000) {
            const recentWarn = await sql`
              SELECT id FROM notifications
              WHERE user_id = ${session.id}::uuid
                AND type = 'SUBSCRIPTION_EXPIRING'
                AND created_at >= NOW() - INTERVAL '24 hours'
              LIMIT 1;
            `.catch(() => []);
            if (recentWarn.length === 0) {
              const expFormatted = new Date(activeSub.expires_at).toLocaleDateString('en-GB', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              });
              await sql`
                INSERT INTO notifications (user_id, type, title, message, link_url, is_read)
                VALUES (
                  ${session.id}::uuid,
                  'SUBSCRIPTION_EXPIRING',
                  '⚠️ Plan Expiring in Less Than 2 Days',
                  ${`Your subscription (${activeSub.plan_name}) expires on ${expFormatted}. Renew before expiry so your listings & profile stay live!`},
                  '/subscription',
                  FALSE
                );
              `.catch(() => {});
            }
          }
        }
      }
    }

    const activeSubForMeta = subscriptions.find((s: any) => s.status === 'ACTIVE');
    return NextResponse.json(
      {
        success: true,
        plans,
        paymentMethods,
        subscriptions,
        freeTrialPolicy,
        freeTrialUsed,
        hasBeenExtended: Boolean(activeSubForMeta?.has_been_extended),
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to fetch subscriptions.');
  }
}

/**
 * POST /api/subscriptions - Submit subscription purchase with server-side promo calculation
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

    const { planId, planName, planPricePkr, planQuota, isFreeTrial, promoCode, paymentMode, paymentReference, paymentRef, paymentSlipUrl, slipUrl, featuredAddonCount = 0 } =
      body as Record<string, unknown>;

    const sql = getNeonSqlClient();

    if (isFreeTrial === true) {
      const alreadyTrial = await sql`
        SELECT id FROM user_subscriptions
        WHERE user_id = ${session.id}::uuid AND promo_code = 'FREE_TRIAL_7D'
        LIMIT 1;
      `;
      if (alreadyTrial.length > 0) {
        return jsonError('You have already availed your one-time 7-Day Free Trial.', 403);
      }
      const policyRows = await sql`
        SELECT value FROM system_settings WHERE key = 'free_trial_policy' LIMIT 1;
      `.catch(() => []);
      const policy = policyRows[0]?.value || { enabled: false };
      if (!policy.enabled) {
        return jsonError('7-Day Free Trial is currently disabled by Super Admin.', 403);
      }
    }
    await sql`
      ALTER TABLE subscription_plans
      ADD COLUMN IF NOT EXISTS duration_days INTEGER DEFAULT 30,
      ADD COLUMN IF NOT EXISTS package_expires_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS allowed_promo_codes TEXT[] DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS featured_quota INTEGER DEFAULT 0,
      ADD COLUMN IF NOT EXISTS featured_duration_days INTEGER DEFAULT 30;
    `.catch(() => {});
    await sql`
      ALTER TABLE user_subscriptions
      ADD COLUMN IF NOT EXISTS featured_quota INTEGER DEFAULT 0;
    `.catch(() => {});

    const cleanPlanName = typeof planName === 'string' ? sanitizePlainText(planName, 120) : '';
    let planRows = isValidUuid(planId)
      ? await sql`
          SELECT id, plan_name, target_role, billing_cycle, price_pkr, max_listings_quota, is_active,
                 duration_days, package_expires_at, allowed_promo_codes, featured_quota, featured_duration_days
          FROM subscription_plans
          WHERE id = ${planId}::uuid AND is_active = true
          LIMIT 1;
        `
      : await sql`
          SELECT id, plan_name, target_role, billing_cycle, price_pkr, max_listings_quota, is_active,
                 duration_days, package_expires_at, allowed_promo_codes, featured_quota, featured_duration_days
          FROM subscription_plans
          WHERE is_active = true
            AND (${cleanPlanName} = '' OR LOWER(plan_name) LIKE '%' || LOWER(${cleanPlanName}) || '%')
          ORDER BY display_order ASC, price_pkr ASC
          LIMIT 1;
        `;

    if (planRows.length === 0 && !isValidUuid(planId)) {
      planRows = await sql`
        SELECT id, plan_name, target_role, billing_cycle, price_pkr, max_listings_quota, is_active,
               duration_days, package_expires_at, allowed_promo_codes, featured_quota, featured_duration_days
        FROM subscription_plans
        WHERE is_active = true AND price_pkr > 0
        ORDER BY display_order ASC, price_pkr ASC
        LIMIT 1;
      `;
    }

    if (planRows.length === 0) {
      return jsonError('Selected subscription plan was not found or is inactive.', 404);
    }

    const rawSlip = paymentSlipUrl ?? slipUrl;
    const hasSlipUrl = rawSlip !== undefined && rawSlip !== null && String(rawSlip).trim() !== '';
    let cleanSlip: string | null = null;
    if (hasSlipUrl) {
      const slipStr = String(rawSlip).trim();
      cleanSlip = slipStr.startsWith('data:image/')
        ? slipStr
        : sanitizeSafeUrl(slipStr, 1000);
    }

    const plan = planRows[0];
    const requestedPrice = Number(planPricePkr);
    const requestedQuota = Number(planQuota);
    const effectivePlanName = cleanPlanName || plan.plan_name;
    const effectiveQuota = Number.isFinite(requestedQuota) && requestedQuota > 0
      ? requestedQuota
      : Number(plan.max_listings_quota || 1);
    if (plan.package_expires_at && new Date(plan.package_expires_at) < new Date()) {
      return jsonError('This package offer has expired and is paused for new subscriptions.', 400);
    }

    let finalAmount = isFreeTrial === true
      ? 0
      : !isValidUuid(planId) && Number.isFinite(requestedPrice) && requestedPrice > 0
      ? requestedPrice
      : Number(plan.price_pkr || 0);
    let extraDays = 0;
    let appliedPromo: string | null = isFreeTrial === true ? 'FREE_TRIAL_7D' : null;
    let promoIdToIncrement: string | null = null;

    if (promoCode && typeof promoCode === 'string' && promoCode.trim()) {
      const codeClean = sanitizePlainText(promoCode, 50).toUpperCase();
      const promoRows = await sql`
        SELECT id, code, discount_type, discount_value, max_uses, used_count, target_role, expires_at, is_active, extra_duration_days, COALESCE(allowed_plan_ids, '{}') as allowed_plan_ids
        FROM promo_codes
        WHERE UPPER(code) = ${codeClean} AND is_active = true
        LIMIT 1;
      `;
      if (promoRows.length === 0) {
        return jsonError('Invalid or inactive promo code.', 400);
      }
      const promo = promoRows[0];
      if (promo.expires_at && new Date(promo.expires_at) < new Date()) {
        return jsonError('This promo code has expired.', 400);
      }
      if (promo.max_uses && promo.used_count >= promo.max_uses) {
        return jsonError('This promo code has reached its maximum usage limit.', 400);
      }
      if (promo.target_role && promo.target_role !== 'ALL' && promo.target_role !== session.role) {
        return jsonError(`Promo code ${promo.code} is not valid for your role.`, 400);
      }
      if (Array.isArray(promo.allowed_plan_ids) && promo.allowed_plan_ids.length > 0 && !promo.allowed_plan_ids.includes(String(plan.id))) {
        return jsonError(`Promo code ${promo.code} is not active for ${plan.plan_name}.`, 400);
      }
      if (Array.isArray(plan.allowed_promo_codes) && plan.allowed_promo_codes.length > 0 && !plan.allowed_promo_codes.includes(promo.code)) {
        return jsonError(`Promo code ${promo.code} is not enabled for ${plan.plan_name}.`, 400);
      }

      if (promo.discount_type === 'PERCENT') {
        finalAmount = Math.max(0, finalAmount * (1 - Number(promo.discount_value || 0) / 100));
      } else {
        finalAmount = Math.max(0, finalAmount - Number(promo.discount_value || 0));
      }
      extraDays = Number(promo.extra_duration_days || 0);
      appliedPromo = promo.code;
      promoIdToIncrement = promo.id;
    }

    const parsedAddonCount = isFreeTrial === true ? 0 : (parseIntInRange(featuredAddonCount, 0, 50) ?? 0);
    const addonTotalPkr = parsedAddonCount * 1500;
    const totalPayableAmount = finalAmount + addonTotalPkr;
    const totalFeaturedQuota = isFreeTrial === true ? 0 : (Number(plan.featured_quota || 0) + parsedAddonCount);
    const isFreeWaiver = totalPayableAmount <= 0;
    const subStatus = isFreeWaiver ? 'ACTIVE' : 'PENDING_APPROVAL';
    const baseDays = Number(plan.duration_days) > 0
      ? Number(plan.duration_days)
      : String(plan.billing_cycle || '').toUpperCase() === 'ANNUAL'
      ? 365
      : 30;
    const totalDays = baseDays + extraDays;
    const cleanRef = sanitizePlainText(paymentReference, 100) || (isFreeWaiver ? `PROMO-${Date.now().toString().slice(-6)}` : `PAY-${Date.now().toString().slice(-6)}`);
    const cleanMode = sanitizePlainText(paymentMode, 80) || (isFreeWaiver ? '100% Promo Waiver' : 'Bank Transfer');

    if (!isFreeWaiver && !cleanRef) {
      return jsonError('paymentReference is required for paid plans.', 400);
    }

    // Atomic conditional increment after all payload & plan checks pass
    if (promoIdToIncrement) {
      const incremented = await sql`
        UPDATE promo_codes
        SET used_count = used_count + 1
        WHERE id = ${promoIdToIncrement}::uuid
          AND is_active = true
          AND (expires_at IS NULL OR expires_at > NOW())
          AND (max_uses IS NULL OR used_count < max_uses)
        RETURNING id;
      `;
      if (incremented.length === 0) {
        return jsonError('This promo code is inactive, expired, or has reached its maximum usage limit.', 400);
      }
    }

    const startedAtVal = isFreeWaiver ? new Date().toISOString() : null;
    const effectiveTotalDays = isFreeTrial === true ? 7 : totalDays;
    const expiresAtVal = isFreeWaiver ? new Date(Date.now() + effectiveTotalDays * 86_400_000).toISOString() : null;

    const insertedSub = await sql`
      INSERT INTO user_subscriptions (
        user_id, plan_id, plan_name, status, max_quota, current_used_quota, featured_quota,
        amount_paid_pkr, promo_code, payment_mode, payment_reference, payment_slip_url,
        started_at, expires_at
      ) VALUES (
        ${session.id}::uuid,
        ${plan.id}::uuid,
        ${parsedAddonCount > 0 ? `${effectivePlanName} (+${parsedAddonCount} Featured)` : effectivePlanName},
        ${subStatus}::subscription_status_enum,
        ${effectiveQuota},
        0,
        ${totalFeaturedQuota},
        ${totalPayableAmount},
        ${appliedPromo},
        ${isFreeTrial === true ? '7-Day Free Trial' : cleanMode},
        ${isFreeTrial === true ? 'TRIAL-7D-FREE' : cleanRef},
        ${cleanSlip},
        ${startedAtVal}::timestamptz,
        ${expiresAtVal}::timestamptz
      )
      RETURNING *;
    `;

    const sub = insertedSub[0];

    await sql`
      INSERT INTO subscription_payments (
        user_id, subscription_id, plan_id, plan_name, amount_pkr,
        payment_mode, payment_reference, slip_url, promo_code, status, recorded_by
      ) VALUES (
        ${session.id}::uuid,
        ${sub.id}::uuid,
        ${plan.id}::uuid,
        ${plan.plan_name},
        ${finalAmount},
        ${cleanMode},
        ${cleanRef},
        ${cleanSlip},
        ${appliedPromo},
        ${isFreeWaiver ? 'CONFIRMED' : 'PENDING_APPROVAL'},
        ${session.id}::uuid
      );
    `;

    await logAuditEvent({
      actorId: session.id,
      actorRole: session.role,
      actionType: 'SUBSCRIPTION_SUBMITTED',
      targetResource: 'USER_SUBSCRIPTION',
      resourceId: sub.id,
      ipAddress: getClientIp(req),
      stateDelta: { planId: plan.id, finalAmount, promoCode: appliedPromo, status: subStatus },
    }).catch(() => {});

    return NextResponse.json(
      {
        success: true,
        subscription: sub,
        message: isFreeWaiver
          ? 'Promotional subscription activated immediately.'
          : 'Subscription payment submitted for Admin verification.',
      },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to submit subscription.');
  }
}

/**
 * PATCH /api/subscriptions - Admin/Agent approves, rejects, extends, pauses, or resumes a subscription
 */
export async function PATCH(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return jsonError('Invalid JSON payload.', 400);
  }

  const { id, action, rejectionReason, extendDays = 30 } = body as Record<string, unknown>;
  if (!isValidUuid(id)) {
    return jsonError('Valid subscription UUID is required.', 400);
  }

  if (action === 'CLAIM_FREE_7_DAYS') {
    const partnerAuth = await requireSession(req);
    if (partnerAuth.error) return partnerAuth.error;
    const { session: partnerSession } = partnerAuth;
    try {
      const sql = getNeonSqlClient();
      const claimed = await sql`
        UPDATE user_subscriptions
        SET status = 'ACTIVE'::subscription_status_enum,
            expires_at = NOW() + INTERVAL '7 days',
            promo_code = 'FREE_7_DAYS_CLAIMED',
            updated_at = NOW()
        WHERE id = ${id}::uuid
          AND user_id = ${partnerSession.id}::uuid
          AND status IN ('ACTIVE'::subscription_status_enum, 'EXPIRED'::subscription_status_enum)
          AND (expires_at IS NOT NULL AND expires_at <= NOW())
          AND COALESCE(promo_code, '') <> 'FREE_7_DAYS_CLAIMED'
        RETURNING *;
      `;
      if (claimed.length === 0) {
        return jsonError('7-day free bonus is already claimed or not eligible yet.', 400);
      }
      return NextResponse.json({ success: true, subscription: claimed[0] }, { headers: NO_STORE_HEADERS });
    } catch (error) {
      return safeApiError(error, 'Failed to claim 7-day free bonus.');
    }
  }

  const auth = await requireRoles(req, ['SUPER_ADMIN', 'AGENT']);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const cleanAction = parseEnum(action, VALID_SUB_ACTIONS);
    if (!cleanAction) {
      return jsonError('action must be APPROVE, REJECT, EXTEND, PAUSE, or RESUME.', 400);
    }

    const sql = getNeonSqlClient();
    const permitted = await hasStaffPermission(sql, session, ['subscription.approve', 'subscription.reject', 'billing.manage']);
    if (!permitted) {
      return jsonError('Forbidden: Staff account lacks subscription management permission.', 403);
    }

    let updated: any[] = [];

    if (cleanAction === 'APPROVE') {
      let days = body.extendDays !== undefined ? (parseIntInRange(extendDays, 1, 1095) ?? 30) : 30;
      if (body.extendDays === undefined) {
        const subMeta = await sql`
          SELECT s.promo_code, p.duration_days, p.billing_cycle
          FROM user_subscriptions s
          LEFT JOIN subscription_plans p ON p.id = s.plan_id
          WHERE s.id = ${id}::uuid
          LIMIT 1;
        `.catch(() => []);
        if (subMeta[0]) {
          const baseD = Number(subMeta[0].duration_days) > 0
            ? Number(subMeta[0].duration_days)
            : String(subMeta[0].billing_cycle || '').toUpperCase() === 'ANNUAL'
            ? 365
            : 30;
          let promoExtra = 0;
          if (subMeta[0].promo_code) {
            const pRows = await sql`
              SELECT extra_duration_days FROM promo_codes WHERE UPPER(code) = ${String(subMeta[0].promo_code).toUpperCase()} LIMIT 1;
            `.catch(() => []);
            promoExtra = Number(pRows[0]?.extra_duration_days || 0);
          }
          days = Math.min(1095, Math.max(1, baseD + promoExtra));
        }
      }
      // Stack renewal onto any existing ACTIVE subscription's expires_at so remaining days are never lost
      const subTarget = await sql`
        SELECT s.user_id, u.role
        FROM user_subscriptions s
        LEFT JOIN users u ON u.id = s.user_id
        WHERE s.id = ${id}::uuid
        LIMIT 1;
      `;
      let stackBaseIso: string | null = null;
      if (subTarget[0]?.user_id) {
        const activeOthers = await sql`
          SELECT id, expires_at
          FROM user_subscriptions
          WHERE user_id = ${subTarget[0].user_id}::uuid
            AND id <> ${id}::uuid
            AND status = 'ACTIVE'::subscription_status_enum
            AND expires_at IS NOT NULL
            AND expires_at > NOW()
          ORDER BY expires_at DESC
          LIMIT 1;
        `.catch(() => []);
        if (activeOthers[0]?.expires_at) {
          stackBaseIso = new Date(activeOthers[0].expires_at).toISOString();
        }
        // Mark superseded older ACTIVE rows as EXPIRED so only one active cycle row remains (keeping revenue intact)
        await sql`
          UPDATE user_subscriptions
          SET status = 'EXPIRED'::subscription_status_enum, updated_at = NOW()
          WHERE user_id = ${subTarget[0].user_id}::uuid
            AND id <> ${id}::uuid
            AND status = 'ACTIVE'::subscription_status_enum;
        `.catch(() => {});
      }

      updated = stackBaseIso
        ? await sql`
            UPDATE user_subscriptions
            SET status = 'ACTIVE'::subscription_status_enum,
                approved_by = ${session.id}::uuid,
                started_at = ${stackBaseIso}::timestamptz,
                expires_at = ${stackBaseIso}::timestamptz + (${days} * INTERVAL '1 day'),
                has_been_extended = false,
                extended_days_total = 0,
                rejection_reason = NULL,
                updated_at = NOW()
            WHERE id = ${id}::uuid
            RETURNING *;
          `
        : await sql`
            UPDATE user_subscriptions
            SET status = 'ACTIVE'::subscription_status_enum,
                approved_by = ${session.id}::uuid,
                started_at = COALESCE(started_at, NOW()),
                expires_at = NOW() + (${days} * INTERVAL '1 day'),
                has_been_extended = false,
                extended_days_total = 0,
                rejection_reason = NULL,
                updated_at = NOW()
            WHERE id = ${id}::uuid
            RETURNING *;
          `;
      if (updated[0]) {
        await sql`
          UPDATE subscription_payments
          SET status = 'CONFIRMED', verified_by = ${session.id}::uuid, verified_at = NOW(), updated_at = NOW()
          WHERE subscription_id = ${id}::uuid AND status = 'PENDING_APPROVAL';
        `.catch(() => {});

        await sql`
          INSERT INTO notifications (user_id, type, title, message, link_url)
          VALUES (
            ${updated[0].user_id}::uuid,
            'SUBSCRIPTION_UPDATE',
            'Subscription activated',
            'Your subscription is approved and active. Your listings can go live now.',
            '/subscription'
          );
        `.catch(() => {});

        // Auto-reactivate ONLY previously approved, unedited, non-rejected/non-suspended listings
        // (New drafts or never-approved listings are NEVER auto-published on subscription approval)
        const reactivated = await sql`
          UPDATE vehicle_listings
          SET is_paused = false,
              pause_reason = NULL,
              moderation_status = 'APPROVED',
              approval_status = 'APPROVED',
              approval_source = 'REACTIVATED',
              reactivated_at = NOW(),
              updated_at = NOW()
          WHERE owner_id = ${updated[0].user_id}::uuid
            AND was_previously_approved = true
            AND COALESCE(content_edited_since_approval, false) = false
            AND COALESCE(is_suspicious, false) = false
            AND COALESCE(moderation_status, '') NOT IN ('REJECTED', 'SUSPENDED')
          RETURNING id;
        `.catch(() => []);

        const reactivatedCount = Array.isArray(reactivated) ? reactivated.length : 0;
        const partnerRole = String(subTarget[0]?.role || '').toUpperCase();
        const partnerLink = partnerRole === 'DRIVER'
          ? '/driver?tab=subscription'
          : partnerRole === 'PROVIDER'
            ? '/provider?tab=subscription'
            : '/lister?tab=subscription';
        await sql`
          INSERT INTO notifications (user_id, type, title, message, link_url)
          VALUES (
            ${updated[0].user_id}::uuid,
            'SUBSCRIPTION_APPROVED',
            'Subscription Approved 🎉',
            ${reactivatedCount > 0
              ? `Your subscription is now Active! ${reactivatedCount} previously approved listing(s) have been automatically reactivated.`
              : 'Your subscription is now Active! You can now submit your draft listings for moderation & publishing.'},
            ${partnerLink}
          );
        `.catch((error: unknown) => {
          console.error('Failed to create subscription approval notification:', error);
        });
      }
    } else if (cleanAction === 'REJECT') {
      const reason = sanitizePlainText(rejectionReason || 'Payment could not be verified.', 500);
      updated = await sql`
        UPDATE user_subscriptions
        SET status = 'REJECTED'::subscription_status_enum,
            approved_by = ${session.id}::uuid,
            rejection_reason = ${reason},
            updated_at = NOW()
        WHERE id = ${id}::uuid
        RETURNING *;
      `;
      if (updated[0]) {
        await sql`
          UPDATE subscription_payments
          SET status = 'REJECTED', verified_by = ${session.id}::uuid, verified_at = NOW(), rejection_reason = ${reason}, updated_at = NOW()
          WHERE subscription_id = ${id}::uuid AND status = 'PENDING_APPROVAL';
        `.catch(() => {});

        await sql`
          INSERT INTO notifications (user_id, type, title, message, link_url)
          VALUES (
            ${updated[0].user_id}::uuid,
            'SUBSCRIPTION_UPDATE',
            'Subscription payment rejected',
            ${`Your subscription payment was rejected: ${reason}. Please submit a valid payment proof.`},
            ${`/subscription?editId=${updated[0].id}`}
          );
        `.catch((error: unknown) => {
          console.error('Failed to create subscription rejection notification:', error);
        });
      }
    } else if (cleanAction === 'EXTEND') {
      const days = parseIntInRange(extendDays, 1, 1095);
      if (days === null) return jsonError('extendDays must be between 1 and 1095.', 400);
      await sql`
        ALTER TABLE user_subscriptions
        ADD COLUMN IF NOT EXISTS has_been_extended BOOLEAN DEFAULT false,
        ADD COLUMN IF NOT EXISTS extended_days_total INTEGER DEFAULT 0;
      `.catch(() => {});
      const extCheck = await sql`
        SELECT COALESCE(has_been_extended, false) as has_been_extended
        FROM user_subscriptions WHERE id = ${id}::uuid LIMIT 1;
      `;
      if (extCheck[0]?.has_been_extended) {
        return jsonError('This subscription has already been extended once. No double extension allowed until next purchase.', 400);
      }
      updated = await sql`
        UPDATE user_subscriptions
        SET status = 'ACTIVE'::subscription_status_enum,
            expires_at = COALESCE(GREATEST(expires_at, NOW()), NOW()) + (${days} * INTERVAL '1 day'),
            has_been_extended = true,
            extended_days_total = COALESCE(extended_days_total, 0) + ${days},
            updated_at = NOW()
        WHERE id = ${id}::uuid
        RETURNING *;
      `;
    } else if (cleanAction === 'PAUSE') {
      updated = await sql`
        UPDATE user_subscriptions
        SET status = 'PAUSED'::subscription_status_enum, updated_at = NOW()
        WHERE id = ${id}::uuid
        RETURNING *;
      `;
    } else if (cleanAction === 'RESUME') {
      updated = await sql`
        UPDATE user_subscriptions
        SET status = 'ACTIVE'::subscription_status_enum, updated_at = NOW()
        WHERE id = ${id}::uuid
        RETURNING *;
      `;
    }

    if (updated.length === 0) {
      return jsonError('Subscription record not found.', 404);
    }

    const sub = updated[0];
    if (cleanAction !== 'APPROVE' && cleanAction !== 'REJECT') {
      await sql`
        INSERT INTO notifications (user_id, type, title, message, link_url)
        VALUES (
          ${sub.user_id}::uuid,
          'SUBSCRIPTION_UPDATE',
          ${`Subscription ${cleanAction}`},
          ${`Your subscription (${sub.plan_name || 'Partner Plan'}) status is now ${sub.status}.`},
          '/subscription'
        );
      `.catch((error: unknown) => {
        console.error('Failed to create subscription update notification:', error);
      });
    }

    await logAuditEvent({
      actorId: session.id,
      actorRole: session.role,
      actionType: `SUBSCRIPTION_${cleanAction}`,
      targetResource: 'USER_SUBSCRIPTION',
      resourceId: sub.id,
      ipAddress: getClientIp(req),
      stateDelta: { action: cleanAction, newStatus: sub.status },
    }).catch(() => {});

    return NextResponse.json({ success: true, subscription: sub }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to update subscription.');
  }
}

/**
 * PUT /api/subscriptions - Partner edits their own PENDING_APPROVAL subscription request
 */
export async function PUT(req: NextRequest) {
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
    const { id, paymentMode, paymentReference, paymentSlipUrl } = body as Record<string, unknown>;
    if (!isValidUuid(id)) {
      return jsonError('Valid subscription id UUID is required.', 400);
    }

    const sql = getNeonSqlClient();
    const existing = await sql`
      SELECT id, user_id, status FROM user_subscriptions
      WHERE id = ${id}::uuid AND user_id = ${session.id}::uuid
      LIMIT 1;
    `;
    if (existing.length === 0) {
      return jsonError('Subscription request not found.', 404);
    }
    if (existing[0].status !== 'PENDING_APPROVAL') {
      return jsonError('Approved or rejected subscription requests cannot be edited.', 403);
    }

    const cleanMode = paymentMode ? sanitizePlainText(paymentMode, 80) : null;
    const cleanRef = paymentReference ? sanitizePlainText(paymentReference, 120) : null;
    let cleanSlip: string | null = null;
    if (paymentSlipUrl !== undefined && paymentSlipUrl !== null && String(paymentSlipUrl).trim() !== '') {
      const slipStr = String(paymentSlipUrl).trim();
      cleanSlip = slipStr.startsWith('data:image/')
        ? slipStr
        : sanitizeSafeUrl(slipStr, 1000);
    }

    const updated = await sql`
      UPDATE user_subscriptions
      SET payment_mode = COALESCE(${cleanMode}, payment_mode),
          payment_reference = COALESCE(${cleanRef}, payment_reference),
          payment_slip_url = COALESCE(${cleanSlip}, payment_slip_url),
          status = CASE WHEN status = 'REJECTED'::subscription_status_enum THEN 'PENDING_APPROVAL'::subscription_status_enum ELSE status END,
          rejection_reason = CASE WHEN status = 'REJECTED'::subscription_status_enum THEN NULL ELSE rejection_reason END,
          updated_at = NOW()
      WHERE id = ${id}::uuid AND user_id = ${session.id}::uuid AND status IN ('PENDING_APPROVAL'::subscription_status_enum, 'REJECTED'::subscription_status_enum)
      RETURNING *;
    `;

    await sql`
      UPDATE subscription_payments
      SET payment_mode = COALESCE(${cleanMode}, payment_mode),
          payment_reference = COALESCE(${cleanRef}, payment_reference),
          slip_url = COALESCE(${cleanSlip}, slip_url),
          status = CASE WHEN status = 'REJECTED' THEN 'PENDING_APPROVAL' ELSE status END,
          updated_at = NOW()
      WHERE subscription_id = ${id}::uuid AND status IN ('PENDING_APPROVAL', 'REJECTED');
    `.catch(() => {});

    return NextResponse.json({ success: true, subscription: updated[0] }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to edit subscription request.');
  }
}

/**
 * DELETE /api/subscriptions?id=<uuid> - Partner deletes their own PENDING_APPROVAL subscription request
 */
export async function DELETE(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const id = req.nextUrl.searchParams.get('id');
    if (!isValidUuid(id)) {
      return jsonError('Valid subscription id UUID is required.', 400);
    }

    const sql = getNeonSqlClient();
    const existing = await sql`
      SELECT id, user_id, status FROM user_subscriptions
      WHERE id = ${id}::uuid AND user_id = ${session.id}::uuid
      LIMIT 1;
    `;
    if (existing.length === 0) {
      return jsonError('Subscription request not found.', 404);
    }
    if (existing[0].status !== 'PENDING_APPROVAL') {
      return jsonError('Approved or rejected subscription requests cannot be deleted.', 403);
    }

    await sql`DELETE FROM subscription_payments WHERE subscription_id = ${id}::uuid AND status = 'PENDING_APPROVAL';`.catch(() => {});
    await sql`DELETE FROM user_subscriptions WHERE id = ${id}::uuid AND user_id = ${session.id}::uuid AND status = 'PENDING_APPROVAL'::subscription_status_enum;`;

    return NextResponse.json({ success: true, deletedId: id }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to delete subscription request.');
  }
}
