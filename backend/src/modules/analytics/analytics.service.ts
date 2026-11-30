import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';

@Injectable()
export class AnalyticsService {
  constructor(private prisma: PrismaService) {}

  async trackEvent(dto: {
    eventType: string;
    listingId?: string;
    listerId?: string;
    customerId?: string;
    visitorId?: string;
    countryCode?: string;
    serviceType?: string;
    deviceType?: string;
    metadata?: any;
  }) {
    const {
      eventType,
      listingId,
      listerId,
      customerId,
      visitorId,
      countryCode,
      serviceType,
      deviceType,
      metadata,
    } = dto;

    let effectiveListingId: string | null = null;
    let effectiveListerId = listerId || null;

    if (listingId) {
      const listing = await this.prisma.vehicleListing.findUnique({
        where: { id: listingId },
        select: { id: true, listerId: true },
      });
      if (listing) {
        effectiveListingId = listing.id;
        if (!effectiveListerId) effectiveListerId = listing.listerId;
      }
    }

    const event = await this.prisma.analyticsEvent.create({
      data: {
        eventType,
        listingId: effectiveListingId,
        listerId: effectiveListerId,
        customerId: customerId || null,
        visitorId: visitorId || null,
        countryCode: countryCode || 'PK',
        serviceType: serviceType || 'CAR_RENTAL',
        deviceType: deviceType || 'WEB',
        metadata: metadata
          ? typeof metadata === 'string'
            ? metadata
            : JSON.stringify(metadata)
          : null,
      },
    });

    if (effectiveListingId) {
      if (eventType === 'listing_view') {
        await this.prisma.vehicleListing.update({
          where: { id: effectiveListingId },
          data: { viewCount: { increment: 1 } },
        });
      } else if (eventType === 'whatsapp_click' || eventType === 'phone_click') {
        await this.prisma.vehicleListing.update({
          where: { id: effectiveListingId },
          data: { inquiryCount: { increment: 1 } },
        });
      } else if (eventType === 'booking_request_submitted') {
        await this.prisma.vehicleListing.update({
          where: { id: effectiveListingId },
          data: { bookingCount: { increment: 1 } },
        });
      }
    }

    return { success: true, eventId: event.id };
  }

  async getListerStats(
    listerId: string,
    days = 30,
    actor?: { sub?: string; userType?: string },
  ) {
    if (!Number.isFinite(days) || days < 1 || days > 3650) {
      throw new BadRequestException('days must be a positive number between 1 and 3650.');
    }

    const lister = await this.prisma.listerProfile.findUnique({
      where: { id: listerId },
    });
    if (!lister) {
      throw new NotFoundException('Lister profile not found');
    }

    if (actor) {
      const isStaff = ['SUPER_ADMIN', 'AGENT'].includes(actor.userType || '');
      if (!isStaff && lister.userId !== actor.sub) {
        throw new ForbiddenException('You are not authorized to view analytics for this lister.');
      }
    }

    const safeDays = Math.floor(days);
    const sinceDate = new Date();
    sinceDate.setDate(sinceDate.getDate() - safeDays);

    const events = await this.prisma.analyticsEvent.findMany({
      where: {
        listerId,
        createdAt: { gte: sinceDate },
      },
    });

    const totalViews = events.filter((e) => e.eventType.includes('view')).length;
    const whatsappClicks = events.filter((e) => e.eventType === 'whatsapp_click').length;
    const phoneClicks = events.filter((e) => e.eventType === 'phone_click').length;
    const bookings = events.filter((e) => e.eventType === 'booking_request_submitted').length;

    const totalLeads = whatsappClicks + phoneClicks + bookings;
    const conversionRate = totalViews > 0 ? ((totalLeads / totalViews) * 100).toFixed(1) : '0.0';

    return {
      periodDays: safeDays,
      metrics: {
        views: totalViews,
        whatsappClicks,
        phoneClicks,
        bookings,
        totalLeads,
        conversionRate: `${conversionRate}%`,
      },
      eventsCount: events.length,
    };
  }

  async getListingStats(
    listingId: string,
    actor?: { sub?: string; userType?: string },
  ) {
    const listing = await this.prisma.vehicleListing.findUnique({
      where: { id: listingId },
      include: { lister: true },
    });
    if (!listing) {
      throw new NotFoundException('Vehicle listing not found');
    }

    if (actor) {
      const isStaff = ['SUPER_ADMIN', 'AGENT'].includes(actor.userType || '');
      if (!isStaff && listing.lister?.userId !== actor.sub) {
        throw new ForbiddenException('You are not authorized to view analytics for this listing.');
      }
    }

    const events = await this.prisma.analyticsEvent.findMany({
      where: { listingId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    const views = events.filter((e) => e.eventType === 'listing_view').length;
    const whatsappClicks = events.filter((e) => e.eventType === 'whatsapp_click').length;
    const phoneClicks = events.filter((e) => e.eventType === 'phone_click').length;
    const bookings = events.filter((e) => e.eventType === 'booking_request_submitted').length;

    return {
      listingId,
      views,
      whatsappClicks,
      phoneClicks,
      bookings,
      recentEvents: events.slice(0, 10),
    };
  }
}
