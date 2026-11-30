import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { BookingService } from './booking.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { OptionalJwtAuthGuard } from '../../common/guards/optional-jwt-auth.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import {
  AssociateGuestBookingsDto,
  CreateBookingDto,
  CreateLeadDto,
  UpdateBookingStatusDto,
} from './dto/booking.dto.js';

@Controller()
export class BookingController {
  constructor(private readonly bookingService: BookingService) {}

  @Throttle({ default: { ttl: 60000, limit: 30 } })
  @UseGuards(OptionalJwtAuthGuard)
  @Post('leads')
  async generateLead(@Req() req: any, @Body() body: CreateLeadDto) {
    return this.bookingService.generateLead(
      Object.assign({}, body, { customerId: req.user?.sub }),
    );
  }

  @UseGuards(JwtAuthGuard)
  @Post('bookings')
  async createBooking(@CurrentUser('sub') userId: string, @Body() body: CreateBookingDto) {
    return this.bookingService.createBooking(Object.assign({}, body, { userId }));
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('SUPER_ADMIN', 'AGENT')
  @Get('bookings/search')
  async searchBookings(@Query('q') query?: string, @Query('phone') phone?: string) {
    return this.bookingService.searchBookings(query || phone || '');
  }

  @UseGuards(JwtAuthGuard)
  @Post('bookings/associate-guest')
  async associateGuest(
    @CurrentUser('sub') customerId: string,
    @Body() body: AssociateGuestBookingsDto,
  ) {
    return this.bookingService.associateGuestBookings(body?.phone, customerId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('bookings/my')
  async getMyBookings(@CurrentUser('sub') userId: string) {
    return this.bookingService.getUserBookings(userId);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INDIVIDUAL_LISTER', 'BUSINESS_LISTER', 'SUPER_ADMIN', 'AGENT')
  @Get('bookings/lister')
  async getListerBookings(@CurrentUser('sub') userId: string) {
    return this.bookingService.getListerBookings(userId);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('bookings/:id/status')
  async updateStatus(
    @Param('id') id: string,
    @Body() body: UpdateBookingStatusDto,
    @Req() req: any,
  ) {
    return this.bookingService.updateBookingStatus(id, body.status, body.notes, req.user);
  }
}
