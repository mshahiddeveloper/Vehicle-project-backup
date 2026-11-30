import { Controller, Get, Post, Patch, Body, Param, Query, UseGuards } from '@nestjs/common';
import { AdminService } from './admin.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import {
  AdjustListerQuotaDto,
  AdminActionDto,
  AdminUserActionDto,
  CreateAgentDto,
  ResetAgentPasswordDto,
  SaveLegalContentDto,
  SavePromotionalPopupDto,
  SaveSubscriptionPlanDto,
  SetAgentStatusDto,
  ToggleBooleanDto,
  ToggleListingStatusDto,
  ToggleModeDto,
  ToggleModuleDto,
  UpdateAgentPermissionsDto,
  UpdateCountryStatusDto,
} from './dto/admin.dto.js';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Post('platform/toggle-mode')
  async togglePlatformMode(
    @Body() body: ToggleModeDto,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.adminService.togglePlatformMode(body.mode, adminId);
  }

  @Post('platform/toggle-driver-portal')
  async toggleDriverPortal(
    @Body() body: ToggleBooleanDto,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.adminService.toggleDriverPortal(body.enabled, adminId);
  }

  @Patch('countries/:code/status')
  async updateCountryStatus(
    @Param('code') code: string,
    @Body() body: UpdateCountryStatusDto,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.adminService.updateCountryStatus(code, body.status, adminId);
  }

  @Get('pending-payments')
  async getPendingPayments() {
    return this.adminService.getPendingPayments();
  }

  @Post('payments/:id/action')
  async actionPayment(
    @Param('id') id: string,
    @Body() body: AdminActionDto,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.adminService.actionPayment(id, body.action, body.rejectionReason, adminId);
  }

  @Get('pending-listings')
  async getPendingListings() {
    return this.adminService.getPendingListings();
  }

  @Post('listings/:id/action')
  async actionListing(
    @Param('id') id: string,
    @Body() body: AdminActionDto,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.adminService.actionListing(id, body.action, body.rejectionReason, adminId);
  }

  @Get('pending-users')
  async getPendingUsers() {
    return this.adminService.getPendingUsers();
  }

  @Post('users/:id/action')
  async actionUser(
    @Param('id') id: string,
    @Body() body: AdminUserActionDto,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.adminService.actionUser(id, body.action, adminId);
  }

  @Get('audit-logs')
  async getAuditLogs(@Query('limit') limit?: string) {
    return this.adminService.getAuditLogs(limit !== undefined ? Number(limit) : 50);
  }

  @Get('settings/modules')
  async getModuleSwitches() {
    return this.adminService.getModuleSwitches();
  }

  @Post('settings/module-toggle')
  async toggleModule(
    @Body() body: ToggleModuleDto,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.adminService.toggleModule(body.moduleKey, body.enabled, adminId);
  }

  @Get('overview-full')
  async getFullAdminOverview() {
    return this.adminService.getFullAdminOverview();
  }

  @Post('listings/:id/status')
  async toggleListingStatus(
    @Param('id') id: string,
    @Body() body: ToggleListingStatusDto,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.adminService.toggleListingStatus(id, body.status, adminId);
  }

  @Get('agents')
  async getAgents() {
    return this.adminService.getAgents();
  }

  @Post('agents')
  async createAgent(
    @Body() body: CreateAgentDto,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.adminService.createAgent(body, adminId);
  }

  @Post('agents/:id/permissions')
  async updateAgentPermissions(
    @Param('id') id: string,
    @Body() body: UpdateAgentPermissionsDto,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.adminService.updateAgentPermissions(id, body.permissions, adminId);
  }

  @Patch('agents/:id/status')
  async setAgentStatus(
    @Param('id') id: string,
    @Body() body: SetAgentStatusDto,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.adminService.setAgentStatus(id, body.isActive, adminId);
  }

  @Post('agents/:id/reset-password')
  async resetAgentPassword(
    @Param('id') id: string,
    @Body() body: ResetAgentPasswordDto,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.adminService.resetAgentPassword(id, body.tempKey, adminId);
  }

  @Get('agents/:id/activity')
  async getAgentActivity(
    @Param('id') id: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.adminService.getAgentActivity(id, startDate, endDate);
  }

  @Post('listers/:id/quota')
  async adjustListerQuota(
    @Param('id') id: string,
    @Body() body: AdjustListerQuotaDto,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.adminService.adjustListerQuota(id, body.quota, adminId);
  }

  @Post('subscriptions/save-plan')
  async saveSubscriptionPlan(@Body() body: SaveSubscriptionPlanDto) {
    return this.adminService.saveSubscriptionPlan(body);
  }

  @Post('legal-content')
  async saveLegalContent(
    @Body() body: SaveLegalContentDto,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.adminService.saveLegalContent(body.type, body.content, adminId);
  }

  @Post('promotional-popup')
  async savePromotionalPopup(
    @Body() body: SavePromotionalPopupDto,
    @CurrentUser('sub') adminId: string,
  ) {
    return this.adminService.savePromotionalPopup(body, adminId);
  }
}
