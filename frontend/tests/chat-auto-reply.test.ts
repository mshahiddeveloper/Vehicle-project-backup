import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getAutoReplyWhatsAppPhone,
  getConversationMessages,
  sendChatMessage,
  setListerAutoReplyEnabled,
  startOrOpenConversation,
} from '../src/data/chatEngine';
import type { RegisteredUser } from '../src/data/userAuth';

const customer: RegisteredUser = {
  id: 'customer-1',
  name: 'Customer',
  phone: '923009876543',
  city: 'Lahore',
  countryCode: 'PK',
  role: 'CUSTOMER',
  registeredAt: '2026-01-01',
  subscription: { status: 'UNSUBSCRIBED', quota: 0, usedQuota: 0 },
};

describe('chat auto replies', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('only replies to the first two customer messages for a real partner', () => {
    const conversationId = startOrOpenConversation({
      currentUser: customer,
      partnerId: 'real-lister',
      partnerName: 'Lister',
      partnerPhone: '03009876542',
      about: 'Car',
    });
    vi.advanceTimersByTime(2000);
    for (let i = 0; i < 4; i++) {
      sendChatMessage({
        conversationId,
        senderUser: customer,
        receiverId: 'real-lister',
        receiverName: 'Lister',
        text: `Question ${i}`,
      });
      vi.advanceTimersByTime(2000);
    }

    const replies = getConversationMessages(conversationId).filter((m) => m.id.startsWith('msg-reply-'));
    expect(replies).toHaveLength(2);
    expect(replies.every((m) => m.autoReplyWhatsAppPhone === '923009876542')).toBe(true);
    expect(replies[1].text).toContain('may not be available');
  });

  it('honors disabled auto replies and never supplies a placeholder number', () => {
    setListerAutoReplyEnabled('real-lister', false);
    const conversationId = startOrOpenConversation({
      currentUser: customer,
      partnerId: 'real-lister',
      partnerName: 'Lister',
      about: 'Car',
    });
    vi.advanceTimersByTime(2000);
    expect(getConversationMessages(conversationId).filter((m) => m.id.startsWith('msg-reply-'))).toHaveLength(0);
    expect(getAutoReplyWhatsAppPhone('+92 300 1234567')).toBeUndefined();
    expect(getAutoReplyWhatsAppPhone('')).toBeUndefined();
  });

  it('omits direct-contact details when the partner number is unavailable', () => {
    const conversationId = startOrOpenConversation({
      currentUser: customer,
      partnerId: 'real-lister',
      partnerName: 'Lister',
      about: 'Car',
    });
    vi.advanceTimersByTime(2000);
    const reply = getConversationMessages(conversationId).find((m) => m.id.startsWith('msg-reply-'));
    expect(reply?.autoReplyWhatsAppPhone).toBeUndefined();
    expect(reply?.text).not.toContain('300 1234567');
  });
});
