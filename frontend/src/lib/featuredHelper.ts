import type { NeonQueryFunction } from '@neondatabase/serverless';

export type FeaturedServiceTable =
  | 'vehicle_listings'
  | 'chauffeur_profiles'
  | 'intercity_trips'
  | 'shuttle_routes'
  | 'mover_listings';

/**
 * Ensures featured columns exist on a service table and auto-expires elapsed featured slots.
 */
export async function syncFeaturedColumnsAndExpiry(
  sql: NeonQueryFunction<false, false>,
  table: FeaturedServiceTable
) {
  if (table === 'chauffeur_profiles') {
    await sql`
      ALTER TABLE chauffeur_profiles
      ADD COLUMN IF NOT EXISTS is_featured BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS featured_activated_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS featured_expires_at TIMESTAMPTZ;
    `.catch(() => {});
    await sql`
      UPDATE chauffeur_profiles SET is_featured = false, updated_at = NOW()
      WHERE is_featured = true AND featured_expires_at IS NOT NULL AND featured_expires_at <= NOW();
    `.catch(() => {});
  } else if (table === 'intercity_trips') {
    await sql`
      ALTER TABLE intercity_trips
      ADD COLUMN IF NOT EXISTS is_featured BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS featured_activated_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS featured_expires_at TIMESTAMPTZ;
    `.catch(() => {});
    await sql`
      UPDATE intercity_trips SET is_featured = false, updated_at = NOW()
      WHERE is_featured = true AND featured_expires_at IS NOT NULL AND featured_expires_at <= NOW();
    `.catch(() => {});
  } else if (table === 'shuttle_routes') {
    await sql`
      ALTER TABLE shuttle_routes
      ADD COLUMN IF NOT EXISTS is_featured BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS featured_activated_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS featured_expires_at TIMESTAMPTZ;
    `.catch(() => {});
    await sql`
      UPDATE shuttle_routes SET is_featured = false, updated_at = NOW()
      WHERE is_featured = true AND featured_expires_at IS NOT NULL AND featured_expires_at <= NOW();
    `.catch(() => {});
  } else if (table === 'mover_listings') {
    await sql`
      ALTER TABLE mover_listings
      ADD COLUMN IF NOT EXISTS is_featured BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS featured_activated_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS featured_expires_at TIMESTAMPTZ;
    `.catch(() => {});
    await sql`
      UPDATE mover_listings SET is_featured = false, updated_at = NOW()
      WHERE is_featured = true AND featured_expires_at IS NOT NULL AND featured_expires_at <= NOW();
    `.catch(() => {});
  }
}

/**
 * Checks a partner's active subscription featured_quota across all their listings and returns
 * { ok: true, featuredDurationDays } or { ok: false, error, status }.
 */
export async function checkPartnerFeaturedQuota(
  sql: NeonQueryFunction<false, false>,
  userId: string,
  excludeId?: string
): Promise<{ ok: true; featuredDurationDays: number } | { ok: false; error: string; status: number }> {
  const subRows = await sql`
    SELECT s.id, s.status, s.expires_at, COALESCE(s.featured_quota, 0) as featured_quota,
           COALESCE(p.featured_duration_days, 30) as featured_duration_days
    FROM user_subscriptions s
    LEFT JOIN subscription_plans p ON p.id = s.plan_id
    WHERE s.user_id = ${userId}::uuid
      AND s.status = 'ACTIVE'
      AND (s.expires_at IS NULL OR s.expires_at > NOW())
    ORDER BY s.created_at DESC
    LIMIT 1;
  `.catch(() => []);

  const activeSub = subRows[0];
  const allowed = Number(activeSub?.featured_quota || 0);
  if (!activeSub || allowed <= 0) {
    return {
      ok: false,
      error: 'No Featured Ads quota on your active subscription. Upgrade or add Featured Ads in /subscription.',
      status: 403,
    };
  }

  const [vCnt, cCnt, iCnt, sCnt, mCnt] = await Promise.all([
    sql`SELECT COUNT(*)::int as cnt FROM vehicle_listings WHERE owner_id = ${userId}::uuid AND id::text <> ${excludeId || ''} AND (is_featured = true OR ad_tier = 'FEATURED');`.catch(() => [{ cnt: 0 }]),
    sql`SELECT COUNT(*)::int as cnt FROM chauffeur_profiles WHERE user_id = ${userId}::uuid AND id::text <> ${excludeId || ''} AND COALESCE(is_featured, false) = true;`.catch(() => [{ cnt: 0 }]),
    sql`SELECT COUNT(*)::int as cnt FROM intercity_trips WHERE provider_id = ${userId}::uuid AND id::text <> ${excludeId || ''} AND COALESCE(is_featured, false) = true;`.catch(() => [{ cnt: 0 }]),
    sql`SELECT COUNT(*)::int as cnt FROM shuttle_routes WHERE provider_id = ${userId}::uuid AND id::text <> ${excludeId || ''} AND COALESCE(is_featured, false) = true;`.catch(() => [{ cnt: 0 }]),
    sql`SELECT COUNT(*)::int as cnt FROM mover_listings WHERE provider_id = ${userId}::uuid AND id::text <> ${excludeId || ''} AND COALESCE(is_featured, false) = true;`.catch(() => [{ cnt: 0 }]),
  ]);

  const used =
    Number(vCnt[0]?.cnt || 0) +
    Number(cCnt[0]?.cnt || 0) +
    Number(iCnt[0]?.cnt || 0) +
    Number(sCnt[0]?.cnt || 0) +
    Number(mCnt[0]?.cnt || 0);

  if (used >= allowed) {
    return {
      ok: false,
      error: `Featured Ads limit reached (${used}/${allowed}). Un-feature another listing or upgrade your plan.`,
      status: 403,
    };
  }

  return {
    ok: true,
    featuredDurationDays: Math.max(1, Number(activeSub.featured_duration_days || 30)),
  };
}

