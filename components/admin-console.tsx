"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/provider";
import type { AdminData } from "@/lib/admin/management";

type Person = AdminData["people"][number];
type Detail = NonNullable<AdminData["detail"]>;
type Change = (input: Record<string, unknown>) => Promise<boolean>;
const field = "w-full rounded border border-border bg-background px-3 py-2 text-sm disabled:opacity-60";
const button = "rounded border border-border px-3 py-2 text-sm font-medium hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50";
const primary = "rounded bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50";

function PersonRow({ person, actorEmail, busy, change }: { person: Person; actorEmail: string; busy: boolean; change: Change }) {
  const { t, label } = useI18n();
  const [editing, setEditing] = useState(false);
  const [enabled, setEnabled] = useState(person.enabled);
  const [admin, setAdmin] = useState(person.isPlatformAdmin);
  const self = person.email === actorEmail;
  async function save(event: FormEvent) {
    event.preventDefault();
    if (await change({ action: "update_access", email: person.email, enabled, isPlatformAdmin: admin })) setEditing(false);
  }
  return <tr className="border-t border-border align-top">
    <td className="py-4 pr-5"><p className="break-all font-medium">{person.email}</p><p className="mt-1 text-xs text-muted">{self ? t("Your account") : person.emailVerified ? t("Signed in before") : t("Not signed in")}</p></td>
    <td className="py-4 pr-5"><ul className="space-y-1">{person.memberships.map(member => <li key={member.id}><span>{member.workspace.name}</span><span className="ml-2 text-xs text-muted">{label(member.role)}</span></li>)}</ul></td>
    <td className="py-4 pr-5"><span className={person.enabled ? "text-success" : "text-muted"}>{person.enabled ? t("Allowed") : t("Disabled")}</span></td>
    <td className="py-4 pr-5"><span>{person.isPlatformAdmin ? t("Platform admin") : t("Standard user")}</span></td>
    <td className="py-4">{editing ? <form onSubmit={save} className="min-w-48 space-y-3">
      <label className="flex items-center gap-2"><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} disabled={busy} />{t("Allow sign-in")}</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={admin} onChange={event => setAdmin(event.target.checked)} disabled={busy} />{t("Platform admin")}</label>
      <div className="flex gap-2"><button className={button} disabled={busy} type="submit">{t("Save")}</button><button className={button} disabled={busy} type="button" onClick={() => setEditing(false)}>{t("Cancel")}</button></div>
    </form> : self ? <span className="text-xs text-muted">{t("Admin access protected")}</span> : <button className={button} disabled={busy} onClick={() => { setEnabled(person.enabled); setAdmin(person.isPlatformAdmin); setEditing(true); }}>{t("Edit access")}</button>}</td>
  </tr>;
}

function WorkspaceDetail({ detail, actorEmail, busy, change }: { detail: Detail; actorEmail: string; busy: boolean; change: Change }) {
  const { t, label, locale } = useI18n();
  const [name, setName] = useState(detail.name);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("MEMBER");
  const [removing, setRemoving] = useState("");
  const [revoking, setRevoking] = useState("");
  const date = (value: Date | string) => new Date(value).toLocaleDateString(locale);
  return <section aria-label={t("Workspace details")} className="space-y-7 border-t border-border pt-7">
    <div><h2 className="text-xl font-semibold">{detail.name}</h2><p className="mt-1 text-sm text-muted">{t("Owner email")}: {detail.owner.email}</p></div>
    <form onSubmit={event => { event.preventDefault(); void change({ action: "rename_workspace", workspaceId: detail.id, name }); }} className="flex max-w-xl flex-wrap items-end gap-3">
      <label className="min-w-48 flex-1 text-sm">{t("Workspace name")}<input value={name} onChange={event => setName(event.target.value)} maxLength={100} required disabled={busy} className={`${field} mt-1`} /></label>
      <button className={button} disabled={busy || name.trim() === detail.name}>{t("Rename")}</button>
    </form>
    <div className="space-y-3"><h3 className="font-semibold">{t("Members")}</h3>
      <ul className="divide-y divide-border">{detail.members.map(member => <li key={member.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
        <div><p className="break-all font-medium">{member.user.email}</p><p className="mt-1 text-xs text-muted">{label(member.role)}{member.user.email?.toLowerCase() === actorEmail ? ` · ${t("Your account")}` : ""}</p></div>
        {member.role !== "OWNER" && <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor={`role-${member.id}`}>{t("Workspace role")}: {member.user.email}</label>
          <select id={`role-${member.id}`} value={member.role} disabled={busy} className="rounded border border-border bg-background p-2" onChange={event => void change({ action: "assign_member", workspaceId: detail.id, email: member.user.email, role: event.target.value })}>
            <option value="MEMBER">{t("Member")}</option><option value="ADMIN">{t("Admin")}</option>
          </select>
          {removing === member.id ? <><span className="text-xs">{t("Remove this membership?")}</span><button className={`${button} text-error`} disabled={busy} onClick={() => void change({ action: "remove_member", memberId: member.id }).then(ok => { if (ok) setRemoving(""); })}>{t("Remove")}</button><button className={button} disabled={busy} onClick={() => setRemoving("")}>{t("Cancel")}</button></> : <button className={button} disabled={busy} onClick={() => setRemoving(member.id)}>{t("Remove")}</button>}
        </div>}
      </li>)}</ul>
      <form onSubmit={event => { event.preventDefault(); void change({ action: "assign_member", workspaceId: detail.id, email, role }).then(ok => { if (ok) setEmail(""); }); }} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end">
        <label className="text-sm">{t("Allowed email")}<input type="email" required value={email} onChange={event => setEmail(event.target.value)} disabled={busy} className={`${field} mt-1`} /></label>
        <label className="text-sm">{t("Workspace role")}<select aria-label={t("Workspace role")} value={role} onChange={event => setRole(event.target.value)} disabled={busy} className={`${field} mt-1`}><option value="MEMBER">{t("Member")}</option><option value="ADMIN">{t("Admin")}</option></select></label>
        <button className={button} disabled={busy}>{t("Add to workspace")}</button>
      </form>
    </div>
    <div className="space-y-3"><h3 className="font-semibold">{t("Instagram accounts")}</h3>{detail.instagramAccounts.length ? <ul className="divide-y divide-border">{detail.instagramAccounts.map(account => <li key={account.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm"><span className="font-medium">@{account.username}</span><span className="text-muted">{account.webhookSubscribed ? t("Webhook ready") : t("Webhook pending")}{account.tokenExpiresAt ? ` · ${t("Token expires")} ${date(account.tokenExpiresAt)}` : ""}</span></li>)}</ul> : <p className="text-sm text-muted">{t("No connected Instagram accounts.")}</p>}</div>
    <div className="space-y-3"><h3 className="font-semibold">{t("Workspace MCP keys")}</h3><p className="max-w-prose text-sm text-muted">{t("Workspace keys are separate from user sign-in. Revoke a key here to disconnect its clients.")}</p>
      {detail.serviceKeys.length ? <ul className="divide-y divide-border">{detail.serviceKeys.map(key => <li key={key.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"><div><p className="font-medium">{key.name}</p><p className="mt-1 text-xs text-muted">{key.scopes.join(", ")} · {date(key.expiresAt)}</p></div>{key.revokedAt ? <span className="text-muted">{t("Revoked")}</span> : revoking === key.id ? <div className="flex flex-wrap items-center gap-2"><span className="text-xs">{t("Disconnect this key's clients?")}</span><button className={`${button} text-error`} disabled={busy} onClick={() => void change({ action: "revoke_key", keyId: key.id }).then(ok => { if (ok) setRevoking(""); })}>{t("Revoke key")}</button><button className={button} disabled={busy} onClick={() => setRevoking("")}>{t("Cancel")}</button></div> : <button className={button} disabled={busy} onClick={() => setRevoking(key.id)}>{t("Revoke key")}</button>}</li>)}</ul> : <p className="text-sm text-muted">{t("No workspace keys.")}</p>}
    </div>
  </section>;
}

export default function AdminConsole({ actorEmail }: { actorEmail: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [tab, setTab] = useState("people");
  const [data, setData] = useState<AdminData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [revision, setRevision] = useState(0);
  const [email, setEmail] = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [role, setRole] = useState("MEMBER");
  const [platformAdmin, setPlatformAdmin] = useState(false);
  const [workspaceName, setWorkspaceName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState(actorEmail);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      try {
        const params = new URLSearchParams({ q: search });
        if (selected) params.set("workspaceId", selected);
        const response = await fetch(`/api/admin/management?${params}`, { signal: controller.signal, cache: "no-store" });
        const result = await response.json();
        if (!response.ok) throw Error(result.error);
        setError("");
        setData(result.data);
      } catch (problem) { if (!controller.signal.aborted) setError((problem as Error).message); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    return () => controller.abort();
  }, [search, selected, revision]);

  const disabled = busy || loading;
  const change: Change = async input => {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/management", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      if (input.action === "create_workspace") setSelected(result.data.id);
      setRevision(value => value + 1);
      setNotice(input.action === "update_access" && input.enabled === false ? t("Sign-in disabled. Existing sessions have ended.") : t("Changes saved."));
      router.refresh();
      return true;
    } catch (problem) { setError((problem as Error).message); return false; }
    finally { setBusy(false); }
  };

  return <div className="space-y-7 pb-6">
    <header className="flex flex-wrap items-end justify-between gap-4"><div><p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{t("Platform admin")}</p><h1 className="text-2xl font-semibold">{t("Administration")}</h1><p className="mt-2 max-w-prose text-sm text-muted">{t("Allow people to sign in and assign their workspaces.")}</p></div><p className="break-all text-xs text-muted">{actorEmail}</p></header>
    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4"><div role="tablist" aria-label={t("Administration")} className="flex gap-2">
      {[["people", t("People & access")], ["workspaces", t("Workspaces")]].map(([value, title]) => <button key={value} id={`tab-${value}`} role="tab" tabIndex={tab === value ? 0 : -1} onKeyDown={event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === "Home" ? "people" : event.key === "End" ? "workspaces" : value === "people" ? "workspaces" : "people";
        setTab(next); setSearchInput(""); setSearch("");
        document.getElementById(`tab-${next}`)?.focus();
      }} aria-selected={tab === value} aria-controls={`panel-${value}`} className={`${button} ${tab === value ? "bg-surface-hover text-foreground" : "text-muted"}`} onClick={() => { setTab(value); setSearchInput(""); setSearch(""); }}>{title}</button>)}
    </div><button className={button} disabled={disabled} onClick={() => { setError(""); setRevision(value => value + 1); }}>{t("Refresh")}</button></div>
    {error && <p role="alert" className="rounded border border-error/30 bg-error/5 p-3 text-sm text-error">{error}</p>}
    {notice && <p role="status" className="text-sm text-success">{notice}</p>}
    {loading && !data ? <div role="status" className="space-y-4 py-6"><p className="text-sm text-muted">{t("Loading...")}</p><div className="h-12 rounded bg-surface" /><div className="h-32 rounded bg-surface" /></div> : data && <>
      {tab === "people" ? <section id="panel-people" role="tabpanel" aria-labelledby="tab-people" className="space-y-7" aria-busy={loading}>
        <form className="space-y-4 rounded border border-border bg-surface p-4 sm:p-5" onSubmit={event => { event.preventDefault(); void change({ action: "grant_access", email, workspaceId: workspaceId || null, role, isPlatformAdmin: platformAdmin }).then(ok => { if (ok) { setEmail(""); setPlatformAdmin(false); } }); }}>
          <div><h2 className="font-semibold">{t("Allow an email")}</h2><p className="mt-1 text-sm text-muted">{t("Access takes effect immediately. Share the login page with the person you add.")}</p></div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,1fr)_auto] xl:items-end">
            <label className="text-sm">{t("Email address")}<input type="email" required maxLength={320} value={email} onChange={event => setEmail(event.target.value)} disabled={disabled} className={`${field} mt-1`} /></label>
            <label className="text-sm">{t("Workspace")}<select aria-label={t("Workspace")} value={workspaceId} onChange={event => setWorkspaceId(event.target.value)} disabled={disabled} className={`${field} mt-1`}><option value="">{t("Personal workspace")}</option>{data.workspaceOptions.map(workspace => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}</select></label>
            <label className="text-sm">{t("Workspace role")}<select aria-label={t("Workspace role")} value={role} onChange={event => setRole(event.target.value)} disabled={disabled || !workspaceId} className={`${field} mt-1`}><option value="MEMBER">{t("Member")}</option><option value="ADMIN">{t("Admin")}</option></select></label>
            <button className={primary} disabled={disabled}>{busy ? t("Saving...") : t("Allow email")}</button>
          </div>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={platformAdmin} onChange={event => setPlatformAdmin(event.target.checked)} disabled={disabled} className="mt-1" /><span>{t("Platform admin")}<span className="mt-1 block text-xs text-muted">{t("Can manage access and workspaces across the app.")}</span></span></label>
        </form>
        <form className="flex max-w-xl gap-2" onSubmit={event => { event.preventDefault(); setSearch(searchInput.trim()); }}><label className="sr-only" htmlFor="people-search">{t("Search by email")}</label><input id="people-search" value={searchInput} onChange={event => setSearchInput(event.target.value)} className={field} placeholder={t("Search by email")} /><button className={button}>{t("Search")}</button></form>
        <div className="overflow-x-auto" role="region" aria-label={t("People & access")} tabIndex={0}><table className="w-full min-w-[700px] text-left text-sm"><thead className="text-xs text-muted"><tr><th scope="col" className="pb-3 pr-5 font-medium">{t("Email address")}</th><th scope="col" className="pb-3 pr-5 font-medium">{t("Workspaces")}</th><th scope="col" className="pb-3 pr-5 font-medium">{t("Sign-in access")}</th><th scope="col" className="pb-3 pr-5 font-medium">{t("Platform role")}</th><th scope="col" className="pb-3 font-medium">{t("Actions")}</th></tr></thead><tbody>{data.people.map(person => <PersonRow key={person.email} person={person} actorEmail={actorEmail} busy={disabled} change={change} />)}</tbody></table></div>
        {!data.people.length && <p className="py-6 text-sm text-muted">{t("No matching emails.")}</p>}
        <p className="max-w-prose text-xs text-muted">{t("Disabling sign-in ends login sessions. Review workspace MCP keys separately.")}{data.peopleTotal > 200 ? ` ${t("Search to narrow results. Up to 200 entries are shown.")}` : ""}</p>
      </section> : <section id="panel-workspaces" role="tabpanel" aria-labelledby="tab-workspaces" className="space-y-7" aria-busy={loading}>
        <form onSubmit={event => { event.preventDefault(); void change({ action: "create_workspace", name: workspaceName, ownerEmail }).then(ok => { if (ok) setWorkspaceName(""); }); }} className="space-y-4 rounded border border-border bg-surface p-4 sm:p-5">
          <div><h2 className="font-semibold">{t("Create workspace")}</h2><p className="mt-1 text-sm text-muted">{t("The owner is allowed to sign in and receives the Owner role.")}</p></div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] xl:items-end"><label className="text-sm">{t("Workspace name")}<input required maxLength={100} value={workspaceName} onChange={event => setWorkspaceName(event.target.value)} disabled={disabled} className={`${field} mt-1`} /></label><label className="text-sm">{t("Owner email")}<input type="email" required value={ownerEmail} onChange={event => setOwnerEmail(event.target.value)} disabled={disabled} className={`${field} mt-1`} /></label><button className={primary} disabled={disabled}>{t("Create workspace")}</button></div>
        </form>
        <form className="flex max-w-xl gap-2" onSubmit={event => { event.preventDefault(); setSearch(searchInput.trim()); }}><label className="sr-only" htmlFor="workspace-search">{t("Search workspaces")}</label><input id="workspace-search" value={searchInput} onChange={event => setSearchInput(event.target.value)} className={field} placeholder={t("Search workspaces")} /><button className={button}>{t("Search")}</button></form>
        <ul className="divide-y divide-border">{data.workspaces.map(workspace => <li key={workspace.id} className="flex flex-wrap items-center justify-between gap-3 py-4"><div><p className="font-medium">{workspace.name}</p><p className="mt-1 break-all text-xs text-muted">{workspace.owner.email} · {workspace._count.members} {t("Members")} · {workspace._count.instagramAccounts} {t("Instagram accounts")}</p></div><button className={`${button} ${selected === workspace.id ? "bg-surface-hover" : ""}`} disabled={disabled} aria-expanded={selected === workspace.id} onClick={() => setSelected(workspace.id)}>{t("Manage workspace")}</button></li>)}</ul>
        {!data.workspaces.length && <p className="py-4 text-sm text-muted">{t("No matching workspaces.")}</p>}
        {data.detail && <WorkspaceDetail key={data.detail.id} detail={data.detail} actorEmail={actorEmail} busy={disabled} change={change} />}
      </section>}
    </>}
  </div>;
}
