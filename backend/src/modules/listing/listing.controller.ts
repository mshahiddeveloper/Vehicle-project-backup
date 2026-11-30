import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  UseGuards,
  Req,
  ForbiddenException,
} from '@nestjs/common';
import { ListingService } from './listing.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { OptionalJwtAuthGuard } from '../../common/guards/optional-jwt-auth.guard.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import {
  CreateDraftListingDto,
  CreatePublicListingDto,
  SearchListingsQueryDto,
} from './dto/listing.dto.js';

@Controller('listings')
export class ListingController {
  constructor(private readonly listingService: ListingService) {}

  @Get()
  async search(@Query() query: SearchListingsQueryDto) {
    return this.listingService.searchListings(query);
  }

  @Get('search')
  async searchExplicit(@Query() query: SearchListingsQueryDto) {
    return this.listingService.searchListings(query);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get(':id')
  async getDetails(@Param('id') id: string, @Req() req: any) {
    return this.listingService.getListingById(id, req.user);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INDIVIDUAL_LISTER', 'BUSINESS_LISTER', 'SUPER_ADMIN', 'AGENT')
  @Post()
  async createListing(@Req() req: any, @Body() body: CreatePublicListingDto) {
    return this.listingService.createPublicListing(body, req.user.sub, req.user.userType);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INDIVIDUAL_LISTER', 'BUSINESS_LISTER', 'SUPER_ADMIN', 'AGENT')
  @Post('draft')
  async createDraft(@CurrentUser('sub') userId: string, @Body() body: CreateDraftListingDto) {
    return this.listingService.createDraft(Object.assign({}, body, { userId }));
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INDIVIDUAL_LISTER', 'BUSINESS_LISTER', 'SUPER_ADMIN')
  @Post(':id/submit')
  async submitListing(@Param('id') id: string, @Req() req: any) {
    return this.listingService.submitListing(id, req.user.sub, req.user.userType);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INDIVIDUAL_LISTER', 'BUSINESS_LISTER', 'SUPER_ADMIN', 'AGENT')
  @Get('lister/my')
  async getMyListings(@CurrentUser('sub') userId: string) {
    return this.listingService.getListerListings(userId);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get('lister/:userId')
  async getListerListings(@Param('userId') userId: string, @Req() req: any) {
    if (
      req.user.sub !== userId &&
      !['SUPER_ADMIN', 'AGENT'].includes(req.user.userType)
    ) {
      throw new ForbiddenException('You are not authorized to access another lister’s listings.');
    }
    return this.listingService.getListerListings(userId);
  }
}
