import { Controller, Get, Post, Body, Param, Query, UseGuards, Req } from '@nestjs/common';
import { ChatService } from './chat.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import {
  CreateConversationDto,
  MarkChatReadDto,
  SendChatMessageDto,
} from './dto/chat.dto.js';

@UseGuards(JwtAuthGuard)
@Controller('chat')
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Get('conversations')
  async getConversations(
    @Req() req: any,
    @Query('phone') phone?: string,
    @Query('userId') userId?: string,
  ) {
    return this.chatService.getConversations(req.user, phone, userId);
  }

  @Get('conversations/:id')
  async getConversationById(@Param('id') id: string, @Req() req: any) {
    return this.chatService.getConversationById(id, req.user);
  }

  @Post('conversations')
  async createOrOpen(@Req() req: any, @Body() body: CreateConversationDto) {
    return this.chatService.createOrOpenConversation(body, req.user);
  }

  @Post('conversations/:id/messages')
  async sendMessage(
    @Param('id') id: string,
    @Req() req: any,
    @Body() body: SendChatMessageDto,
  ) {
    return this.chatService.sendMessage(id, body, req.user);
  }

  @Post('conversations/:id/read')
  async markAsRead(
    @Param('id') id: string,
    @Req() req: any,
    @Body() body: MarkChatReadDto,
  ) {
    return this.chatService.markAsRead(id, body?.role || 'CUSTOMER', req.user);
  }
}
