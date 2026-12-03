import { NextRequest, NextResponse } from 'next/server';
import { getNeonSqlClient } from '@/lib/db';
import { getSessionFromRequest } from '@/lib/session';
import { logAuditEvent } from '@/lib/auditLogServer';
import { checkRateLimit, getClientIp, rateLimitExceededResponse } from '@/lib/rateLimit';
import {
  NO_STORE_HEADERS,
  jsonError,
  safeApiError,
  requireSession,
  validateCsrfOrigin,
  isValidUuid,
  hasStaffPermission,
  sanitizePlainText,
  sanitizeSafeUrl,
  parseEnum,
} from '@/lib/apiSecurity';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const VALID_TICKET_STATUSES = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'] as const;
const VALID_CUSTOMER_STATUSES = ['OPEN', 'INVESTIGATING', 'CONTACTED_CUSTOMER', 'AWAITING_PARTNER', 'ESCALATED', 'RESOLVED', 'CLOSED'] as const;
const VALID_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;

/**
 * GET /api/tickets - List user's tickets (or all tickets for staff), or fetch single ticket + messages
 */
export async function GET(req: NextRequest) {
  const auth = await requireSession(req);
  if (auth.error) return auth.error;
  const { session } = auth;

  try {
    const { searchParams } = new URL(req.url);
    const ticketId = searchParams.get('ticketId');
    const sql = getNeonSqlClient();
    const isStaff = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';

    if (ticketId) {
      if (!isValidUuid(ticketId)) {
        return jsonError('Invalid ticketId UUID format.', 400);
      }

      const ticketRows = await sql`
        SELECT * FROM support_tickets WHERE id = ${ticketId}::uuid LIMIT 1;
      `;
      if (ticketRows.length === 0) {
        return jsonError('Support ticket not found.', 404);
      }
      const ticket = ticketRows[0];
      if (!isStaff && ticket.user_id !== session.id) {
        return jsonError('Forbidden: You can only view your own support tickets.', 403);
      }

      const messages = isStaff
        ? await sql`
            SELECT * FROM support_ticket_messages
            WHERE ticket_id = ${ticketId}::uuid
            ORDER BY created_at ASC;
          `
        : await sql`
            SELECT id, ticket_id, sender_id, sender_role, sender_name, message, created_at
            FROM support_ticket_messages
            WHERE ticket_id = ${ticketId}::uuid AND is_internal_note = false
            ORDER BY created_at ASC;
          `;

      return NextResponse.json({ success: true, ticket, messages }, { headers: NO_STORE_HEADERS });
    }

    const tickets = isStaff
      ? await sql`SELECT * FROM support_tickets ORDER BY created_at DESC LIMIT 200;`
      : await sql`
          SELECT * FROM support_tickets
          WHERE user_id = ${session.id}::uuid
          ORDER BY created_at DESC
          LIMIT 50;
        `;

    return NextResponse.json({ success: true, tickets, count: tickets.length }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to fetch support tickets.');
  }
}

/**
 * POST /api/tickets - Create a support ticket or booking dispute (/report or /customer)
 */
export async function POST(req: NextRequest) {
  const csrfErr = validateCsrfOrigin(req);
  if (csrfErr) return csrfErr;

  const clientIp = getClientIp(req);
  const rl = checkRateLimit(`tickets:${clientIp}`, 10, 15 * 60_000);
  if (!rl.allowed) {
    return rateLimitExceededResponse(rl.retryAfterSec, 'Too many ticket submissions. Please try again later.');
  }

  try {
    const session = await getSessionFromRequest(req);
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonError('Invalid JSON payload.', 400);
    }

    const {
      targetUserId,
      reporterName,
      reporterPhone,
      reporterEmail,
      bookingId,
      bookingRef,
      listingId,
      category = 'GENERAL',
      subject,
      description,
      attachmentUrl,
      contactPreference = 'WHATSAPP',
      priority = 'MEDIUM',
      assignedAgentId,
      assignedAgentName,
      customerStatus = 'OPEN',
    } = body as Record<string, unknown>;

    const cleanSubject = sanitizePlainText(subject, 200);
    const cleanDesc = sanitizePlainText(description, 4000);
    if (cleanSubject.length < 3 || cleanDesc.length < 5) {
      return jsonError('subject and description are required.', 400);
    }

    if (bookingId && !isValidUuid(bookingId)) {
      return jsonError('Invalid bookingId UUID.', 400);
    }

    const cleanPriority = parseEnum(priority || 'MEDIUM', VALID_PRIORITIES);
    if (!cleanPriority) {
      return jsonError('Invalid priority.', 400);
    }

    const hasAttachment = attachmentUrl !== undefined && attachmentUrl !== null && String(attachmentUrl).trim() !== '';
    let cleanAttachmentUrl: string | null = null;
    if (hasAttachment) {
      cleanAttachmentUrl = sanitizeSafeUrl(attachmentUrl, 1000);
      if (!cleanAttachmentUrl) {
        return jsonError('Invalid attachmentUrl. Only https:// or relative / paths are allowed.', 400);
      }
    }

    const isStaffCreator = session?.role === 'SUPER_ADMIN' || session?.role === 'AGENT';
    const validTargetUuid =
      isStaffCreator && targetUserId && isValidUuid(targetUserId)
        ? String(targetUserId)
        : session?.id && isValidUuid(session.id)
        ? session.id
        : null;
    const validAssignedAgentUuid =
      isStaffCreator && assignedAgentId && isValidUuid(assignedAgentId) ? String(assignedAgentId) : null;
    const cleanAssignedAgentName =
      isStaffCreator && assignedAgentName ? sanitizePlainText(assignedAgentName, 120) : null;
    const cleanCustStatus =
      parseEnum(customerStatus || 'OPEN', VALID_CUSTOMER_STATUSES) || 'OPEN';
    const ticketRef = `TKT-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;

    const sql = getNeonSqlClient();
    await sql`
      ALTER TABLE support_tickets
      ADD COLUMN IF NOT EXISTS assigned_agent_name TEXT,
      ADD COLUMN IF NOT EXISTS customer_status TEXT;
    `.catch(() => {});

    const inserted = await sql`
      INSERT INTO support_tickets (
        ticket_ref, user_id, reporter_name, reporter_phone, reporter_email,
        booking_id, booking_ref, listing_id, category, subject, description,
        attachment_url, contact_preference, priority, status,
        assigned_agent_id, assigned_agent_name, customer_status
      ) VALUES (
        ${ticketRef},
        ${validTargetUuid}::uuid,
        ${sanitizePlainText(reporterName, 150) || session?.name || 'Guest Reporter'},
        ${sanitizePlainText(reporterPhone, 30) || session?.phone || null},
        ${reporterEmail ? sanitizePlainText(reporterEmail, 150).toLowerCase() : (session?.email || null)},
        ${isValidUuid(bookingId) ? bookingId : null}::uuid,
        ${bookingRef ? sanitizePlainText(bookingRef, 50) : null},
        ${listingId ? sanitizePlainText(listingId, 100) : null},
        ${sanitizePlainText(category, 60) || 'GENERAL'},
        ${cleanSubject},
        ${cleanDesc},
        ${cleanAttachmentUrl},
        ${sanitizePlainText(contactPreference, 40) || 'WHATSAPP'},
        ${cleanPriority},
        'OPEN',
        ${validAssignedAgentUuid}::uuid,
        ${cleanAssignedAgentName},
        ${cleanCustStatus}
      )
      RETURNING *;
    `;

    const ticket = inserted[0];

    await sql`
      INSERT INTO support_ticket_messages (
        ticket_id, sender_id, sender_role, sender_name, message, is_internal_note
      ) VALUES (
        ${ticket.id}::uuid,
        ${(session?.id && isValidUuid(session.id) ? session.id : validTargetUuid)}::uuid,
        ${session?.role || 'CUSTOMER'},
        ${session?.name || ticket.reporter_name || 'Customer'},
        ${cleanDesc},
        false
      );
    `.catch(() => {});

    if (validTargetUuid) {
      await sql`
        INSERT INTO notifications (user_id, type, title, message, link_url)
        VALUES (
          ${validTargetUuid}::uuid,
          'TICKET_OPENED',
          ${`Support Issue Logged (${ticketRef})`},
          ${`${cleanSubject}: ${cleanDesc}${cleanAssignedAgentName ? ` · Assigned to Agent ${cleanAssignedAgentName}` : ''}`},
          '/customer?tab=complaints'
        );
      `.catch(() => {});
    }

    return NextResponse.json({ success: true, ticket }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return safeApiError(error, 'Failed to create support ticket.');
  }
}

/**
 * PATCH /api/tickets - Add reply message or update ticket status/assignment/resolution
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

    const { id, status, customerStatus, priority, assignedAgentId, assignedAgentName, resolutionNotes, message, isInternalNote } =
      body as Record<string, unknown>;

    if (!isValidUuid(id)) {
      return jsonError('Valid ticket UUID is required.', 400);
    }

    const isStaff = session.role === 'SUPER_ADMIN' || session.role === 'AGENT';
    const sql = getNeonSqlClient();

    const ticketRows = await sql`
      SELECT id, user_id, ticket_ref, status FROM support_tickets WHERE id = ${id}::uuid LIMIT 1;
    `;
    if (ticketRows.length === 0) {
      return jsonError('Support ticket not found.', 404);
    }

    const ticket = ticketRows[0];
    if (!isStaff && ticket.user_id !== session.id) {
      return jsonError('Forbidden: You are not authorized to update this ticket.', 403);
    }

    if ((status !== undefined || priority !== undefined || assignedAgentId !== undefined || resolutionNotes !== undefined) && !isStaff) {
      return jsonError('Forbidden: Only staff can change ticket status or assignment.', 403);
    }

    let cleanStatus: string | null = null;
    if (status !== undefined) {
      cleanStatus = parseEnum(status, VALID_TICKET_STATUSES);
      if (!cleanStatus) return jsonError('Invalid ticket status.', 400);
    }

    let cleanCustomerStatus: string | null = null;
    if (customerStatus !== undefined) {
      cleanCustomerStatus = parseEnum(customerStatus, VALID_CUSTOMER_STATUSES);
      if (!cleanCustomerStatus) return jsonError('Invalid customerStatus.', 400);
      if (!cleanStatus) {
        if (cleanCustomerStatus === 'RESOLVED' || cleanCustomerStatus === 'CLOSED') {
          cleanStatus = cleanCustomerStatus;
        } else if (cleanCustomerStatus === 'OPEN') {
          cleanStatus = 'OPEN';
        } else {
          cleanStatus = 'IN_PROGRESS';
        }
      }
    }

    let cleanPriority: string | null = null;
    if (priority !== undefined) {
      cleanPriority = parseEnum(priority, VALID_PRIORITIES);
      if (!cleanPriority) return jsonError('Invalid ticket priority.', 400);
    }

    if (assignedAgentId && !isValidUuid(assignedAgentId)) {
      return jsonError('Invalid assignedAgentId UUID.', 400);
    }

    if (isStaff && (cleanStatus || cleanCustomerStatus || resolutionNotes !== undefined || assignedAgentId !== undefined || assignedAgentName !== undefined)) {
      const permitted = await hasStaffPermission(sql, session, ['booking.view', 'customer.view', 'reports.view_dashboard', 'complaint.view', 'complaint.resolve']);
      if (!permitted) {
        return jsonError('Forbidden: Staff account lacks ticket moderation permission.', 403);
      }

      await sql`
        ALTER TABLE support_tickets
        ADD COLUMN IF NOT EXISTS assigned_agent_name TEXT,
        ADD COLUMN IF NOT EXISTS customer_status TEXT;
      `.catch(() => {});

      const cleanRemarks = resolutionNotes !== undefined ? sanitizePlainText(resolutionNotes, 2000) : null;
      const cleanAgentName = assignedAgentName !== undefined ? sanitizePlainText(assignedAgentName, 120) : null;

      await sql`
        UPDATE support_tickets
        SET
          status = COALESCE(${cleanStatus}, status),
          customer_status = COALESCE(${cleanCustomerStatus || cleanStatus}, customer_status),
          priority = COALESCE(${cleanPriority}, priority),
          assigned_agent_id = COALESCE(${isValidUuid(assignedAgentId) ? assignedAgentId : null}::uuid, assigned_agent_id),
          assigned_agent_name = COALESCE(${cleanAgentName}, assigned_agent_name),
          resolution_notes = COALESCE(${cleanRemarks}, resolution_notes),
          updated_at = NOW()
        WHERE id = ${id}::uuid;
      `;

      if (ticket.user_id && (cleanStatus || cleanCustomerStatus || cleanRemarks)) {
        const displayStatus = (cleanCustomerStatus || cleanStatus || 'UPDATED').replace(/_/g, ' ');
        const isSolved = cleanStatus === 'RESOLVED' || cleanCustomerStatus === 'RESOLVED';
        const notifTitle = isSolved
          ? `Issue Resolved (${ticket.ticket_ref})`
          : `Support Update (${ticket.ticket_ref}): ${displayStatus}`;
        const notifMsg = cleanRemarks
          ? `${isSolved ? 'Resolved' : `Status: ${displayStatus}`} by ${session.name} — Remarks: ${cleanRemarks}`
          : `Your support issue (${ticket.ticket_ref}) status was updated to ${displayStatus} by ${session.name}.`;
        await sql`
          INSERT INTO notifications (user_id, type, title, message, link_url)
          VALUES (
            ${ticket.user_id}::uuid,
            ${isSolved ? 'TICKET_RESOLVED' : 'TICKET_UPDATE'},
            ${notifTitle},
            ${notifMsg},
            '/customer?tab=complaints'
          );
        `.catch(() => {});
      }
    }

    let createdMessage = null;
    if (typeof message === 'string' && message.trim()) {
      const cleanMsg = sanitizePlainText(message, 4000);
      const internalFlag = isStaff && Boolean(isInternalNote);
      const msgRows = await sql`
        INSERT INTO support_ticket_messages (
          ticket_id, sender_id, sender_role, sender_name, message, is_internal_note
        ) VALUES (
          ${id}::uuid,
          ${session.id}::uuid,
          ${session.role},
          ${session.name},
          ${cleanMsg},
          ${internalFlag}
        )
        RETURNING *;
      `;
      createdMessage = msgRows[0];
      await sql`UPDATE support_tickets SET updated_at = NOW() WHERE id = ${id}::uuid;`.catch(() => {});
    }

    const updatedTicket = await sql`SELECT * FROM support_tickets WHERE id = ${id}::uuid LIMIT 1;`;

    await logAuditEvent({
      actorId: session.id,
      actorRole: session.role,
      actionType: 'SUPPORT_TICKET_UPDATED',
      targetResource: 'SUPPORT_TICKET',
      resourceId: id,
      ipAddress: getClientIp(req),
      stateDelta: { status: cleanStatus, hasReply: Boolean(createdMessage) },
    }).catch(() => {});

    return NextResponse.json(
      { success: true, ticket: updatedTicket[0], message: createdMessage },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return safeApiError(error, 'Failed to update support ticket.');
  }
}
