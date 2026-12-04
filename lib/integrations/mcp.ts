import { z } from "zod";
import { createCampaign, getCampaign, getCampaignStats, listCampaigns, listInstagramAccounts, setCampaignActive, updateCampaign } from "./campaigns";
import { requireScope, type ServiceContext, type ServiceScope } from "./auth";
import { ApiError } from "./http";
import { campaignIdSchema, createCampaignSchema, emptyArgsSchema, parseCampaignArgs, updateCampaignSchema } from "./campaign-schemas";

function tool(name: string, description: string, schema: z.ZodType, scope: ServiceScope, options: { destructive?: boolean; idempotent?: boolean; openWorld?: boolean } = {}) {
  return { name, description, scope, inputSchema: z.toJSONSchema(schema, { io: "input" }), annotations: {
    readOnlyHint: scope === "campaigns:read", destructiveHint: options.destructive ?? false,
    idempotentHint: options.idempotent ?? true, openWorldHint: options.openWorld ?? false,
  } };
}

const tools = [
  tool("list_campaigns", "List up to 100 campaigns in this workspace; use get_campaign for complete settings and destination links.", emptyArgsSchema, "campaigns:read"),
  tool("get_campaign", "Read campaign settings and ordered destination links. Missing links are null, not invented.", campaignIdSchema, "campaigns:read"),
  tool("get_campaign_stats", "Read aggregate send outcomes and raw link requests, not recipient conversions.", campaignIdSchema, "campaigns:read"),
  tool("list_instagram_accounts", "List connected accounts in this workspace to choose an instagramAccountId for a new campaign.", emptyArgsSchema, "campaigns:read"),
  tool("create_campaign", "Create an inactive campaign draft with settings and tracked links. No messages are sent. Repeated calls create separate campaigns. Use activate_campaign after reviewing the draft.", createCampaignSchema, "campaigns:write", { idempotent: false }),
  tool("update_campaign", "Edit supplied campaign settings and links atomically. Omitted settings stay unchanged. Changes to an active campaign apply immediately to subsequent processing. Status is changed only by activate_campaign or pause_campaign.", updateCampaignSchema, "campaigns:write", { destructive: true, openWorld: true }),
  tool("activate_campaign", "Enable automatic Instagram replies for a validated campaign. The worker can send messages for matching events, including recent comments found by reconciliation.", campaignIdSchema, "campaigns:write", { openWorld: true }),
  tool("pause_campaign", "Pause a campaign so the worker stops starting new replies for it. An in-flight send may still finish.", campaignIdSchema, "campaigns:write", { openWorld: true }),
];

export function listTools(context: ServiceContext) {
  return tools.filter(tool => context.scopes.includes(tool.scope)).map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, annotations }));
}

export async function callTool(context: ServiceContext, name: string, args: unknown) {
  const definition = tools.find(tool => tool.name === name);
  if (!definition) throw new ApiError("Unknown tool", 404);
  requireScope(context, definition.scope);
  if (name === "list_campaigns" || name === "list_instagram_accounts") {
    parseCampaignArgs(emptyArgsSchema, args);
    return name === "list_campaigns" ? listCampaigns(context) : listInstagramAccounts(context);
  }
  if (name === "create_campaign") return createCampaign(context, args);
  if (name === "update_campaign") return updateCampaign(context, args);
  if (name === "activate_campaign" || name === "pause_campaign") return setCampaignActive(context, args, name === "activate_campaign");
  const { id } = parseCampaignArgs(campaignIdSchema, args);
  return name === "get_campaign" ? getCampaign(context, id) : getCampaignStats(context, id);
}
