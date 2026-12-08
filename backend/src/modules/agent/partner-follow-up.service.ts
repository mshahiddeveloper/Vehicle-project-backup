import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import {
  AssignPartnerDto,
  ListPartnerFollowUpsDto,
  UpdatePartnerFollowUpDto,
} from './dto/partner-follow-up.dto.js';

const PARTNER_TYPES = ['INDIVIDUAL_LISTER', 'BUSINESS_LISTER', 'DRIVER'];
const HOUR_MS = 60 * 60 * 1000;

@Injectable()
export class PartnerFollowUpService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListPartnerFollowUpsDto) {
    const now = new Date();
    const partners = await this.prisma.user.findMany({
      where: { userType: { in: PARTNER_TYPES }, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        phone: true,
        email: true,
        userType: true,
        accountStatus: true,
        createdAt: true,
        listerProfile: {
          select: { displayName: true, businessName: true, city: true, providerSubtype: true, firstName: true, lastName: true },
        },
        driverProfile: { select: { displayName: true, city: true, firstName: true, lastName: true } },
        subscriptions: {
          where: { status: 'ACTIVE', expiresAt: { gt: now } },
          select: { id: true, expiresAt: true },
          take: 1,
        },
        partnerFollowUp: {
          select: {
            status: true,
            notes: true,
            followUpDate: true,
            assignedAt: true,
            contactedAt: true,
            assignedAgent: {
              select: { id: true, phone: true, agentProfile: { select: { firstName: true, lastName: true } } },
            },
          },
        },
      },
    });

    const items = partners.map((p) => {
      const subscribed = p.subscriptions.length > 0;
      const fu = p.partnerFollowUp;
      const status = fu?.status ?? 'NEW';
      const ageHours = Math.floor((now.getTime() - p.createdAt.getTime()) / HOUR_MS);
      const open = status === 'NEW' || status === 'CONTACTED';
      let sla: 'OK' | 'WARNING_24H' | 'OVERDUE_48H' = 'OK';
      if (!subscribed && open) {
        if (ageHours >= 48) sla = 'OVERDUE_48H';
        else if (ageHours >= 24) sla = 'WARNING_24H';
      }
      const agentName = fu?.assignedAgent
        ? fu.assignedAgent.agentProfile
          ? `${fu.assignedAgent.agentProfile.firstName} ${fu.assignedAgent.agentProfile.lastName}`.trim()
          : fu.assignedAgent.phone
        : null;
      const profile = p.listerProfile ?? p.driverProfile;
      return {
        userId: p.id,
        phone: p.phone,
        email: p.email,
        userType: p.userType,
        accountStatus: p.accountStatus,
        registeredAt: p.createdAt,
        displayName: profile?.displayName ?? (profile ? `${profile.firstName} ${profile.lastName}`.trim() : p.phone),
        businessName: p.listerProfile?.businessName ?? null,
        city: profile?.city ?? null,
        providerSubtype: p.listerProfile?.providerSubtype ?? null,
        subscribed,
        ageHours,
        sla,
        followUp: {
          status,
          notes: fu?.notes ?? null,
          followUpDate: fu?.followUpDate ?? null,
          assignedAt: fu?.assignedAt ?? null,
          contactedAt: fu?.contactedAt ?? null,
          assignedAgentId: fu?.assignedAgent?.id ?? null,
          assignedAgentName: agentName,
        },
      };
    });

    const view = query.view ?? 'ALL';
    return items.filter((item) => {
      if (view === 'UNSUBSCRIBED' && item.subscribed) return false;
      if (view === 'UNASSIGNED' && item.followUp.assignedAgentId) return false;
      if (query.status && item.followUp.status !== query.status) return false;
      if (query.agentId && item.followUp.assignedAgentId !== query.agentId) return false;
      return true;
    });
  }

  async assign(userId: string, dto: AssignPartnerDto, actorId: string, actorRole: string) {
    const agentId = dto.agentId ?? actorId;
    if (actorRole === 'AGENT' && agentId !== actorId) {
      throw new ForbiddenException('Agents can only assign partners to themselves.');
    }

    const agent = await this.prisma.user.findFirst({
      where: { id: agentId, userType: { in: ['AGENT', 'SUPER_ADMIN'] }, deletedAt: null },
      select: { id: true },
    });
    if (!agent) throw new BadRequestException('Selected agent was not found.');

    await this.requirePartner(userId);

    return this.prisma.partnerFollowUp.upsert({
      where: { userId },
      create: { userId, assignedAgentId: agentId, assignedAt: new Date() },
      update: { assignedAgentId: agentId, assignedAt: new Date() },
    });
  }

  async update(userId: string, dto: UpdatePartnerFollowUpDto, actorId: string, actorRole: string) {
    await this.requirePartner(userId);

    const existing = await this.prisma.partnerFollowUp.findUnique({ where: { userId } });
    if (actorRole === 'AGENT' && existing?.assignedAgentId !== actorId) {
      throw new ForbiddenException('This partner is not assigned to you.');
    }

    const status = dto.status;
    return this.prisma.partnerFollowUp.upsert({
      where: { userId },
      create: {
        userId,
        status: status ?? 'NEW',
        notes: dto.notes,
        followUpDate: dto.followUpDate ? new Date(dto.followUpDate) : undefined,
        contactedAt: status === 'CONTACTED' ? new Date() : undefined,
      },
      update: {
        ...(status ? { status } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        ...(dto.followUpDate !== undefined ? { followUpDate: new Date(dto.followUpDate) } : {}),
        ...(status === 'CONTACTED' && !existing?.contactedAt ? { contactedAt: new Date() } : {}),
      },
    });
  }

  private async requirePartner(userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, userType: { in: PARTNER_TYPES }, deletedAt: null },
      select: { id: true },
    });
    if (!user) throw new NotFoundException('Partner not found.');
  }
}
