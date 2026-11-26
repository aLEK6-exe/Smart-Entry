import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Link, redirect } from "@/i18n/navigation";
import { DEFAULT_TIMEZONE } from "@/lib/constants";
import { invitableRoles } from "@/lib/invitations";
import { memberActions } from "@/lib/members";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { CancelButton } from "./cancel-button";
import { CommissionRuleForm } from "./commission-rule-form";
import { InviteForm } from "./invite-form";
import { RemoveControl, RoleForm } from "./member-controls";
import { loadPendingInvitations } from "./pending";
import { loadRrppCommissionRules, loadTeamMembers } from "./team-members";

export default async function TeamPage({
  params,
}: {
  params: Promise<{ locale: string; orgSlug: string }>;
}) {
  const { locale, orgSlug } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Team");
  const tRoles = await getTranslations("Dashboard.roles");
  const format = await getFormatter();

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect({ href: "/login", locale });
    // redirect() throws and never returns; this line only lets TypeScript see that user is set.
    return null;
  }

  // Row-level security hides organizations the user does not belong to, so a wrong or foreign
  // address is a plain 404 and does not reveal whether the organization exists.
  const { data: org } = await supabase
    .from("organizations")
    .select("id, name, slug, default_currency")
    .eq("slug", orgSlug)
    .maybeSingle();
  if (!org) notFound();

  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "manage_team")) notFound();

  const [members, pending, commissionRules] = await Promise.all([
    loadTeamMembers(supabase, org.id),
    loadPendingInvitations(supabase, org.id),
    loadRrppCommissionRules(supabase, org.id),
  ]);
  const roles = invitableRoles(role);

  const formatDate = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: "medium", timeZone: DEFAULT_TIMEZONE });

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-8 p-6">
      <header className="flex flex-col gap-2">
        <Link href={`/dashboard/${org.slug}`} className="text-sm opacity-70 underline">
          {t("back", { name: org.name })}
        </Link>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm opacity-70">{org.name}</p>
      </header>

      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-bold">{t("membersTitle")}</h2>
        {members === null ? (
          <p role="alert" className="text-sm text-amber-300">
            {t("membersLoadFailed")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {members.map((member) => {
              const isSelf = member.userId === user.id;
              const actions = memberActions(role, member, members);
              // Why a row has no buttons: a manager cannot touch an owner, and the only owner
              // cannot be demoted or removed (the team would be left without one).
              const hint =
                actions.canRemove
                  ? null
                  : member.role === "owner" && role !== "owner"
                    ? t("ownerOnlyHint")
                    : actions.lastOwner
                      ? t("lastOwnerHint")
                      : null;
              const email = member.email ?? "—";
              const commissionRule = commissionRules?.get(member.id);
              return (
                <li
                  key={member.id}
                  className="flex flex-col gap-3 rounded-xl border border-white/15 p-4"
                >
                  <div className="min-w-0">
                    <p className="break-all font-medium">{email}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-violet-500/20 px-2.5 py-0.5 text-xs font-medium text-violet-200">
                        {tRoles(member.role)}
                      </span>
                      {isSelf && (
                        <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs">
                          {t("you")}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs opacity-60">
                      {t("joinedOn", { date: formatDate(member.joinedAt) })}
                    </p>
                  </div>
                  {actions.roles.length > 0 && (
                    <RoleForm
                      key={`${member.id}:${member.role}`}
                      orgId={org.id}
                      memberId={member.id}
                      email={email}
                      currentRole={member.role}
                      roles={actions.roles}
                    />
                  )}
                  {member.role === "rrpp" && (commissionRule === undefined ? (
                    <p role="alert" className="text-sm text-danger">{t("commission.loadFailed")}</p>
                  ) : (
                    <CommissionRuleForm
                      orgId={org.id}
                      memberId={member.id}
                      email={email}
                      defaultCurrency={org.default_currency}
                      rule={commissionRule}
                    />
                  ))}
                  {actions.canRemove && (
                    <RemoveControl
                      orgId={org.id}
                      memberId={member.id}
                      email={email}
                      self={isSelf}
                    />
                  )}
                  {hint && <p className="text-xs opacity-60">{hint}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-4">
        <div>
          <h2 className="text-xl font-bold">{t("inviteTitle")}</h2>
          <p className="mt-1 text-sm opacity-70">{t("inviteBody")}</p>
        </div>
        <InviteForm orgId={org.id} roles={roles} />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-bold">{t("pendingTitle")}</h2>
        {pending.length === 0 ? (
          <p className="text-sm opacity-70">{t("pendingEmpty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {pending.map((invitation) => {
              // A manager can see an owner invitation but may not cancel it (the database
              // refuses), so do not offer a button that is bound to fail.
              const canCancel = invitation.role !== "owner" || role === "owner";
              return (
                <li
                  key={invitation.id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-white/15 p-4"
                >
                  <div className="min-w-0">
                    <p className="font-medium">{tRoles(invitation.role)}</p>
                    <p className="mt-0.5 break-all text-sm opacity-80">
                      {invitation.email ?? t("anyoneWithLink")}
                    </p>
                    <p
                      className={`mt-1 text-xs ${invitation.expired ? "text-amber-300" : "opacity-60"}`}
                    >
                      {invitation.expired
                        ? t("expiredOn", { date: formatDate(invitation.expiresAt) })
                        : t("expiresOn", { date: formatDate(invitation.expiresAt) })}
                    </p>
                  </div>
                  {canCancel && <CancelButton invitationId={invitation.id} />}
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-xs opacity-60">{t("linkNotShownAgain")}</p>
      </section>
    </main>
  );
}
