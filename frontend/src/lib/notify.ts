import { getNeonSqlClient } from '@/lib/db';

export type NotificationType =
  | 'BOOKING_REQUEST'
  | 'BOOKING_UPDATE'
  | 'CHAT_MESSAGE'
  | 'LISTING_UPDATE'
  | 'SUBSCRIPTION_UPDATE'
  | 'SUBSCRIPTION_EXPIRING'
  | 'SYSTEM';

interface NotifyInput {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  linkUrl: string;
}

export async function notifyUser({ userId, type, title, message, linkUrl }: NotifyInput): Promise<void> {
  try {
    const sql = getNeonSqlClient();
    await sql`
      INSERT INTO notifications (user_id, type, title, message, link_url)
      VALUES (${userId}::uuid, ${type}, ${title.slice(0, 150)}, ${message.slice(0, 600)}, ${linkUrl});
    `;
  } catch {
    console.error('notification insert failed');
  }
}
