import { IsDateString, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { NoHtmlTags } from '../../../common/validators/no-html.validator.js';

export const FOLLOW_UP_STATUSES = ['NEW', 'CONTACTED', 'CONVERTED', 'CLOSED'] as const;

export class ListPartnerFollowUpsDto {
  @IsOptional()
  @IsIn(FOLLOW_UP_STATUSES)
  status?: (typeof FOLLOW_UP_STATUSES)[number];

  @IsOptional()
  @IsUUID()
  agentId?: string;

  @IsOptional()
  @IsIn(['ALL', 'UNASSIGNED', 'UNSUBSCRIBED'])
  view?: 'ALL' | 'UNASSIGNED' | 'UNSUBSCRIBED';
}

export class AssignPartnerDto {
  @IsOptional()
  @IsUUID()
  agentId?: string;
}

export class UpdatePartnerFollowUpDto {
  @IsOptional()
  @IsIn(FOLLOW_UP_STATUSES)
  status?: (typeof FOLLOW_UP_STATUSES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @NoHtmlTags()
  notes?: string;

  @IsOptional()
  @IsDateString()
  followUpDate?: string;
}
