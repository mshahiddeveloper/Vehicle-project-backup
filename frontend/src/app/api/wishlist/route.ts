import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { CARS_DATA } from '@/data/marketplaceData';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  requireSession,
  validateCsrfOrigin,
  sanitizePlainText,
  sanitizeSafeUrl,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/wishlist - Fetch user wishlist items with full vehicle details
 */
export async function GET(req: NextRequest) {
  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const sql = getNeonSqlClient();
    const rows = await sql`
      SELECT
        w.id as wishlist_id,
        w.vehicle_id,
        w.created_at as saved_at,
        w.item_category,
        w.item_title,
        w.item_city,
        w.item_price,
        w.item_specs,
        w.item_image,
        v.title as db_title,
        v.brand as db_brand,
        v.model as db_model,
        v.model_year as db_model_year,
        v.daily_rate_pkr as db_daily_rate_pkr,
        v.city as db_city,
        v.image_gallery as db_image_gallery,
        v.category as db_category,
        v.transmission as db_transmission,
        v.fuel_type as db_fuel_type
      FROM wishlists w
      LEFT JOIN vehicle_listings v ON v.id::text = w.vehicle_id
      WHERE w.user_id = ${session.id}::uuid
      ORDER BY w.created_at DESC;
    `;

    const mappedItems = rows.map((r: any) => {
      if (r.db_title) {
        return {
          wishlist_id: r.wishlist_id,
          vehicle_id: r.vehicle_id,
          saved_at: r.saved_at,
          category: r.item_category || 'car',
          title: r.db_title,
          city: r.db_city || 'Pakistan',
          price: `PKR ${Number(r.db_daily_rate_pkr || 5000).toLocaleString()} / day`,
          specs: `${r.db_transmission || 'Automatic'} · ${r.db_model_year || 2024}`,
          image: Array.isArray(r.db_image_gallery) && r.db_image_gallery[0] ? r.db_image_gallery[0] : r.item_image,
        };
      }

      const foundCatalog = CARS_DATA.find((c) => c.id === r.vehicle_id);
      if (foundCatalog) {
        return {
          wishlist_id: r.wishlist_id,
          vehicle_id: r.vehicle_id,
          saved_at: r.saved_at,
          category: 'car',
          title: foundCatalog.name,
          city: foundCatalog.city,
          price: `${foundCatalog.price} / day`,
          specs: foundCatalog.specs,
          image: foundCatalog.image,
        };
      }

      return {
        wishlist_id: r.wishlist_id,
        vehicle_id: r.vehicle_id,
        saved_at: r.saved_at,
        category: r.item_category || 'car',
        title: r.item_title || 'Saved Listing',
        city: r.item_city || 'Pakistan',
        price: r.item_price || 'PKR 10,000 / day',
        specs: r.item_specs || 'Verified Listing',
        image: r.item_image || '',
      };
    });

    return NextResponse.json(
      {
        success: true,
        items: mappedItems,
        count: mappedItems.length,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to fetch wishlist.');
  }
}

/**
 * POST /api/wishlist - Add vehicle to wishlist or bulk sync from guest session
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

    const { vehicleId, vehicleIds, category, title, city, price, specs, image } =
      body as Record<string, unknown>;

    const sql = getNeonSqlClient();

    if (Array.isArray(vehicleIds) && vehicleIds.length > 0) {
      if (vehicleIds.length > 100) {
        return jsonError('Cannot bulk sync more than 100 wishlist items at once.', 400);
      }
      let syncedCount = 0;
      for (const rawId of vehicleIds) {
        if (typeof rawId === 'string' && rawId.trim().length > 0 && rawId.trim().length <= 100) {
          const vId = sanitizePlainText(rawId, 100);
          const found = CARS_DATA.find((c) => c.id === vId);
          await sql`
            INSERT INTO wishlists (
              user_id, vehicle_id, item_category, item_title, item_city, item_price, item_specs, item_image
            ) VALUES (
              ${session.id}::uuid,
              ${vId},
              ${'car'},
              ${found?.name || 'Saved Vehicle'},
              ${found?.city || 'Pakistan'},
              ${found?.price || 'PKR 10,000 / day'},
              ${found?.specs || 'Verified Car'},
              ${found?.image || null}
            )
            ON CONFLICT (user_id, vehicle_id) DO NOTHING;
          `;
          syncedCount++;
        }
      }
      return NextResponse.json(
        {
          success: true,
          message: `Synced ${syncedCount} wishlist item(s) to account.`,
          syncedCount,
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    const cleanVehicleId = typeof vehicleId === 'string' ? sanitizePlainText(vehicleId, 100) : '';
    if (!cleanVehicleId) {
      return jsonError('vehicleId is required.', 400);
    }

    const foundCatalog = CARS_DATA.find((c) => c.id === cleanVehicleId);
    const saveCategory = sanitizePlainText(category, 40) || 'car';
    const saveTitle = sanitizePlainText(title, 150) || foundCatalog?.name || 'Saved Listing';
    const saveCity = sanitizePlainText(city, 50) || foundCatalog?.city || 'Karachi';
    const savePrice = sanitizePlainText(price, 60) || foundCatalog?.price || 'PKR 10,000 / day';
    const saveSpecs = sanitizePlainText(specs, 200) || foundCatalog?.specs || 'Verified Listing';
    const hasCustomImage = image !== undefined && image !== null && String(image).trim() !== '';
    let saveImage: string | null = foundCatalog?.image || null;
    if (hasCustomImage) {
      const cleanImage = sanitizeSafeUrl(image, 500);
      if (!cleanImage) {
        return jsonError('Invalid image URL. Only https:// or relative / paths are allowed.', 400);
      }
      saveImage = cleanImage;
    }

    await sql`
      INSERT INTO wishlists (
        user_id, vehicle_id, item_category, item_title, item_city, item_price, item_specs, item_image
      ) VALUES (
        ${session.id}::uuid,
        ${cleanVehicleId},
        ${saveCategory},
        ${saveTitle},
        ${saveCity},
        ${savePrice},
        ${saveSpecs},
        ${saveImage}
      )
      ON CONFLICT (user_id, vehicle_id)
      DO UPDATE SET
        item_title = EXCLUDED.item_title,
        item_city = EXCLUDED.item_city,
        item_price = EXCLUDED.item_price,
        created_at = NOW();
    `;

    return NextResponse.json(
      {
        success: true,
        saved: true,
        vehicleId: cleanVehicleId,
        message: 'Vehicle saved to your wishlist.',
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to update wishlist.');
  }
}

/**
 * DELETE /api/wishlist - Remove vehicle from wishlist
 */
export async function DELETE(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const { searchParams } = new URL(req.url);
    let vehicleId = searchParams.get('vehicleId');

    if (!vehicleId) {
      const body = await req.json().catch(() => ({}));
      vehicleId = typeof body?.vehicleId === 'string' ? body.vehicleId : null;
    }

    const cleanVehicleId = vehicleId ? sanitizePlainText(vehicleId, 100) : '';
    if (!cleanVehicleId) {
      return jsonError('vehicleId is required.', 400);
    }

    const sql = getNeonSqlClient();
    await sql`
      DELETE FROM wishlists
      WHERE user_id = ${session.id}::uuid AND vehicle_id = ${cleanVehicleId};
    `;

    return NextResponse.json(
      {
        success: true,
        removed: true,
        vehicleId: cleanVehicleId,
        message: 'Vehicle removed from your wishlist.',
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to remove from wishlist.');
  }
}
