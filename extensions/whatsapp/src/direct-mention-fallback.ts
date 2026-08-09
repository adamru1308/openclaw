import type { WhatsAppDirectMentionFallbackMode } from "openclaw/plugin-sdk/config-contracts";

export function resolveWhatsAppDirectMentionFallbackMode(params: {
  groupId: string;
  modesByGroup?: Record<string, WhatsAppDirectMentionFallbackMode>;
}): WhatsAppDirectMentionFallbackMode {
  const groupId = params.groupId.trim();
  if (groupId && Object.hasOwn(params.modesByGroup ?? {}, groupId)) {
    return params.modesByGroup?.[groupId] ?? "off";
  }
  return params.modesByGroup?.["*"] ?? "off";
}
