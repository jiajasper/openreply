import { z } from "zod";
import { createAutomationBaseSchema, createAutomationSchema, updateAutomationSchema } from "@/lib/campaigns/validation";
import { ApiError } from "./http";

export const emptyArgsSchema = z.object({}).strict();
export const campaignIdSchema = z.object({ id: z.string().min(1).max(100) }).strict();

const httpUrl = z.string().url().refine(value => ["http:", "https:"].includes(new URL(value).protocol), "Use an HTTP or HTTPS URL");
const linkUrl = z.union([httpUrl, z.literal("")]).nullable().optional()
  .describe("HTTP(S) destination. Empty string removes this link; null or omission leaves an existing link unchanged.");
const sharedFields = {
  name: z.string().trim().min(1).max(100),
  dmMessage: z.string().min(1).max(1000),
  postUrl: httpUrl.nullable().optional(),
  trackedDestinationUrl: linkUrl,
  secondaryDestinationUrl: linkUrl,
};

export const createCampaignSchema = createAutomationBaseSchema
  .omit({ isActive: true })
  .extend(sharedFields)
  .strict()
  .describe("Create an inactive campaign. Choose a postId, matchAnyPost, or pendingNextReel, plus keywords or matchAnyWord. Use activate_campaign separately.");

// Use the dashboard's partial-update schema, which has no create defaults.
// Applying defaults to a patch could reset fields the caller never supplied.
export const campaignChangesSchema = updateAutomationSchema
  .omit({ isActive: true, reportShareEnabled: true })
  .extend({ ...sharedFields, name: sharedFields.name.optional(), dmMessage: sharedFields.dmMessage.optional() })
  .strict()
  .refine(changes => Object.keys(changes).length > 0, "Supply at least one campaign setting")
  .describe("Only supplied settings change. To switch target modes, explicitly clear the previous mode. Use activate_campaign or pause_campaign for status.");

export const updateCampaignSchema = z.object({ id: z.string().min(1).max(100), changes: campaignChangesSchema }).strict();

export function parseCampaignArgs<T extends z.ZodType>(schema: T, args: unknown): z.output<T> {
  const parsed = schema.safeParse(args);
  if (!parsed.success) {
    const details = parsed.error.issues.map(issue => `${issue.path.join(".") || "arguments"}: ${issue.message}`).join("; ");
    throw new ApiError(`Invalid campaign input: ${details}`);
  }
  return parsed.data;
}

/** Validate the complete, merged campaign before saving or enabling it. */
export function validateCampaignSettings(input: unknown) {
  const data = parseCampaignArgs(createAutomationSchema, input);
  if (data.matchAnyPost && data.pendingNextReel) throw new ApiError("Choose either matchAnyPost or pendingNextReel, not both");
  if ((data.matchAnyPost || data.pendingNextReel) && data.postId) throw new ApiError("Clear postId when selecting matchAnyPost or pendingNextReel");
  if (data.postId && !data.postId.trim()) throw new ApiError("postId must contain text");
  if (!data.name.trim() || !data.dmMessage.trim() || (!data.matchAnyWord && data.keywords.some(word => !word.trim()))) {
    throw new ApiError("Campaign name, message, and keywords must contain text");
  }
  return data;
}
