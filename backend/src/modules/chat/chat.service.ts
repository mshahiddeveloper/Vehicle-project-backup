import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';

interface ChatActor {
  sub: string;
  phone?: string;
  userType: string;
}

@Injectable()
export class ChatService {
  constructor(private prisma: PrismaService) {}

  private assertParticipantOrStaff(
    conv: {
      customerPhone?: string | null;
      listerPhone?: string | null;
      participants?: Array<{ userId?: string | null; phone?: string | null }>;
    },
    actor: ChatActor,
  ) {
    const isStaff = ['SUPER_ADMIN', 'AGENT'].includes(actor.userType);
    if (isStaff) return;

    const isParticipantById = conv.participants?.some((p) => p.userId === actor.sub);
    const isParticipantByPhone =
      Boolean(actor.phone) &&
      (conv.customerPhone === actor.phone ||
        conv.listerPhone === actor.phone ||
        conv.participants?.some((p) => p.phone === actor.phone));

    if (!isParticipantById && !isParticipantByPhone) {
      throw new ForbiddenException('You are not a participant in this conversation.');
    }
  }

  async getConversations(actor: ChatActor, userPhone?: string, userId?: string) {
    const isStaff = ['SUPER_ADMIN', 'AGENT'].includes(actor.userType);

    if (isStaff) {
      if (!userPhone && !userId) {
        return this.prisma.chatConversation.findMany({
          orderBy: { lastMessageAt: 'desc' },
          take: 50,
          include: {
            participants: true,
            messages: { take: 1, orderBy: { createdAt: 'desc' } },
          },
        });
      }

      return this.prisma.chatConversation.findMany({
        where: {
          OR: [
            ...(userPhone ? [{ customerPhone: userPhone }, { listerPhone: userPhone }] : []),
            ...(userId ? [{ participants: { some: { userId } } }] : []),
          ],
        },
        orderBy: { lastMessageAt: 'desc' },
        include: {
          participants: true,
          messages: { take: 1, orderBy: { createdAt: 'desc' } },
        },
      });
    }

    // Non-staff: restrict strictly to conversations owned/participated by actor
    return this.prisma.chatConversation.findMany({
      where: {
        OR: [
          { participants: { some: { userId: actor.sub } } },
          ...(actor.phone ? [{ customerPhone: actor.phone }, { listerPhone: actor.phone }] : []),
        ],
      },
      orderBy: { lastMessageAt: 'desc' },
      include: {
        participants: true,
        messages: {
          take: 1,
          orderBy: { createdAt: 'desc' },
        },
      },
    });
  }

  async getConversationById(id: string, actor: ChatActor) {
    const conv = await this.prisma.chatConversation.findUnique({
      where: { id },
      include: {
        participants: true,
        messages: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!conv) {
      throw new NotFoundException('Conversation not found');
    }

    this.assertParticipantOrStaff(conv, actor);

    return conv;
  }

  async createOrOpenConversation(
    dto: {
      bookingRef?: string;
      listingId?: string;
      customerPhone: string;
      customerName: string;
      listerPhone: string;
      listerName: string;
      initialMessage?: string;
      about?: string;
    },
    actor: ChatActor,
  ) {
    const {
      bookingRef,
      listingId,
      customerPhone,
      customerName,
      listerPhone,
      listerName,
      initialMessage,
      about,
    } = dto;

    const isStaff = ['SUPER_ADMIN', 'AGENT'].includes(actor.userType);
    if (!isStaff) {
      if (!actor.phone || (actor.phone !== customerPhone && actor.phone !== listerPhone)) {
        throw new ForbiddenException(
          'You can only open conversations involving your own phone number.',
        );
      }
    }

    const aboutLabel = about || (listingId ? `Listing:${listingId}` : undefined);

    let conv = await this.prisma.chatConversation.findFirst({
      where: {
        OR: [
          ...(bookingRef ? [{ bookingRef }] : []),
          {
            AND: [
              { customerPhone },
              { listerPhone },
              ...(listingId ? [{ about: { contains: listingId } }] : []),
            ],
          },
        ],
      },
      include: { participants: true },
    });

    if (conv) {
      this.assertParticipantOrStaff(conv, actor);
    } else {
      conv = await this.prisma.chatConversation.create({
        data: {
          bookingRef: bookingRef || null,
          about: aboutLabel || null,
          customerPhone,
          customerName,
          listerPhone,
          listerName,
          lastMessageText: initialMessage || `Inquiry regarding ${aboutLabel || 'Rental'}`,
          lastMessageAt: new Date(),
          participants: {
            create: [
              {
                userId: actor.phone === customerPhone ? actor.sub : null,
                role: 'CUSTOMER',
                name: customerName,
                phone: customerPhone,
              },
              {
                userId: actor.phone === listerPhone ? actor.sub : null,
                role: 'LISTER',
                name: listerName,
                phone: listerPhone,
              },
            ],
          },
        },
        include: { participants: true },
      });
    }

    if (initialMessage) {
      await this.prisma.chatMessage.create({
        data: {
          conversationId: conv.id,
          senderId: actor.sub,
          senderName: customerName,
          senderRole: actor.userType || 'CUSTOMER',
          receiverName: listerName,
          text: initialMessage,
        },
      });

      await this.prisma.chatConversation.update({
        where: { id: conv.id },
        data: {
          lastMessageText: initialMessage,
          lastMessageAt: new Date(),
          unreadCountLister: { increment: 1 },
        },
      });
    }

    return conv;
  }

  async sendMessage(
    conversationId: string,
    dto: {
      senderName?: string;
      text: string;
      attachments?: string;
    },
    actor: ChatActor,
  ) {
    const conv = await this.prisma.chatConversation.findUnique({
      where: { id: conversationId },
      include: { participants: true },
    });

    if (!conv) {
      throw new NotFoundException('Conversation not found');
    }

    this.assertParticipantOrStaff(conv, actor);

    const matchingParticipant = conv.participants.find(
      (p) => p.userId === actor.sub || (actor.phone && p.phone === actor.phone),
    );
    const derivedRole = matchingParticipant?.role || actor.userType;
    const derivedName = dto.senderName || matchingParticipant?.name || 'User';

    const message = await this.prisma.chatMessage.create({
      data: {
        conversationId,
        senderId: actor.sub,
        senderName: derivedName,
        senderRole: derivedRole,
        text: dto.text,
        attachments: dto.attachments || null,
      },
    });

    const isCustomerSender = derivedRole.toUpperCase() === 'CUSTOMER';

    await this.prisma.chatConversation.update({
      where: { id: conversationId },
      data: {
        lastMessageText: dto.text,
        lastMessageAt: new Date(),
        unreadCountLister: isCustomerSender ? { increment: 1 } : undefined,
        unreadCountCustomer: !isCustomerSender ? { increment: 1 } : undefined,
      },
    });

    return message;
  }

  async markAsRead(conversationId: string, role: string, actor: ChatActor) {
    const conv = await this.prisma.chatConversation.findUnique({
      where: { id: conversationId },
      include: { participants: true },
    });

    if (!conv) {
      throw new NotFoundException('Conversation not found');
    }

    this.assertParticipantOrStaff(conv, actor);

    const isCustomer = role.toUpperCase() === 'CUSTOMER';
    await this.prisma.chatConversation.update({
      where: { id: conversationId },
      data: {
        unreadCountCustomer: isCustomer ? 0 : undefined,
        unreadCountLister: !isCustomer ? 0 : undefined,
      },
    });

    await this.prisma.chatMessage.updateMany({
      where: {
        conversationId,
        read: false,
      },
      data: { read: true },
    });

    return { success: true };
  }
}
