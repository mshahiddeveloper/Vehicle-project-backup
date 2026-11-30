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
export class ListingService {
  constructor(private prisma: PrismaService) {}

  async searchListings(query: {
    category?: string;
    manufacturer?: string;
    city?: string;
    fuelType?: string;
    transmission?: string;
    driverAvailable?: string;
    minPrice?: string;
    maxPrice?: string;
    search?: string;
    page?: string;
    limit?: string;
    serviceType?: string;
    originCity?: string;
    destinationCity?: string;
  }) {
    const {
      category,
      manufacturer,
      city,
      fuelType,
      transmission,
      driverAvailable,
      minPrice,
      maxPrice,
      search,
      serviceType,
      originCity,
      destinationCity,
    } = query;

    const where: any = { status: 'LIVE', deletedAt: null };

    if (serviceType) where.serviceType = serviceType;
    if (originCity) where.originCity = { contains: originCity };
    if (destinationCity) where.destinationCity = { contains: destinationCity };
    if (city) where.city = { contains: city };
    if (category) where.categoryId = category;
    if (manufacturer) where.manufacturerId = manufacturer;
    if (fuelType) where.fuelType = fuelType;
    if (transmission) where.transmission = transmission;
    if (driverAvailable !== undefined && driverAvailable !== '') {
      where.driverAvailable = driverAvailable === 'true';
    }

    if (minPrice !== undefined || maxPrice !== undefined) {
      where.dailyRate = {};
      if (minPrice !== undefined && minPrice !== '') {
        const parsedMin = Number(minPrice);
        if (!Number.isFinite(parsedMin) || parsedMin < 0) {
          throw new BadRequestException('Invalid minPrice filter');
        }
        where.dailyRate.gte = parsedMin;
      }
      if (maxPrice !== undefined && maxPrice !== '') {
        const parsedMax = Number(maxPrice);
        if (!Number.isFinite(parsedMax) || parsedMax < 0) {
          throw new BadRequestException('Invalid maxPrice filter');
        }
        where.dailyRate.lte = parsedMax;
      }
    }

    if (search) {
      where.OR = [
        { description: { contains: search } },
        { city: { contains: search } },
        { colour: { contains: search } },
      ];
    }

    const rawPage = query.page ? Number(query.page) : 1;
    const rawLimit = query.limit ? Number(query.limit) : 20;
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const take =
      Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(Math.floor(rawLimit), 100) : 20;
    const skip = (page - 1) * take;

    const [total, listings] = await Promise.all([
      this.prisma.vehicleListing.count({ where }),
      this.prisma.vehicleListing.findMany({
        where,
        include: {
          category: true,
          manufacturer: true,
          model: true,
          images: { orderBy: { displayOrder: 'asc' } },
          lister: {
            include: { user: { select: SAFE_USER_SELECT } },
          },
        },
        orderBy: [{ isFeatured: 'desc' }, { createdAt: 'desc' }],
        skip,
        take,
      }),
    ]);

    return {
      success: true,
      data: listings.map((l) => sanitizeListingForPublic(l, false)),
      meta: {
        total,
        page,
        limit: take,
        totalPages: Math.ceil(total / take),
      },
    };
  }

  async getListingById(id: string, viewer?: { sub?: string; userType?: string }) {
    const listing = await this.prisma.vehicleListing.findUnique({
      where: { id },
      include: {
        category: true,
        manufacturer: true,
        model: true,
        images: { orderBy: { displayOrder: 'asc' } },
        lister: {
          include: {
            user: { select: SAFE_USER_SELECT },
          },
        },
      },
    });

    if (!listing || listing.deletedAt) {
      throw new NotFoundException('Vehicle listing not found');
    }

    const isOwnerOrStaff = Boolean(
      viewer &&
        (viewer.sub === listing.lister?.userId ||
          ['SUPER_ADMIN', 'AGENT'].includes(viewer.userType || '')),
    );

    if (listing.status !== 'LIVE' && !isOwnerOrStaff) {
      throw new NotFoundException('Vehicle listing not found');
    }

    if (listing.status === 'LIVE') {
      await this.prisma.vehicleListing.update({
        where: { id },
        data: { viewCount: { increment: 1 } },
      });
    }

    return {
      success: true,
      data: sanitizeListingForPublic(listing, isOwnerOrStaff),
    };
  }

  async createDraft(dto: {
    userId: string;
    categoryId: string;
    manufacturerId: string;
    modelId: string;
    productionYear: number;
    colour: string;
    registrationNumber: string;
    dailyRate: number;
    weeklyRate?: number;
    monthlyRate?: number;
    city: string;
    transmission?: string;
    fuelType?: string;
    driverAvailable?: boolean;
    driverMandatory?: boolean;
    description?: string;
    imageUrls?: string[];
    serviceType?: string;
    originCity?: string;
    destinationCity?: string;
    routeDetails?: string;
    morningPickupTime?: string;
    eveningDropTime?: string;
    pricePerSeat?: number;
    availableSeats?: number;
    monthlyRatePerSeat?: number;
    movingCapacityTons?: number;
    helpersAvailable?: boolean;
    helperRate?: number;
    serviceConfig?: string;
  }) {
    const user = await this.prisma.user.findUnique({ where: { id: dto.userId } });
    if (!user || user.deletedAt) {
      throw new NotFoundException('User not found');
    }

    const lister = await this.prisma.listerProfile.findUnique({
      where: { userId: dto.userId },
    });
    if (!lister) {
      throw new BadRequestException('User does not have a lister profile');
    }

    const [category, manufacturer, model] = await Promise.all([
      this.prisma.vehicleCategory.findUnique({ where: { id: dto.categoryId } }),
      this.prisma.vehicleManufacturer.findUnique({ where: { id: dto.manufacturerId } }),
      this.prisma.vehicleModel.findUnique({ where: { id: dto.modelId } }),
    ]);

    if (!category) throw new BadRequestException('Invalid categoryId');
    if (!manufacturer) throw new BadRequestException('Invalid manufacturerId');
    if (!model) throw new BadRequestException('Invalid modelId');

    const dailyRate = Number(dto.dailyRate);
    if (!Number.isFinite(dailyRate) || dailyRate < 0) {
      throw new BadRequestException('Invalid dailyRate');
    }

    const listingRef = `LST-${Date.now().toString().slice(-6)}-${randomBytes(3).toString('hex').toUpperCase()}`;

    const listing = await this.prisma.vehicleListing.create({
      data: {
        listingRef,
        listerId: lister.id,
        countryId: user.countryId,
        categoryId: dto.categoryId,
        manufacturerId: dto.manufacturerId,
        modelId: dto.modelId,
        productionYear: Number(dto.productionYear) || 2023,
        colour: dto.colour || 'White',
        registrationNumber: dto.registrationNumber || 'PENDING',
        dailyRate,
        weeklyRate: dto.weeklyRate !== undefined ? Number(dto.weeklyRate) : null,
        monthlyRate: dto.monthlyRate !== undefined ? Number(dto.monthlyRate) : null,
        city: dto.city || 'Lahore',
        transmission: dto.transmission || 'AUTOMATIC',
        fuelType: dto.fuelType || 'PETROL',
        driverAvailable: dto.driverAvailable !== undefined ? dto.driverAvailable : true,
        driverMandatory: dto.driverMandatory !== undefined ? dto.driverMandatory : false,
        currencyCode: 'PKR',
        description: dto.description || 'Verified vehicle listing on Marketplace',
        status: 'PENDING_PAYMENT',
        serviceType: dto.serviceType || 'CAR_RENTAL',
        originCity: dto.originCity || null,
        destinationCity: dto.destinationCity || null,
        routeDetails: dto.routeDetails || null,
        morningPickupTime: dto.morningPickupTime || null,
        eveningDropTime: dto.eveningDropTime || null,
        pricePerSeat: dto.pricePerSeat !== undefined ? Number(dto.pricePerSeat) : null,
        availableSeats: dto.availableSeats !== undefined ? Number(dto.availableSeats) : null,
        monthlyRatePerSeat:
          dto.monthlyRatePerSeat !== undefined ? Number(dto.monthlyRatePerSeat) : null,
        movingCapacityTons:
          dto.movingCapacityTons !== undefined ? Number(dto.movingCapacityTons) : null,
        helpersAvailable: dto.helpersAvailable !== undefined ? dto.helpersAvailable : false,
        helperRate: dto.helperRate !== undefined ? Number(dto.helperRate) : null,
        serviceConfig: dto.serviceConfig || null,
      },
    });

    if (dto.imageUrls && dto.imageUrls.length > 0) {
      for (let i = 0; i < dto.imageUrls.length; i++) {
        await this.prisma.listingImage.create({
          data: {
            listingId: listing.id,
            originalUrl: dto.imageUrls[i],
            isPrimary: i === 0,
            displayOrder: i,
          },
        });
      }
    } else {
      await this.prisma.listingImage.create({
        data: {
          listingId: listing.id,
          originalUrl:
            'https://images.unsplash.com/photo-1549399542-7e3f8b79c341?auto=format&fit=crop&w=800&q=80',
          isPrimary: true,
          displayOrder: 0,
        },
      });
    }

    return {
      success: true,
      data: listing,
      message: 'Vehicle draft created. Please ensure your subscription is active to submit for approval.',
    };
  }

  async submitListing(listingId: string, userId: string, userRole?: string) {
    const listing = await this.prisma.vehicleListing.findUnique({
      where: { id: listingId },
      include: { lister: true },
    });
    if (!listing || listing.deletedAt) throw new NotFoundException('Listing not found');

    if (listing.lister.userId !== userId && userRole !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Not authorized to modify this listing');
    }

    const now = new Date();
    const activeSubs = await this.prisma.subscription.findMany({
      where: { userId: listing.lister.userId, status: 'ACTIVE' },
      include: { plan: true },
      orderBy: { createdAt: 'desc' },
    });
    const activeSub = activeSubs.find((s) => !s.expiresAt || s.expiresAt > now);

    if (!activeSub) {
      return {
        success: false,
        requiresSubscription: true,
        message: 'An active non-expired subscription is required to submit and publish vehicle listings.',
      };
    }

    let maxAllowed = activeSub.plan.maxListings;
    if (listing.lister.operatingHours) {
      try {
        const parsed = JSON.parse(listing.lister.operatingHours);
        if (typeof parsed.customListingQuota === 'number' && parsed.customListingQuota >= 0) {
          maxAllowed = parsed.customListingQuota;
        }
      } catch {}
    }

    if (maxAllowed !== null && maxAllowed !== undefined) {
      const liveCount = await this.prisma.vehicleListing.count({
        where: {
          listerId: listing.listerId,
          status: { in: ['LIVE', 'PENDING_APPROVAL'] },
          deletedAt: null,
        },
      });
      if (liveCount >= maxAllowed) {
        throw new BadRequestException(
          `Your subscription plan (${activeSub.plan.name}) allows up to ${maxAllowed} listings. Limit reached.`,
        );
      }
    }

    const updated = await this.prisma.vehicleListing.update({
      where: { id: listingId },
      data: { status: 'PENDING_APPROVAL' },
    });

    return {
      success: true,
      data: updated,
      message: 'Listing submitted for Super Admin / Agent verification.',
    };
  }

  async getListerListings(userId: string) {
    const lister = await this.prisma.listerProfile.findUnique({
      where: { userId },
    });
    if (!lister) throw new NotFoundException('Lister profile not found');

    const listings = await this.prisma.vehicleListing.findMany({
      where: { listerId: lister.id, deletedAt: null },
      include: {
        category: true,
        manufacturer: true,
        model: true,
        images: true,
        bookings: { take: 5, orderBy: { createdAt: 'desc' } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return { success: true, data: sanitizeRecordUsers(listings) };
  }

  async createPublicListing(body: any, userId: string, userRole: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { listerProfile: true },
    });
    if (!user || user.deletedAt) {
      throw new NotFoundException('Authenticated user not found');
    }

    const isStaff = ['SUPER_ADMIN', 'AGENT'].includes(userRole);
    let listerProfile = user.listerProfile;

    if (!listerProfile) {
      if (!isStaff) {
        throw new BadRequestException('A lister profile is required to publish a vehicle listing.');
      }
      listerProfile = await this.prisma.listerProfile.create({
        data: {
          userId: user.id,
          firstName: body.listerName?.split(' ')[0] || 'Platform',
          lastName: body.listerName?.split(' ').slice(1).join(' ') || 'Host',
          businessName: body.businessName || 'Platform Fleet',
          city: body.city || 'Lahore',
          listerType:
            body.listerProfileType === 'BUSINESS' ? 'BUSINESS_LISTER' : 'INDIVIDUAL_LISTER',
          identityVerified: true,
          verificationStatus: 'VERIFIED',
        },
      });
    }

    const isDraft = Boolean(body.isDraft || body.status === 'DRAFT');

    // Enforce active subscription + quota for non-draft non-staff listings
    let nextStatus = isDraft ? 'DRAFT' : 'PENDING_APPROVAL';
    if (!isDraft && !isStaff) {
      const now = new Date();
      const subs = await this.prisma.subscription.findMany({
        where: { userId: user.id, status: 'ACTIVE' },
        include: { plan: true },
        orderBy: { createdAt: 'desc' },
      });
      const activeSub = subs.find((s) => !s.expiresAt || s.expiresAt > now);
      if (!activeSub) {
        nextStatus = 'PENDING_PAYMENT';
      } else {
        let maxAllowed = activeSub.plan.maxListings;
        if (listerProfile.operatingHours) {
          try {
            const parsed = JSON.parse(listerProfile.operatingHours);
            if (typeof parsed.customListingQuota === 'number' && parsed.customListingQuota >= 0) {
              maxAllowed = parsed.customListingQuota;
            }
          } catch {}
        }

        if (maxAllowed !== null && maxAllowed !== undefined) {
          const currentCount = await this.prisma.vehicleListing.count({
            where: {
              listerId: listerProfile.id,
              status: { in: ['LIVE', 'PENDING_APPROVAL'] },
              deletedAt: null,
            },
          });
          if (currentCount >= maxAllowed) {
            throw new BadRequestException(
              `Your subscription plan (${activeSub.plan.name}) allows up to ${maxAllowed} active/pending listings.`,
            );
          }
        }
      }
    } else if (!isDraft && isStaff && body.status === 'LIVE') {
      nextStatus = 'LIVE';
    }

    // Resolve category, manufacturer, model without hardcoded invalid IDs
    const category = body.categoryId
      ? await this.prisma.vehicleCategory.findUnique({ where: { id: body.categoryId } })
      : await this.prisma.vehicleCategory.findFirst({
          where: body.category ? { name: { contains: body.category } } : undefined,
        });
    if (!category) {
      throw new BadRequestException('Valid vehicle category is required.');
    }

    const manufacturer = body.manufacturerId
      ? await this.prisma.vehicleManufacturer.findUnique({ where: { id: body.manufacturerId } })
      : await this.prisma.vehicleManufacturer.findFirst({
          where: body.manufacturer ? { name: { contains: body.manufacturer } } : { categoryId: category.id },
        });
    if (!manufacturer) {
      throw new BadRequestException('Valid vehicle manufacturer is required.');
    }

    const model = body.modelId
      ? await this.prisma.vehicleModel.findUnique({ where: { id: body.modelId } })
      : await this.prisma.vehicleModel.findFirst({
          where: body.model
            ? { name: { contains: body.model }, manufacturerId: manufacturer.id }
            : { manufacturerId: manufacturer.id },
        });
    if (!model) {
      throw new BadRequestException('Valid vehicle model is required.');
    }

    const dailyRate = body.dailyRate !== undefined ? Number(body.dailyRate) : 8500;
    if (!Number.isFinite(dailyRate) || dailyRate < 0) {
      throw new BadRequestException('Invalid dailyRate');
    }

    const listingRef = `LST-${Date.now().toString().slice(-6)}-${randomBytes(3).toString('hex').toUpperCase()}`;

    const additionalSpecs = JSON.stringify({
      googleMapsUrl: body.googleMapsUrl || null,
      websiteUrl: body.websiteUrl || null,
      serviceTags: body.serviceTags || ['With Driver', 'Self-Drive'],
      fleetSize: body.fleetSize || '3-5 Cars',
      aboutBusiness: body.aboutBusiness || null,
      ownerCnic: body.ownerCnic || body.cnicNumber || null,
      ownerNameOnCard: body.ownerNameOnCard || body.listerName || null,
      authorityType: body.authorityType || 'REGISTERED_OWNER',
      authorityDocumentUrl: body.authorityDocumentUrl || null,
      smartCardUrl: body.smartCardUrl || null,
      cnicFrontUrl: body.cnicFrontUrl || null,
      cnicBackUrl: body.cnicBackUrl || null,
      secondaryPhone: body.secondaryPhone || null,
      seats: Number(body.seats) || 5,
      hasAc: body.hasAc !== undefined ? !!body.hasAc : true,
      driverOption:
        body.driverOption ||
        (body.driverMandatory ? 'WITH_DRIVER' : body.driverAvailable ? 'BOTH' : 'WITHOUT_DRIVER'),
    });

    const driverMandatory =
      body.driverOption === 'WITH_DRIVER'
        ? true
        : body.driverOption === 'WITHOUT_DRIVER'
          ? false
          : !!body.driverMandatory;
    const driverAvailable =
      body.driverOption === 'WITHOUT_DRIVER'
        ? false
        : body.driverAvailable !== undefined
          ? !!body.driverAvailable
          : true;

    const listing = await this.prisma.vehicleListing.create({
      data: {
        listingRef,
        listerId: listerProfile.id,
        countryId: user.countryId,
        categoryId: category.id,
        manufacturerId: manufacturer.id,
        modelId: model.id,
        productionYear: Number(body.productionYear) || 2024,
        colour: body.colour || 'White',
        registrationNumber: body.registrationNumber || `PENDING-${listingRef}`,
        engineNumber: body.engineNumber || null,
        chassisNumber: body.chassisNumber || null,
        city: body.city || 'Lahore',
        area: body.area || null,
        latitude: body.latitude !== undefined ? Number(body.latitude) : null,
        longitude: body.longitude !== undefined ? Number(body.longitude) : null,
        dailyRate,
        dailyRateWithDriver:
          body.dailyRateWithDriver !== undefined ? Number(body.dailyRateWithDriver) : null,
        weeklyRate: body.weeklyRate !== undefined ? Number(body.weeklyRate) : null,
        monthlyRate: body.monthlyRate !== undefined ? Number(body.monthlyRate) : null,
        driverMandatory,
        driverAvailable,
        transmission: body.transmission || 'AUTOMATIC',
        fuelType: body.fuelType || 'PETROL',
        description: body.description || body.aboutBusiness || null,
        serviceType: body.serviceType || 'CAR_RENTAL',
        originCity: body.originCity || null,
        destinationCity: body.destinationCity || null,
        routeDetails: body.routeDetails || null,
        morningPickupTime: body.morningPickupTime || null,
        eveningDropTime: body.eveningDropTime || null,
        pricePerSeat: body.pricePerSeat !== undefined ? Number(body.pricePerSeat) : null,
        availableSeats: body.seats
          ? Number(body.seats)
          : body.availableSeats
            ? Number(body.availableSeats)
            : 5,
        monthlyRatePerSeat:
          body.monthlyRatePerSeat !== undefined ? Number(body.monthlyRatePerSeat) : null,
        movingCapacityTons:
          body.movingCapacityTons !== undefined ? Number(body.movingCapacityTons) : null,
        helpersAvailable: !!body.helpersAvailable,
        helperRate: body.helperRate !== undefined ? Number(body.helperRate) : null,
        currencyCode: 'PKR',
        status: nextStatus,
        additionalSpecs,
      },
    });

    const rawImages = body.images || body.imageUrls || (body.imageUrl ? [body.imageUrl] : []);
    if (rawImages.length > 0) {
      for (let i = 0; i < rawImages.length; i++) {
        const item = rawImages[i];
        if (!item) continue;
        const url =
          typeof item === 'string'
            ? item
            : item.url || item.originalUrl;
        if (url) {
          await this.prisma.listingImage.create({
            data: {
              listingId: listing.id,
              originalUrl: url,
              isPrimary: i === 0,
              displayOrder: i,
            },
          });
        }
      }
    } else {
      await this.prisma.listingImage.create({
        data: {
          listingId: listing.id,
          originalUrl:
            'https://images.unsplash.com/photo-1621007947382-bb3c3994e3fb?auto=format&fit=crop&w=1200&q=80',
          isPrimary: true,
          displayOrder: 0,
        },
      });
    }

    return {
      success: true,
      data: listing,
      listingRef,
      message:
        nextStatus === 'LIVE'
          ? 'Vehicle listing published successfully.'
          : nextStatus === 'PENDING_PAYMENT'
            ? 'Vehicle listing saved. Activate a subscription to submit for review.'
            : nextStatus === 'DRAFT'
              ? 'Vehicle listing draft saved.'
              : 'Vehicle listing submitted for verification.',
    };
  }
}
