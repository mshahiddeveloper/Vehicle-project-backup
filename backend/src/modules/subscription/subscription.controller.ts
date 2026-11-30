import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  Param,
  UseGuards,
  Req,
  ForbiddenException,
} from '@nestjs/common';
import { SubscriptionService } from './subscription.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { SelectPlanDto } from './dto/subscription.dto.js';

@Controller('subscriptions')
export class SubscriptionController {
  constructor(private readonly subscriptionService: SubscriptionService) {}

  @Get('plans')
  async getPlans(
    @Query('countryCode') countryCode?: string,
    @Query('targetType') targetType?: string,
  ) {
    return this.subscriptionService.getPlans(countryCode, targetType);
  }

  @UseGuards(JwtAuthGuard)
  @Post('select')
  async selectPlan(@CurrentUser('sub') userId: string, @Body() body: SelectPlanDto) {
    return this.subscriptionService.selectPlan(userId, body.planId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('my')
  async getMySubscription(@CurrentUser('sub') userId: string) {
    return this.subscriptionService.getUserSubscription(userId);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get('user/:userId')
  async getUserSubscription(@Param('userId') userId: string, @Req() req: any) {
    if (
      req.user.sub !== userId &&
      !['SUPER_ADMIN', 'AGENT'].includes(req.user.userType)
    ) {
      throw new ForbiddenException('You are not authorized to view another user’s subscription.');
    }
    return this.subscriptionService.getUserSubscription(userId);
  }
}
