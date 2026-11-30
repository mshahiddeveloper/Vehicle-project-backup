import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  UseGuards,
  Req,
  ForbiddenException,
} from '@nestjs/common';
import { PaymentService } from './payment.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { SubmitPaymentProofDto } from './dto/payment.dto.js';

@Controller('payments')
export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  @Get('methods/:countryCode')
  async getMethods(@Param('countryCode') countryCode: string) {
    return this.paymentService.getMethods(countryCode);
  }

  @UseGuards(JwtAuthGuard)
  @Post('submit-proof')
  async submitProof(
    @CurrentUser('sub') userId: string,
    @Body() body: SubmitPaymentProofDto,
  ) {
    return this.paymentService.submitProof(Object.assign({}, body, { userId }));
  }

  @UseGuards(JwtAuthGuard)
  @Get('my')
  async getMyPayments(@CurrentUser('sub') userId: string) {
    return this.paymentService.getUserPayments(userId);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get('user/:userId')
  async getUserPayments(@Param('userId') userId: string, @Req() req: any) {
    if (
      req.user.sub !== userId &&
      !['SUPER_ADMIN', 'AGENT'].includes(req.user.userType)
    ) {
      throw new ForbiddenException('You are not authorized to view another user’s payments.');
    }
    return this.paymentService.getUserPayments(userId);
  }
}
