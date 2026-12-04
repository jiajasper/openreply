import { buildInitialCampaignLinks } from "@/lib/campaigns/links";
import { generateReportShareSlug } from "@/lib/reports/share";
import type { CreateAutomationInput, UpdateAutomationInput } from "./validation";

export function buildCampaignCreateData(data: CreateAutomationInput, workspaceId: string, instagramAccountId: string) {
  const linkCreates = buildInitialCampaignLinks({
    workspaceId,
    primaryUrl: data.trackedDestinationUrl,
    secondaryUrl: data.secondaryDestinationUrl,
    secondaryLabel: data.secondaryButtonLabel,
  });

  const { pendingNextReel, matchAnyPost, matchAnyWord, openingDmEnabled } =
    data;
  // A post is only stored for the "specific post" trigger.
  const isSpecificPost = !pendingNextReel && !matchAnyPost;
  const publicReplyList = (
    data.publicReplyMessages.length > 0
      ? data.publicReplyMessages
      : data.publicReplyMessage
        ? [data.publicReplyMessage]
        : []
  )
    .map((m) => m.trim())
    .filter(Boolean);

  return {
    name: data.name,
    goal: data.goal,
    // A next-reel campaign has no post yet; the cron binds it once a reel is posted.
    postId: isSpecificPost ? data.postId : null,
    postUrl: isSpecificPost ? data.postUrl : null,
    pendingNextReel,
    matchAnyPost,
    keywords: matchAnyWord ? [] : data.keywords,
    matchAnyWord,
    dmTriggerEnabled: data.dmTriggerEnabled,
    dmMessage: data.dmMessage,
    openingDmEnabled,
    openingDmMessage: openingDmEnabled
      ? data.openingDmMessage || null
      : null,
    openingDmButtonLabel: openingDmEnabled
      ? data.openingDmButtonLabel || null
      : null,
    linkButtonLabel: data.linkButtonLabel || null,
    requireFollow: data.requireFollow,
    followPromptMessage: data.requireFollow
      ? data.followPromptMessage || null
      : null,
    followPromptButtonLabel: data.requireFollow
      ? data.followPromptButtonLabel || null
      : null,
    followUpEnabled: data.followUpEnabled,
    followUpMessage: data.followUpEnabled
      ? data.followUpMessage || null
      : null,
    followUpDelayMinutes: data.followUpEnabled
      ? data.followUpDelayMinutes
      : 0,
    publicReplyEnabled: data.publicReplyEnabled,
    publicReplyMessages: data.publicReplyEnabled
      ? publicReplyList
      : [],
    publicReplyMessage: data.publicReplyEnabled
      ? publicReplyList[0] ?? data.publicReplyMessage ?? null
      : null,
    isActive: data.isActive,
    wholeWordMatch: data.wholeWordMatch,
    workspaceId,
    instagramAccountId,
    reportShareSlug: generateReportShareSlug(),
    ...(linkCreates.length > 0
      ? { trackedLinks: { create: linkCreates } }
      : {}),
  };
}

export function normalizeCampaignUpdate(data: UpdateAutomationInput) {
  const { trackedDestinationUrl, secondaryDestinationUrl, secondaryButtonLabel, ...automationData } = data;
  // Keep dependent fields consistent: any-word clears keywords; a disabled
  // opening DM clears its message and button.
  if (automationData.matchAnyWord === true) automationData.keywords = [];
  if (automationData.openingDmEnabled === false) {
    automationData.openingDmMessage = null;
    automationData.openingDmButtonLabel = null;
  }
  if (automationData.requireFollow === false) {
    automationData.followPromptMessage = null;
    automationData.followPromptButtonLabel = null;
  }
  if (automationData.followUpEnabled === false) {
    automationData.followUpMessage = null;
    automationData.followUpDelayMinutes = 0;
  }
  // Any-post / next-reel campaigns carry no specific post.
  if (automationData.matchAnyPost === true || automationData.pendingNextReel === true) {
    automationData.postId = null;
    automationData.postUrl = null;
  }
  // Keep the public-reply variations list and the legacy single field in sync.
  if (automationData.publicReplyMessages === undefined && automationData.publicReplyMessage !== undefined) {
    automationData.publicReplyMessages = automationData.publicReplyMessage ? [automationData.publicReplyMessage] : [];
  }
  if (automationData.publicReplyMessages !== undefined) {
    const list = automationData.publicReplyMessages
      .map((m) => m.trim())
      .filter(Boolean);
    automationData.publicReplyMessages = list;
    automationData.publicReplyMessage = list[0] ?? null;
  }
  if (automationData.publicReplyEnabled === false) {
    automationData.publicReplyMessages = [];
    automationData.publicReplyMessage = null;
  }

  return { automationData, trackedDestinationUrl, secondaryDestinationUrl, secondaryButtonLabel };
}
