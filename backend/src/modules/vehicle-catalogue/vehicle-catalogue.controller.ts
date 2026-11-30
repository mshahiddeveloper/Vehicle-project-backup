import { Controller, Get, Post, Body, Query, UseGuards } from '@nestjs/common';
import { VehicleCatalogueService } from './vehicle-catalogue.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import {
  CreateCategoryDto,
  CreateManufacturerDto,
  CreateModelDto,
} from './dto/vehicle-catalogue.dto.js';

@Controller('catalogue')
export class VehicleCatalogueController {
  constructor(private readonly catalogueService: VehicleCatalogueService) {}

  @Get('categories')
  async getCategories() {
    return this.catalogueService.getCategories();
  }

  @Get('manufacturers')
  async getManufacturers(@Query('categoryId') categoryId?: string) {
    return this.catalogueService.getManufacturers(categoryId);
  }

  @Get('models')
  async getModels(@Query('manufacturerId') manufacturerId?: string) {
    return this.catalogueService.getModels(manufacturerId);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('SUPER_ADMIN', 'AGENT')
  @Post('categories')
  async createCategory(@Body() body: CreateCategoryDto) {
    return this.catalogueService.createCategory(body);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('SUPER_ADMIN', 'AGENT')
  @Post('manufacturers')
  async createManufacturer(@Body() body: CreateManufacturerDto) {
    return this.catalogueService.createManufacturer(body);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('SUPER_ADMIN', 'AGENT')
  @Post('models')
  async createModel(@Body() body: CreateModelDto) {
    return this.catalogueService.createModel(body);
  }
}
