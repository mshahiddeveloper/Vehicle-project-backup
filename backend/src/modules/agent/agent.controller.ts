import { Controller, Get, Post, Param, Body, UseGuards } from '@nestjs/common';
import { AgentService } from './agent.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RejectReasonDto } from './dto/agent.dto.js';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('AGENT', 'SUPER_ADMIN')
@Controller('agent')
export class AgentController {
  constructor(private readonly agentService: AgentService) {}

  @Get('dashboard')
  async getDashboard() {
    return this.agentService.getDashboard();
  }

  @Get('pending-listings')
  async getPendingListings() {
    return this.agentService.getPendingListings();
  }

  @Post('listings/:id/approve')
  async approveListing(
    @Param('id') id: string,
    @CurrentUser('sub') agentId: string,
  ) {
    return this.agentService.approveListing(id, agentId);
  }

  @Post('listings/:id/reject')
  async rejectListing(
    @Param('id') id: string,
    @Body() body: RejectReasonDto,
    @CurrentUser('sub') agentId: string,
  ) {
    return this.agentService.rejectListing(id, body.reason, agentId);
  }

  @Get('pending-payments')
  async getPendingPayments() {
    return this.agentService.getPendingPayments();
  }

  @Post('payments/:id/approve')
  async approvePayment(
    @Param('id') id: string,
    @CurrentUser('sub') agentId: string,
  ) {
    return this.agentService.approvePayment(id, agentId);
  }

  @Post('payments/:id/reject')
  async rejectPayment(
    @Param('id') id: string,
    @Body() body: RejectReasonDto,
    @CurrentUser('sub') agentId: string,
  ) {
    return this.agentService.rejectPayment(id, body.reason, agentId);
  }

  @Get('pending-profiles')
  async getPendingProfiles() {
    return this.agentService.getPendingProfiles();
  }

  @Post('profiles/:id/verify')
  async verifyProfile(
    @Param('id') id: string,
    @CurrentUser('sub') agentId: string,
  ) {
    return this.agentService.verifyProfile(id, agentId);
  }
}
