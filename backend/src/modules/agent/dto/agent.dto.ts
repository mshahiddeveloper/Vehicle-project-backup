import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { NoHtmlTags } from '../../../common/validators/no-html.validator.js';

export class RejectReasonDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  @NoHtmlTags()
  reason!: string;

  @IsOptional()
  @IsString()
  agentId?: string;
}

export class AgentOptionalActionDto {
  @IsOptional()
  @IsString()
  agentId?: string;
}
