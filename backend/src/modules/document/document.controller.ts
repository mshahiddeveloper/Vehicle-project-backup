import { Controller, Post, Body, UseGuards } from '@nestjs/common';
import { DocumentService } from './document.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import {
  FileUploadPayload,
  PerformOcrDto,
  UploadVehicleImagesDto,
} from './dto/document.dto.js';

@UseGuards(JwtAuthGuard)
@Controller('documents')
export class DocumentController {
  constructor(private readonly documentService: DocumentService) {}

  @Post('upload')
  async uploadFile(
    @Body() payload: FileUploadPayload,
    @CurrentUser('sub') userId: string,
  ) {
    return this.documentService.uploadFile(userId, payload);
  }

  @Post('upload-vehicle-images')
  async uploadVehicleImages(
    @Body() body: UploadVehicleImagesDto,
    @CurrentUser('sub') userId: string,
  ) {
    return this.documentService.uploadVehicleImages(userId, body.images);
  }

  @Post('ocr')
  async performOcr(
    @Body() body: PerformOcrDto,
    @CurrentUser('sub') userId: string,
  ) {
    return this.documentService.performOcr(userId, body.documentType, body.fileUrl);
  }
}
