import { Controller, Get, Post, Body, Param, Query, UseGuards, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AnalyticsService } from './analytics.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { TrackAnalyticsDto } from './dto/analytics.dto.js';

@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Throttle({ default: { ttl: 60000, limit: 60 } })
  @Post('track')
  async track(@Body() body: TrackAnalyticsDto) {
    return this.analyticsService.trackEvent(body);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get('lister/:id')
  async getListerStats(
    @Param('id') id: string,
    @Req() req: any,
    @Query('days') days?: string,
  ) {
    return this.analyticsService.getListerStats(
      id,
      days !== undefined ? Number(days) : 30,
      req.user,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get('listing/:id')
  async getListingStats(@Param('id') id: string, @Req() req: any) {
    return this.analyticsService.getListingStats(id, req.user);
  }
}
