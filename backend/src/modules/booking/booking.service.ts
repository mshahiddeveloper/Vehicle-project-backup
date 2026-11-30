import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service.js';
import {
  SAFE_USER_SELECT,
  sanitizeListingForPublic,
  sanitizeRecordUsers,
} from '../../common/utils/sanitize.js';

@Injectable()
export class BookingService {
  constructor(private prisma: PrismaService) {}

  async generateLead(dto: {
    listingId: string;
    customerId?: string;
    contactType?: string;
    customerPhone?: string;
    message?: string;
  }) {
    const { listingId, customerId, contactType, customerPhone, message } = dto;

    const listing = await this.prisma.vehicleListing.findUnique({
      where: { id: listingId },
      include: {
        category: true,
        manufacturer: true,
        model: true,
        lister: { include: { user: { select: SAFE_USER_SELECT } } },
      },
    });

    if (!listing || listing.deletedAt) {
      throw new NotFoundException('Listing not found');
    }

    const leadRef = `LEAD-${Date.now().toString().slice(-6)}-${randomBytes(3).toString('hex').toUpperCase()}`;

    if (customerId) {
      try {
        await this.prisma.lead.create({
          data: {
            leadRef,
            customerId,
            listingId,
            listerId: listing.listerId,
            contactType: contactType || 'WHATSAPP',
            message: message || `Inquiry from ${customerPhone || 'Customer'}`,
            status: 'NEW',
          },
        });
      } catch {
        // Non-fatal if lead recording fails for valid listing lookup
      }
    }

    await this.prisma.vehicleListing.update({
      where: { id: listingId },
      data: { inquiryCount: { increment: 1 } },
    });

    const listerPhone = listing.lister.user.phone;
    const cleanPhone = listerPhone.replace(/[^0-9]/g, '');

    const vehicleName =
      `${listing.productionYear} ${listing.manufacturer?.name || ''} ${listing.model?.name || ''}`.trim();
    const prefilledText = encodeURIComponent(
      `Hello! I saw your vehicle listing for ${vehicleName} (Ref: ${listing.listingRef}) on the Marketplace. Daily Rate: ${listing.currencyCode} ${listing.dailyRate}. Is it available for rental?`,
    );
    const whatsappUrl = `https://wa.me/${cleanPhone}?text=${prefilledText}`;

    return {
      success: true,
      data: {
        leadRef,
        contactType: contactType || 'WHATSAPP',
        listerPhone,
        whatsappUrl,
        directCallUri: `tel:${listerPhone}`,
        message: 'Lead recorded successfully',
      },
    };
  }

  async createBooking(dto: {
    userId?: string;
    customerId?: string;
    isGuest?: boolean;
    customerName?: string;
    customerPhone?: string;
    customerCnic?: string;
    serviceCategory?: string;
    bookingRef?: string;
    listingId: string;
    startDate: string;
    endDate: string;
    pickupCity?: string;
    pickupAddress?: string;
    withDriver?: boolean;
    driverId?: string;
    seatsBooked?: number;
    includeHelpers?: boolean;
    customerLicenceNumber?: string;
    customerLicenceExpiry?: string;
    customerLicenceCategory?: string;
    drivingLicenceUrl?: string;
    cnicUrl?: string;
    specialRequests?: string;
  }) {
    const {
      userId,
      customerId,
      isGuest,
      customerName,
      customerPhone,
      customerCnic,
      serviceCategory,
      bookingRef: customRef,
      listingId,
      startDate,
      endDate,
      pickupCity,
      pickupAddress,
      withDriver,
      driverId,
      seatsBooked,
      includeHelpers,
      customerLicenceNumber,
      customerLicenceExpiry,
      customerLicenceCategory,
      drivingLicenceUrl,
      cnicUrl,
      specialRequests,
    } = dto;

    const listing = await this.prisma.vehicleListing.findUnique({
      where: { id: listingId },
    });
    if (!listing || listing.deletedAt) {
      throw new NotFoundException('Vehicle listing not found');
    }

    if (!startDate || !endDate) {
      throw new BadRequestException('Both startDate and endDate are required.');
    }

    const start = new Date(startDate);
    const end = new Date(endDate);

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('Invalid startDate or endDate.');
    }

    if (end.getTime() < start.getTime()) {
      throw new BadRequestException('End date cannot be before start date');
    }

    if (driverId) {
      const driver = await this.prisma.driverProfile.findUnique({
        where: { id: driverId },
      });
      if (!driver) {
        throw new NotFoundException('Selected driver was not found.');
      }
    }

    const overlappingBooking = await this.prisma.booking.findFirst({
      where: {
        listingId,
        status: { in: ['CONFIRMED', 'IN_PROGRESS'] },
        OR: [
          {
            startDate: { lte: end },
            endDate: { gte: start },
          },
        ],
      },
    });

    if (overlappingBooking) {
      throw new BadRequestException(
        'This vehicle is already booked and confirmed for the selected dates. Please select alternative dates.',
      );
    }

    const effectiveCustId = userId || customerId;
    const isGuestCheckout = isGuest || !effectiveCustId;

    const days = Math.max(
      1,
      Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)),
    );

    const effectiveService = serviceCategory || listing.serviceType || 'CAR_RENTAL';
    const seats = seatsBooked && Number.isFinite(Number(seatsBooked)) && Number(seatsBooked) >= 1
      ? Math.floor(Number(seatsBooked))
      : 1;

    let subtotal = days * Number(listing.dailyRate || 0);

    if (effectiveService === 'PICK_AND_DROP') {
      if (days >= 28 && listing.monthlyRatePerSeat !== null && listing.monthlyRatePerSeat !== undefined) {
        subtotal = listing.monthlyRatePerSeat * Math.ceil(days / 30) * seats;
      } else if (listing.pricePerSeat !== null && listing.pricePerSeat !== undefined) {
        subtotal = listing.pricePerSeat * seats * days;
      }
    } else if (effectiveService === 'CITY_TO_CITY') {
      if (listing.pricePerSeat !== null && listing.pricePerSeat !== undefined) {
        subtotal = listing.pricePerSeat * seats;
      }
    } else if (effectiveService === 'GOODS_TRANSPORT') {
      if (includeHelpers && listing.helpersAvailable && listing.helperRate) {
        subtotal += listing.helperRate * days;
      }
    } else {
      if (days >= 30 && listing.monthlyRate) {
        subtotal = listing.monthlyRate * Math.ceil(days / 30);
      } else if (days >= 7 && listing.weeklyRate) {
        subtotal = listing.weeklyRate * Math.ceil(days / 7);
      }
    }

    let driverCharge = 0;
    if (withDriver || driverId) {
      const dailyDriverFee = listing.driverDailyCharge || 2500;
      driverCharge = dailyDriverFee * days;
    }

    const totalAmount = subtotal + driverCharge;
    const dailyRate = Number(listing.dailyRate || 0);

    if (
      !Number.isFinite(dailyRate) ||
      !Number.isFinite(subtotal) ||
      !Number.isFinite(driverCharge) ||
      !Number.isFinite(totalAmount) ||
      totalAmount < 0
    ) {
      throw new BadRequestException('Unable to compute valid booking pricing.');
    }

    const finalBookingRef =
      customRef || `SF-${Date.now().toString().slice(-6)}-${randomBytes(3).toString('hex').toUpperCase()}`;

    const securityCredentials = JSON.stringify({
      customerCnic: customerCnic || null,
      customerLicenceNumber: customerLicenceNumber || null,
      customerLicenceExpiry: customerLicenceExpiry || null,
      customerLicenceCategory: customerLicenceCategory || 'LTV / Motorcar',
      drivingLicenceUrl: drivingLicenceUrl || null,
      cnicUrl: cnicUrl || null,
      createdAt: new Date().toISOString(),
      notes: specialRequests || null,
    });

    const booking = await this.prisma.booking.create({
      data: {
        bookingRef: finalBookingRef,
        customerId: isGuestCheckout ? null : effectiveCustId,
        isGuest: isGuestCheckout,
        customerName: customerName || null,
        customerPhone: customerPhone || null,
        customerCnic: customerCnic || null,
        serviceCategory: effectiveService,
        listingId,
        driverId: driverId || null,
        startDate: start,
        endDate: end,
        totalDays: days,
        withDriver: withDriver !== undefined ? withDriver : listing.driverMandatory || !!driverId,
        dailyRate,
        driverCharge,
        subtotal,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount,
        currencyCode: listing.currencyCode,
        pickupLocation: pickupCity || listing.city,
        dropoffLocation: pickupAddress || null,
        specialRequests: securityCredentials,
        status: 'REQUESTED',
      },
      include: {
        listing: {
          include: { manufacturer: true, model: true, images: true },
        },
      },
    });

    const sanitizedBooking = sanitizeRecordUsers(booking) as any;
    if (sanitizedBooking?.listing) {
      sanitizedBooking.listing = sanitizeListingForPublic(sanitizedBooking.listing, false);
    }

    return {
      success: true,
      data: sanitizedBooking,
      message: 'Booking request sent to host. Zero advance payment online - pay at pick-up.',
    };
  }

  async searchBookings(query: string) {
    if (!query || !query.trim()) {
      const list = await this.prisma.booking.findMany({
        take: 30,
        orderBy: { createdAt: 'desc' },
        include: {
          listing: { include: { manufacturer: true, model: true } },
          customer: { select: SAFE_USER_SELECT },
        },
      });
      return sanitizeRecordUsers(list);
    }

    const cleanQuery = query.trim();

    const list = await this.prisma.booking.findMany({
      where: {
        OR: [
          { bookingRef: { contains: cleanQuery } },
          { customerPhone: { contains: cleanQuery } },
          { customerName: { contains: cleanQuery } },
          { customerCnic: { contains: cleanQuery } },
        ],
      },
      include: {
        listing: { include: { manufacturer: true, model: true } },
        customer: { select: SAFE_USER_SELECT },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return sanitizeRecordUsers(list);
  }

  async getUserBookings(userId: string) {
    const bookings = await this.prisma.booking.findMany({
      where: { customerId: userId },
      include: {
        listing: {
          include: {
            manufacturer: true,
            model: true,
            images: true,
            lister: { include: { user: { select: SAFE_USER_SELECT } } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    const sanitized = (sanitizeRecordUsers(bookings) as any[]).map((b) => ({
      ...b,
      listing: b.listing ? sanitizeListingForPublic(b.listing, false) : b.listing,
    }));
    return { success: true, data: sanitized };
  }

  async getListerBookings(userId: string) {
    const lister = await this.prisma.listerProfile.findUnique({ where: { userId } });
    if (!lister) throw new NotFoundException('Lister profile not found');

    const bookings = await this.prisma.booking.findMany({
      where: {
        listing: { listerId: lister.id },
      },
      include: {
        customer: { select: { ...SAFE_USER_SELECT, customerProfile: true } },
        listing: { include: { manufacturer: true, model: true, images: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data: sanitizeRecordUsers(bookings) };
  }

  async associateGuestBookings(phone: string | undefined, customerId: string) {
    if (!customerId) {
      throw new ForbiddenException('Authentication required to associate guest bookings.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: customerId },
      select: { phone: true, deletedAt: true },
    });

    if (!user || user.deletedAt || !user.phone || !user.phone.trim()) {
      throw new ForbiddenException('Authenticated user does not have a verified phone number.');
    }

    const normalizePhone = (p: string) => p.replace(/[\s\-()]/g, '').trim();
    const verifiedPhone = user.phone.trim();
    const normalizedVerifiedPhone = normalizePhone(verifiedPhone);

    if (phone !== undefined && phone.trim() !== '') {
      if (normalizePhone(phone) !== normalizedVerifiedPhone) {
        throw new ForbiddenException(
          'You can only associate guest bookings matching your own verified phone number.',
        );
      }
    }

    const candidatePhones = Array.from(new Set([verifiedPhone, normalizedVerifiedPhone]));

    const result = await this.prisma.booking.updateMany({
      where: {
        customerPhone: candidatePhones.length === 1 ? candidatePhones[0] : { in: candidatePhones },
        customerId: null,
      },
      data: {
        customerId,
        isGuest: false,
      },
    });

    return { count: result.count };
  }

  async updateBookingStatus(
    bookingId: string,
    status: string,
    notes?: string,
    actor?: { sub?: string; userType?: string },
  ) {
    const validStatuses = [
      'REQUESTED',
      'ACCEPTED',
      'CONFIRMED',
      'IN_PROGRESS',
      'COMPLETED',
      'CANCELLED',
      'DISPUTED',
    ];
    if (!validStatuses.includes(status)) {
      throw new BadRequestException(`Invalid booking status: ${status}`);
    }

    const existing = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        listing: { include: { lister: true } },
      },
    });
    if (!existing) {
      throw new NotFoundException('Booking not found');
    }

    if (actor) {
      const isStaff = ['SUPER_ADMIN', 'AGENT'].includes(actor.userType || '');
      const isListerOwner = existing.listing?.lister?.userId === actor.sub;
      const isCustomer = existing.customerId === actor.sub;

      if (!isStaff && !isListerOwner) {
        if (!isCustomer || !['CANCELLED', 'DISPUTED'].includes(status)) {
          throw new ForbiddenException('You are not authorized to update this booking status.');
        }
      }
    }

    const booking = await this.prisma.booking.update({
      where: { id: bookingId },
      data: {
        status,
        cancellationReason: status === 'CANCELLED' && notes ? notes : existing.cancellationReason,
        confirmedAt: status === 'CONFIRMED' ? new Date() : existing.confirmedAt,
      },
      include: {
        listing: true,
        customer: { select: SAFE_USER_SELECT },
      },
    });

    const sanitized = sanitizeRecordUsers(booking) as any;
    const isStaffOrOwner = Boolean(
      actor &&
        (['SUPER_ADMIN', 'AGENT'].includes(actor.userType || '') ||
          existing.listing?.lister?.userId === actor.sub),
    );
    if (!isStaffOrOwner && sanitized?.listing) {
      sanitized.listing = sanitizeListingForPublic(sanitized.listing, false);
    }

    return {
      success: true,
      data: sanitized,
      message: `Booking marked as ${status}`,
    };
  }
}
