"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n/provider";

export type WorkspaceOption = { id: string; name: string };

export default function WorkspaceSwitcher({ workspaces, activeWorkspaceId }: { workspaces: WorkspaceOption[]; activeWorkspaceId: string }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function change(workspaceId: string) {
    if (workspaceId === activeWorkspaceId) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/workspaces", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceId }) });
      if (!response.ok) throw Error((await response.json()).error);
      // A fresh document clears client caches and in-flight state from the
      // previous workspace before displaying the selected workspace's data.
      window.location.assign("/dashboard");
    } catch (problem) { setError((problem as Error).message); setBusy(false); }
  }
  return <div className="space-y-2">
    <label htmlFor="active-workspace" className="block text-xs text-muted">{t("Workspace")}</label>
    <select id="active-workspace" value={activeWorkspaceId} disabled={busy} onChange={event => void change(event.target.value)} className="w-full rounded border border-border bg-background px-2 py-2 text-sm disabled:opacity-60">
      {workspaces.map(workspace => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
    </select>
    {busy && <p role="status" className="text-xs text-muted">{t("Switching workspace...")}</p>}
    {error && <p role="alert" className="text-xs text-error">{error}</p>}
  </div>;
}
