import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ sql: vi.fn(), session: vi.fn() }));
vi.mock('@/lib/db', () => ({ getNeonSqlClient: () => mocks.sql }));
vi.mock('@/lib/session', () => ({ getSessionFromRequest: mocks.session }));
vi.mock('@/lib/chatSuspension', () => ({ getChatSuspensionUntil: vi.fn(async () => null), suspendChat: vi.fn(async () => undefined) }));
import { POST } from '../src/app/api/chat/route';

const sender = '83c22abc-1b13-46c1-8c3a-165f1f230111';
const receiver = '83c22abc-1b13-46c1-8c3a-165f1f230222';
const message = {
  id: 'msg-test-1', conversationId: 'conv-test-1', receiverId: receiver,
  receiverName: 'Partner', text: 'Is the car available?', timeStr: '10:00',
};
const request = () => new NextRequest('http://localhost:3000/api/chat', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ action: 'send_message', message }),
});

describe('chat message retries', () => {
  beforeEach(() => {
    mocks.sql.mockReset();
    mocks.session.mockResolvedValue({ id: sender, role: 'CUSTOMER', name: 'Customer' });
    mocks.sql.mockResolvedValueOnce([{ id: message.conversationId, participant_ids: [sender, receiver] }]);
  });

  it('updates the conversation and notifies the recipient for a new message', async () => {
    mocks.sql.mockResolvedValueOnce([{ id: message.id }]);
    mocks.sql.mockResolvedValueOnce([{ participant_ids: [sender, receiver] }]);
    mocks.sql.mockResolvedValueOnce([]);
    expect((await POST(request())).status).toBe(201);
    expect(mocks.sql).toHaveBeenCalledTimes(4);
    expect(mocks.sql.mock.calls[1][0].join('')).toContain('UPDATE chat_conversations');
  });

  it('does not increment unread counts or notify twice for an identical retry', async () => {
    mocks.sql.mockResolvedValueOnce([]);
    mocks.sql.mockResolvedValueOnce([{
      conversation_id: message.conversationId, sender_id: sender,
      receiver_id: receiver, text: message.text,
    }]);
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, id: message.id });
    expect(mocks.sql).toHaveBeenCalledTimes(3);
  });

  it('rejects a reused ID when message details differ', async () => {
    mocks.sql.mockResolvedValueOnce([]);
    mocks.sql.mockResolvedValueOnce([{
      conversation_id: 'another-conversation', sender_id: sender,
      receiver_id: receiver, text: message.text,
    }]);
    expect((await POST(request())).status).toBe(409);
    expect(mocks.sql).toHaveBeenCalledTimes(3);
  });
});
