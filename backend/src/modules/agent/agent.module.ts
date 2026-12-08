import { Module } from '@nestjs/common';
import { AgentService } from './agent.service.js';
import { AgentController } from './agent.controller.js';
import { PartnerFollowUpService } from './partner-follow-up.service.js';

@Module({
  controllers: [AgentController],
  providers: [AgentService, PartnerFollowUpService],
  exports: [AgentService],
})
export class AgentModule {}

