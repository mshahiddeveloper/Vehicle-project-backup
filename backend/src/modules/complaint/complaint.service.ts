import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service.js';

@Injectable()
export class ComplaintService {
  constructor(private prisma: PrismaService) {}

  async createComplaint(dto: {
    userId: string;
    bookingId?: string;
    listingId?: string;
    subject: string;
    description: string;
    category?: string;
  }) {
    const { userId, bookingId, listingId, subject, description, category } = dto;

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.deletedAt) {
      throw new NotFoundException('User not found');
    }

    if (bookingId) {
      const booking = await this.prisma.booking.findUnique({ where: { id: bookingId } });
      if (!booking) throw new NotFoundException('Booking not found');
    }

    if (listingId) {
      const listing = await this.prisma.vehicleListing.findUnique({ where: { id: listingId } });
      if (!listing) throw new NotFoundException('Listing not found');
    }

    const ticketRef = `TKT-${Date.now().toString().slice(-6)}-${randomBytes(3).toString('hex').toUpperCase()}`;

    const complaint = await this.prisma.complaint.create({
      data: {
        ticketRef,
        userId,
        bookingId: bookingId || null,
        listingId: listingId || null,
        subject,
        description,
        category: category || 'GENERAL',
        status: 'OPEN',
      },
      include: { messages: true },
    });

    return { success: true, data: complaint, message: 'Support ticket submitted.' };
  }

  async getUserComplaints(userId: string) {
    const complaints = await this.prisma.complaint.findMany({
      where: { userId },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: complaints };
  }

  async addMessage(
    complaintId: string,
    senderId: string,
    message: string,
    senderRole?: string,
  ) {
    const complaint = await this.prisma.complaint.findUnique({ where: { id: complaintId } });
    if (!complaint) throw new NotFoundException('Complaint ticket not found');

    const isStaff = ['SUPER_ADMIN', 'AGENT'].includes(senderRole || '');
    if (complaint.userId !== senderId && !isStaff) {
      throw new ForbiddenException('You are not authorized to post messages on this ticket.');
    }

    const msg = await this.prisma.complaintMessage.create({
      data: {
        complaintId,
        senderId,
        message,
      },
    });

    return { success: true, data: msg };
  }
}
