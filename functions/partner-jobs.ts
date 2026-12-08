import { Pool } from "pg";
import { attachDatabasePool } from "@neon/functions";
import { parseTriggerDelivery } from "@neon/functions/triggers";

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
attachDatabasePool(pool);

const EXPIRY_WARNING_WINDOW = "3 days";
const STALE_BOOKING_WINDOW = "48 hours";

const EXPIRE_SUBSCRIPTIONS = `
WITH expired AS (
  UPDATE user_subscriptions
  SET status = 'EXPIRED', updated_at = NOW()
  WHERE status = 'ACTIVE' AND expires_at <= NOW()
  RETURNING user_id, plan_name
),
notified AS (
  INSERT INTO notifications (user_id, type, title, message, link_url)
  SELECT user_id, 'SUBSCRIPTION_UPDATE', 'Subscription expired',
         'Your ' || COALESCE(plan_name, 'package') || ' package has expired. Renew it to keep your vehicles live.',
         '/subscription'
  FROM expired
  RETURNING 1
)
SELECT (SELECT COUNT(*)::int FROM expired) AS expired_count,
       (SELECT COUNT(*)::int FROM notified) AS notified_count;
`;

const WARN_EXPIRING_SUBSCRIPTIONS = `
WITH expiring AS (
  SELECT s.user_id, s.plan_name, s.expires_at
  FROM user_subscriptions s
  WHERE s.status = 'ACTIVE'
    AND s.expires_at > NOW()
    AND s.expires_at <= NOW() + $1::interval
    AND NOT EXISTS (
      SELECT 1 FROM notifications n
      WHERE n.user_id = s.user_id
        AND n.type = 'SUBSCRIPTION_EXPIRING'
        AND n.created_at > NOW() - $1::interval
    )
),
notified AS (
  INSERT INTO notifications (user_id, type, title, message, link_url)
  SELECT user_id, 'SUBSCRIPTION_EXPIRING', 'Subscription expiring soon',
         'Your ' || COALESCE(plan_name, 'package') || ' package expires on ' ||
         to_char(expires_at AT TIME ZONE 'Asia/Karachi', 'DD Mon YYYY') ||
         '. Renew it to avoid losing live listings.',
         '/subscription'
  FROM expiring
  RETURNING 1
)
SELECT COUNT(*)::int AS notified_count FROM notified;
`;

const CANCEL_STALE_BOOKINGS = `
WITH stale AS (
  UPDATE bookings
  SET booking_status = 'CANCELLED',
      cancellation_reason = 'Auto-cancelled: no partner response within 48 hours',
      updated_at = NOW()
  WHERE booking_status = 'PENDING'
    AND created_at <= NOW() - $1::interval
  RETURNING customer_id, booking_reference
),
notified AS (
  INSERT INTO notifications (user_id, type, title, message, link_url)
  SELECT customer_id, 'BOOKING_ALERT', 'Booking request cancelled',
         'Your booking ' || booking_reference || ' was cancelled because the partner did not respond within 48 hours.',
         '/customer'
  FROM stale
  WHERE customer_id IS NOT NULL
  RETURNING 1
)
SELECT (SELECT COUNT(*)::int FROM stale) AS cancelled_count,
       (SELECT COUNT(*)::int FROM notified) AS notified_count;
`;

async function runJobs() {
  const expired = await pool.query(EXPIRE_SUBSCRIPTIONS);
  const warned = await pool.query(WARN_EXPIRING_SUBSCRIPTIONS, [EXPIRY_WARNING_WINDOW]);
  const cancelled = await pool.query(CANCEL_STALE_BOOKINGS, [STALE_BOOKING_WINDOW]);
  return {
    subscriptionsExpired: expired.rows[0].expired_count,
    expiryNoticesSent: warned.rows[0].notified_count,
    bookingsCancelled: cancelled.rows[0].cancelled_count,
    customerNoticesSent: cancelled.rows[0].notified_count,
  };
}

export default {
  async fetch(request: Request): Promise<Response> {
    const delivery = await parseTriggerDelivery(request);
    if (!delivery.ok) {
      return Response.json({ error: delivery.error }, { status: 401 });
    }
    if (delivery.invocation.type !== "schedule") {
      return Response.json({ error: "unsupported_trigger" }, { status: 400 });
    }

    const result = await runJobs();
    console.log("partner-jobs", JSON.stringify(result));
    return Response.json({ ok: true, ...result });
  },
};
