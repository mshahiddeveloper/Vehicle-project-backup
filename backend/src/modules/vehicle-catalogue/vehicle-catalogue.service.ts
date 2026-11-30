import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';

@Injectable()
export class VehicleCatalogueService {
  constructor(private prisma: PrismaService) {}

  private toSlug(value: string): string {
    return value
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  async getCategories() {
    const categories = await this.prisma.vehicleCategory.findMany({
      where: { isActive: true },
      include: {
        manufacturers: {
          include: { models: true },
        },
      },
      orderBy: { displayOrder: 'asc' },
    });
    return { success: true, data: categories };
  }

  async getManufacturers(categoryId?: string) {
    const where: any = { isActive: true };
    if (categoryId) where.categoryId = categoryId;
    const manufacturers = await this.prisma.vehicleManufacturer.findMany({
      where,
      include: { models: true },
      orderBy: { name: 'asc' },
    });
    return { success: true, data: manufacturers };
  }

  async getModels(manufacturerId?: string) {
    const where: any = { isActive: true };
    if (manufacturerId) where.manufacturerId = manufacturerId;
    const models = await this.prisma.vehicleModel.findMany({
      where,
      orderBy: { name: 'asc' },
    });
    return { success: true, data: models };
  }

  async createCategory(data: {
    name: string;
    slug?: string;
    description?: string;
    icon?: string;
    iconUrl?: string;
    displayOrder?: number;
  }) {
    const slug = data.slug ? this.toSlug(data.slug) : this.toSlug(data.name);
    const existing = await this.prisma.vehicleCategory.findFirst({
      where: { OR: [{ name: data.name }, { slug }] },
    });
    if (existing) {
      throw new ConflictException(`Category '${data.name}' or slug '${slug}' already exists.`);
    }

    const cat = await this.prisma.vehicleCategory.create({
      data: {
        name: data.name,
        slug,
        description: data.description || null,
        iconUrl: data.iconUrl || data.icon || null,
        displayOrder: data.displayOrder ?? 0,
      },
    });
    return { success: true, data: cat };
  }

  async createManufacturer(data: {
    name: string;
    categoryId: string;
    slug?: string;
    logoUrl?: string;
    displayOrder?: number;
  }) {
    const category = await this.prisma.vehicleCategory.findUnique({
      where: { id: data.categoryId },
    });
    if (!category) {
      throw new NotFoundException(`Vehicle category '${data.categoryId}' not found.`);
    }

    const slug = data.slug ? this.toSlug(data.slug) : this.toSlug(data.name);
    const existing = await this.prisma.vehicleManufacturer.findFirst({
      where: {
        categoryId: data.categoryId,
        OR: [{ name: data.name }, { slug }],
      },
    });
    if (existing) {
      throw new ConflictException(
        `Manufacturer '${data.name}' already exists in this category.`,
      );
    }

    const mfg = await this.prisma.vehicleManufacturer.create({
      data: {
        name: data.name,
        slug,
        categoryId: data.categoryId,
        logoUrl: data.logoUrl || null,
        displayOrder: data.displayOrder ?? 0,
      },
    });
    return { success: true, data: mfg };
  }

  async createModel(data: {
    name: string;
    manufacturerId: string;
    slug?: string;
  }) {
    const manufacturer = await this.prisma.vehicleManufacturer.findUnique({
      where: { id: data.manufacturerId },
    });
    if (!manufacturer) {
      throw new NotFoundException(`Vehicle manufacturer '${data.manufacturerId}' not found.`);
    }

    const slug = data.slug ? this.toSlug(data.slug) : this.toSlug(data.name);
    const existing = await this.prisma.vehicleModel.findFirst({
      where: {
        manufacturerId: data.manufacturerId,
        OR: [{ name: data.name }, { slug }],
      },
    });
    if (existing) {
      throw new ConflictException(
        `Model '${data.name}' already exists for this manufacturer.`,
      );
    }

    const model = await this.prisma.vehicleModel.create({
      data: {
        name: data.name,
        slug,
        manufacturerId: data.manufacturerId,
      },
    });
    return { success: true, data: model };
  }
}
