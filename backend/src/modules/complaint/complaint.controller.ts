import { Controller, Get, Post, Body, Param, UseGuards, Req } from '@nestjs/common';
import { ComplaintService } from './complaint.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { AddComplaintMessageDto, CreateComplaintDto } from './dto/complaint.dto.js';

@UseGuards(JwtAuthGuard)
@Controller('complaints')
export class ComplaintController {
  constructor(private readonly complaintService: ComplaintService) {}

  @Post()
  async createComplaint(
    @CurrentUser('sub') userId: string,
    @Body() body: CreateComplaintDto,
  ) {
    return this.complaintService.createComplaint(Object.assign({}, body, { userId }));
  }

  @Get('my')
  async getMyComplaints(@CurrentUser('sub') userId: string) {
    return this.complaintService.getUserComplaints(userId);
  }

  @Post(':id/message')
  async addMessage(
    @Param('id') id: string,
    @Req() req: any,
    @Body() body: AddComplaintMessageDto,
  ) {
    return this.complaintService.addMessage(id, req.user.sub, body.message, req.user.userType);
  }
}
