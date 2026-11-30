import { Controller, Get, Post, Param, Query, Body, UseGuards } from '@nestjs/common';
import { UserService } from './user.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ToggleDriverAvailabilityDto, ToggleSavedVehicleDto } from './dto/user.dto.js';

@Controller('users')
export class UserController {
  constructor(private readonly userService: UserService) {}

  @Get('drivers')
  async getDrivers(@Query('city') city?: string) {
    return this.userService.getDrivers(city);
  }

  @Get('drivers/:id')
  async getDriverById(@Param('id') id: string) {
    return this.userService.getDriverById(id);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('DRIVER', 'SUPER_ADMIN')
  @Post('drivers/toggle-availability')
  async toggleDriverAvailability(
    @CurrentUser('sub') userId: string,
    @Body() body: ToggleDriverAvailabilityDto,
  ) {
    return this.userService.toggleDriverAvailability(userId, body.isAvailable);
  }

  @UseGuards(JwtAuthGuard)
  @Post('saved-vehicles/toggle')
  async toggleSavedVehicle(
    @CurrentUser('sub') userId: string,
    @Body() body: ToggleSavedVehicleDto,
  ) {
    return this.userService.toggleSavedVehicle(userId, body.listingId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('saved-vehicles')
  async getSavedVehicles(@CurrentUser('sub') userId: string) {
    return this.userService.getSavedVehicles(userId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('customer/bookings')
  async getCustomerBookings(@CurrentUser('sub') userId: string) {
    return this.userService.getCustomerBookings(userId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('customer/leads')
  async getCustomerLeads(@CurrentUser('sub') userId: string) {
    return this.userService.getCustomerLeads(userId);
  }
}
