import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BookingService } from './booking.service.js';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';

describe('BookingService', () => {
  let service: BookingService;
  let mockPrisma: any;

  beforeEach(() => {
    mockPrisma = {
      vehicleListing: {
        findUnique: vi.fn(),
        update: vi.fn(),
      },
      driverProfile: {
        findUnique: vi.fn(),
      },
      booking: {
        findFirst: vi.fn(),
        findUnique: vi.fn(),
        create: vi.fn(),
        findMany: vi.fn(),
        update: vi.fn(),
        updateMany: vi.fn(),
      },
      user: {
        findFirst: vi.fn(),
        findUnique: vi.fn(),
        create: vi.fn(),
      },
      lead: {
        create: vi.fn(),
      },
    };
    service = new BookingService(mockPrisma);
  });

  it('should throw NotFoundException if listing does not exist', async () => {
    mockPrisma.vehicleListing.findUnique.mockResolvedValue(null);

    await expect(
      service.createBooking({
        userId: 'user-1',
        listingId: 'non-existent',
        startDate: '2026-11-10',
        endDate: '2026-11-12',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('should throw BadRequestException if end date is before start date', async () => {
    mockPrisma.vehicleListing.findUnique.mockResolvedValue({ id: 'lst-1', dailyRate: 5000 });

    await expect(
      service.createBooking({
        userId: 'user-1',
        listingId: 'lst-1',
        startDate: '2026-11-15',
        endDate: '2026-11-10',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should throw BadRequestException if overlapping confirmed booking exists', async () => {
    mockPrisma.vehicleListing.findUnique.mockResolvedValue({ id: 'lst-1', dailyRate: 5000 });
    mockPrisma.booking.findFirst.mockResolvedValue({ id: 'existing-confirmed-booking' });

    await expect(
      service.createBooking({
        userId: 'user-1',
        listingId: 'lst-1',
        startDate: '2026-11-10',
        endDate: '2026-11-14',
      }),
    ).rejects.toThrow(/already booked and confirmed/);
  });

  it('should successfully create booking request with driver fee calculation', async () => {
    mockPrisma.vehicleListing.findUnique.mockResolvedValue({
      id: 'lst-1',
      dailyRate: 10000,
      driverDailyCharge: 2500,
      driverMandatory: false,
      currencyCode: 'PKR',
      city: 'Lahore',
    });
    mockPrisma.booking.findFirst.mockResolvedValue(null);
    mockPrisma.booking.create.mockImplementation((args: any) => ({
      id: 'bk-new',
      ...args.data,
    }));

    const result = await service.createBooking({
      userId: 'user-1',
      listingId: 'lst-1',
      startDate: '2026-11-10T00:00:00.000Z',
      endDate: '2026-11-12T00:00:00.000Z',
      withDriver: true,
      pickupCity: 'Lahore',
    });

    expect(result.success).toBe(true);
    expect(result.data.totalDays).toBe(2);
    expect(result.data.dailyRate).toBe(10000);
    expect(result.data.driverCharge).toBe(5000); // 2 days * 2500
    expect(result.data.totalAmount).toBe(25000); // 20000 rental + 5000 driver
  });

  it('should reject invalid or NaN dates with BadRequestException', async () => {
    mockPrisma.vehicleListing.findUnique.mockResolvedValue({ id: 'lst-1', dailyRate: 5000 });

    await expect(
      service.createBooking({
        userId: 'user-1',
        listingId: 'lst-1',
        startDate: 'not-a-date',
        endDate: '2026-11-12',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should allow same-day bookings with 1 day charge', async () => {
    mockPrisma.vehicleListing.findUnique.mockResolvedValue({
      id: 'lst-1',
      dailyRate: 7500,
      driverMandatory: false,
      currencyCode: 'PKR',
      city: 'Karachi',
    });
    mockPrisma.booking.findFirst.mockResolvedValue(null);
    mockPrisma.booking.create.mockImplementation((args: any) => ({
      id: 'bk-same-day',
      ...args.data,
    }));

    const result = await service.createBooking({
      userId: 'user-1',
      listingId: 'lst-1',
      startDate: '2026-11-10T00:00:00.000Z',
      endDate: '2026-11-10T00:00:00.000Z',
    });

    expect(result.success).toBe(true);
    expect(result.data.totalDays).toBe(1);
    expect(result.data.totalAmount).toBe(7500);
  });

  it('should calculate PICK_AND_DROP monthly seat pricing and GOODS_TRANSPORT helper fees', async () => {
    mockPrisma.vehicleListing.findUnique.mockResolvedValue({
      id: 'lst-shuttle',
      serviceType: 'PICK_AND_DROP',
      dailyRate: 2000,
      monthlyRatePerSeat: 12000,
      currencyCode: 'PKR',
      city: 'Islamabad',
    });
    mockPrisma.booking.findFirst.mockResolvedValue(null);
    mockPrisma.booking.create.mockImplementation((args: any) => ({
      id: 'bk-shuttle',
      ...args.data,
    }));

    const shuttleRes = await service.createBooking({
      userId: 'user-1',
      listingId: 'lst-shuttle',
      serviceCategory: 'PICK_AND_DROP',
      seatsBooked: 2,
      startDate: '2026-11-01T00:00:00.000Z',
      endDate: '2026-12-01T00:00:00.000Z',
    });
    expect(shuttleRes.data.totalAmount).toBe(24000);

    mockPrisma.vehicleListing.findUnique.mockResolvedValue({
      id: 'lst-mover',
      serviceType: 'GOODS_TRANSPORT',
      dailyRate: 8000,
      helpersAvailable: true,
      helperRate: 1500,
      currencyCode: 'PKR',
      city: 'Lahore',
    });

    const moverRes = await service.createBooking({
      userId: 'user-1',
      listingId: 'lst-mover',
      serviceCategory: 'GOODS_TRANSPORT',
      includeHelpers: true,
      startDate: '2026-11-10T00:00:00.000Z',
      endDate: '2026-11-12T00:00:00.000Z',
    });
    expect(moverRes.data.totalAmount).toBe(19000); // (8000 * 2) + (1500 * 2)
  });

  it('should throw NotFoundException when driverId does not exist', async () => {
    mockPrisma.vehicleListing.findUnique.mockResolvedValue({ id: 'lst-1', dailyRate: 5000 });
    mockPrisma.driverProfile.findUnique.mockResolvedValue(null);

    await expect(
      service.createBooking({
        userId: 'user-1',
        listingId: 'lst-1',
        driverId: 'missing-driver',
        startDate: '2026-11-10',
        endDate: '2026-11-12',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('should handle updateBookingStatus 404, 403, DISPUTED, and cancellation notes', async () => {
    mockPrisma.booking.findUnique.mockResolvedValue(null);
    await expect(service.updateBookingStatus('missing-id', 'CONFIRMED')).rejects.toThrow(
      NotFoundException,
    );

    mockPrisma.booking.findUnique.mockResolvedValue({
      id: 'bk-1',
      customerId: 'cust-1',
      cancellationReason: null,
      confirmedAt: null,
      listing: { lister: { userId: 'lister-1' } },
    });

    await expect(
      service.updateBookingStatus('bk-1', 'CONFIRMED', undefined, {
        sub: 'cust-1',
        userType: 'CUSTOMER',
      }),
    ).rejects.toThrow(ForbiddenException);

    mockPrisma.booking.update.mockImplementation((args: any) => ({
      id: 'bk-1',
      ...args.data,
    }));

    const cancelled = await service.updateBookingStatus('bk-1', 'CANCELLED', 'Plan changed', {
      sub: 'cust-1',
      userType: 'CUSTOMER',
    });
    expect(cancelled.data.status).toBe('CANCELLED');
    expect(cancelled.data.cancellationReason).toBe('Plan changed');

    const disputed = await service.updateBookingStatus('bk-1', 'DISPUTED', undefined, {
      sub: 'cust-1',
      userType: 'CUSTOMER',
    });
    expect(disputed.data.status).toBe('DISPUTED');
  });

  it('should enforce verified phone ownership in associateGuestBookings', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({ phone: '+923001111111', deletedAt: null });

    await expect(service.associateGuestBookings('+923009999999', 'cust-1')).rejects.toThrow(
      ForbiddenException,
    );

    mockPrisma.user.findUnique.mockResolvedValue({ phone: null, deletedAt: null });
    await expect(service.associateGuestBookings(undefined, 'cust-1')).rejects.toThrow(
      ForbiddenException,
    );

    mockPrisma.user.findUnique.mockResolvedValue({ phone: '+923001111111', deletedAt: null });
    mockPrisma.booking.updateMany.mockResolvedValue({ count: 2 });
    const res = await service.associateGuestBookings('+92 300-1111111', 'cust-1');
    expect(res).toEqual({ count: 2 });
    expect(mockPrisma.booking.updateMany).toHaveBeenCalledWith({
      where: { customerPhone: '+923001111111', customerId: null },
      data: { customerId: 'cust-1', isGuest: false },
    });
  });

  it('should sanitize sensitive listing fields in getUserBookings', async () => {
    mockPrisma.booking.findMany.mockResolvedValue([
      {
        id: 'bk-1',
        listing: {
          id: 'lst-1',
          registrationNumber: 'LEA-999',
          engineNumber: 'ENG-111',
          chassisNumber: 'CHS-222',
          additionalSpecs: JSON.stringify({
            seats: 5,
            ownerCnic: '35202-1234567-1',
            cnicFrontUrl: 'https://private.example/cnic.jpg',
          }),
        },
      },
    ]);

    const res = await service.getUserBookings('cust-1');
    const listing = res.data[0].listing;
    expect(listing.registrationNumber).toBeUndefined();
    expect(listing.engineNumber).toBeUndefined();
    expect(listing.chassisNumber).toBeUndefined();
    expect(JSON.parse(listing.additionalSpecs).ownerCnic).toBeUndefined();
    expect(JSON.parse(listing.additionalSpecs).cnicFrontUrl).toBeUndefined();
    expect(JSON.parse(listing.additionalSpecs).seats).toBe(5);
  });
});
