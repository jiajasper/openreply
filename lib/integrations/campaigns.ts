import { prisma } from "@/lib/db/client";
import { TRACKED_LINK_ORDER } from "@/lib/tracking/link-order";
import { ApiError } from "./http";
import { requireScope, type ServiceContext } from "./auth";
import type { Prisma } from "@/app/generated/prisma/client";
import { buildCampaignCreateData, normalizeCampaignUpdate } from "@/lib/campaigns/mutations";
import { syncCampaignLinks } from "@/lib/campaigns/links";
import { campaignIdSchema, createCampaignSchema, parseCampaignArgs, updateCampaignSchema, validateCampaignSettings } from "./campaign-schemas";

const summarySelect = {
  id: true, name: true, goal: true, instagramAccountId: true, isActive: true,
  postId: true, postUrl: true, pendingNextReel: true, matchAnyPost: true,
  keywords: true, matchAnyWord: true, dmMessage: true, createdAt: true, updatedAt: true,
} as const;

export async function listCampaigns(context: ServiceContext) {
  requireScope(context, "campaigns:read");
  return prisma.automation.findMany({
    where: { workspaceId: context.workspaceId }, select: summarySelect,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 100,
  });
}

export async function getCampaign(context: ServiceContext, id: string) {
  requireScope(context, "campaigns:read");
  return readCampaign(prisma, context.workspaceId, id);
}

async function readCampaign(db: Pick<Prisma.TransactionClient, "automation">, workspaceId: string, id: string) {
  const campaign = await db.automation.findFirst({
    where: { id, workspaceId },
    select: {
      ...summarySelect, wholeWordMatch: true, dmTriggerEnabled: true,
      openingDmEnabled: true, openingDmMessage: true, openingDmButtonLabel: true,
      linkButtonLabel: true, requireFollow: true, followPromptMessage: true,
      followPromptButtonLabel: true, followUpEnabled: true, followUpMessage: true,
      followUpDelayMinutes: true, publicReplyEnabled: true, publicReplyMessage: true,
      publicReplyMessages: true,
      trackedLinks: {
        where: { workspaceId }, orderBy: TRACKED_LINK_ORDER,
        select: { destinationUrl: true, label: true, position: true },
      },
    },
  });
  if (!campaign) throw new ApiError("Campaign not found", 404);
  const [primary, secondary] = campaign.trackedLinks;
  return {
    ...campaign, trackedDestinationUrl: primary?.destinationUrl ?? null,
    secondaryDestinationUrl: secondary?.destinationUrl ?? null,
    secondaryButtonLabel: secondary?.label ?? null,
  };
}

export async function listInstagramAccounts(context: ServiceContext) {
  requireScope(context, "campaigns:read");
  return prisma.instagramAccount.findMany({
    where: { workspaceId: context.workspaceId },
    select: { id: true, username: true, name: true },
    orderBy: [{ connectedAt: "desc" }, { id: "asc" }],
    take: 100,
  });
}

export async function createCampaign(context: ServiceContext, args: unknown) {
  requireScope(context, "campaigns:write");
  const input = parseCampaignArgs(createCampaignSchema, args);
  const data = validateCampaignSettings({ ...input, isActive: false });
  return prisma.$transaction(async tx => {
    const account = await tx.instagramAccount.findFirst({
      where: { workspaceId: context.workspaceId, ...(data.instagramAccountId && data.instagramAccountId !== "all" ? { id: data.instagramAccountId } : {}) },
      orderBy: { connectedAt: "desc" },
      select: { id: true },
    });
    if (!account) throw new ApiError("Instagram account not found in this workspace; connect an account before creating campaigns", 404);
    const campaign = await tx.automation.create({
      data: buildCampaignCreateData(data, context.workspaceId, account.id),
      select: { id: true },
    });
    return readCampaign(tx, context.workspaceId, campaign.id);
  });
}

/** Lock the row before reading/merging a patch so concurrent edits serialize. */
async function lockCampaign(tx: Prisma.TransactionClient, workspaceId: string, id: string) {
  try {
    // The timestamp update acquires a row lock through Prisma, including in
    // schema-isolated test databases. Validation failures roll it back.
    return await tx.automation.update({ where: { id, workspaceId }, data: { updatedAt: new Date() } });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2025") throw new ApiError("Campaign not found", 404);
    throw error;
  }
}

async function requireAccount(tx: Prisma.TransactionClient, workspaceId: string, id: string) {
  const account = await tx.instagramAccount.findFirst({ where: { id, workspaceId }, select: { id: true } });
  if (!account) throw new ApiError("Instagram account not found in this workspace", 404);
}

export async function updateCampaign(context: ServiceContext, args: unknown) {
  requireScope(context, "campaigns:write");
  const { id, changes } = parseCampaignArgs(updateCampaignSchema, args);
  return prisma.$transaction(async tx => {
    const existing = await lockCampaign(tx, context.workspaceId, id);
    const { automationData, trackedDestinationUrl, secondaryDestinationUrl, secondaryButtonLabel } = normalizeCampaignUpdate(changes);
    validateCampaignSettings({ ...existing, ...automationData });
    await requireAccount(tx, context.workspaceId, automationData.instagramAccountId ?? existing.instagramAccountId);
    let secondaryUrl = secondaryDestinationUrl;
    // The dashboard sends a secondary URL together with its label. MCP patches
    // can change the label alone, so fill in the current URL under the row lock.
    if (secondaryButtonLabel !== undefined && secondaryUrl == null) {
      const links = await tx.trackedLink.findMany({ where: { automationId: id, workspaceId: context.workspaceId }, orderBy: TRACKED_LINK_ORDER, select: { destinationUrl: true } });
      if (!links[1]) throw new ApiError("This campaign has no second link to rename");
      secondaryUrl = links[1].destinationUrl;
    }
    await tx.automation.update({ where: { id, workspaceId: context.workspaceId }, data: automationData });
    await syncCampaignLinks(tx, { workspaceId: context.workspaceId, automationId: id, primaryUrl: trackedDestinationUrl, secondaryUrl, secondaryLabel: secondaryButtonLabel });
    return readCampaign(tx, context.workspaceId, id);
  });
}

export async function setCampaignActive(context: ServiceContext, args: unknown, isActive: boolean) {
  requireScope(context, "campaigns:write");
  const { id } = parseCampaignArgs(campaignIdSchema, args);
  return prisma.$transaction(async tx => {
    const existing = await lockCampaign(tx, context.workspaceId, id);
    if (isActive) {
      validateCampaignSettings(existing);
      await requireAccount(tx, context.workspaceId, existing.instagramAccountId);
    }
    await tx.automation.update({ where: { id, workspaceId: context.workspaceId }, data: { isActive } });
    return readCampaign(tx, context.workspaceId, id);
  });
}

export async function getCampaignStats(context: ServiceContext, id: string) {
  await getCampaign(context, id);
  const [statuses, rawClicks] = await Promise.all([
    prisma.dmLog.groupBy({ by: ["status"], where: { workspaceId: context.workspaceId, automationId: id }, _count: { _all: true } }),
    prisma.linkClick.count({ where: { workspaceId: context.workspaceId, automationId: id } }),
  ]);
  return { campaignId: id, statuses, rawClicks, note: "Raw link requests include previews and repeated clicks; not unique recipients." };
}
