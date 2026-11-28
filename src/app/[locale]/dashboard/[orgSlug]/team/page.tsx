import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { PageHeader } from "@/components/ui/page-header";
import { Surface } from "@/components/ui/surface";
import { redirect } from "@/i18n/navigation";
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

  // Two columns on desktop: the people on the left, inviting and the pending invitations on the
  // right. On phone they stack in that order.
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <PageHeader title={t("title")} subtitle={org.name} />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section aria-labelledby="members-heading" className="flex min-w-0 flex-col gap-3">
          <h2 id="members-heading" className="font-display text-lg font-semibold text-fg">
            {t("membersTitle")}
          </h2>
          {members === null ? (
            <Banner tone="warning" role="alert">
              {t("membersLoadFailed")}
            </Banner>
          ) : (
            <ul className="flex flex-col gap-3">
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
                  <Surface as="li" key={member.id} className="flex min-w-0 flex-col gap-4">
                    <div className="min-w-0">
                      <p className="font-body text-base font-semibold break-all text-fg">{email}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <Badge tone="soft">{tRoles(member.role)}</Badge>
                        {isSelf && <Badge>{t("you")}</Badge>}
                        <span className="font-body text-sm text-fg-muted">
                          {t("joinedOn", { date: formatDate(member.joinedAt) })}
                        </span>
                      </div>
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
                      <p role="alert" className="font-body text-sm font-medium text-danger">
                        {t("commission.loadFailed")}
                      </p>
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
                    {hint && <p className="font-body text-sm text-fg-muted">{hint}</p>}
                  </Surface>
                );
              })}
            </ul>
          )}
        </section>

        <div className="flex min-w-0 flex-col gap-6">
          <Surface as="section" aria-labelledby="invite-heading" className="flex flex-col gap-5">
            <div>
              <h2 id="invite-heading" className="font-display text-lg font-semibold text-fg">
                {t("inviteTitle")}
              </h2>
              <p className="mt-1 font-body text-sm text-fg-muted">{t("inviteBody")}</p>
            </div>
            <InviteForm orgId={org.id} roles={roles} />
          </Surface>

          <Surface as="section" aria-labelledby="pending-heading" className="flex flex-col gap-3">
            <h2 id="pending-heading" className="font-display text-lg font-semibold text-fg">
              {t("pendingTitle")}
            </h2>
            {pending.length === 0 ? (
              <p className="font-body text-sm text-fg-muted">{t("pendingEmpty")}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {pending.map((invitation) => {
                  // A manager can see an owner invitation but may not cancel it (the database
                  // refuses), so do not offer a button that is bound to fail.
                  const canCancel = invitation.role !== "owner" || role === "owner";
                  return (
                    <li key={invitation.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <Badge tone="soft">{tRoles(invitation.role)}</Badge>
                        <p className="mt-1.5 font-body text-sm break-all text-fg">
                          {invitation.email ?? t("anyoneWithLink")}
                        </p>
                        <p
                          className={`mt-0.5 font-body text-sm ${invitation.expired ? "font-medium text-warning" : "text-fg-muted"}`}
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
            <p className="font-body text-sm text-fg-muted">{t("linkNotShownAgain")}</p>
          </Surface>
        </div>
      </div>
    </main>
  );
}
