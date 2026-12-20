import {
  useGetMe,
  useListInvitations,
  useCreateInvitation,
  useRevokeInvitation,
  useResendInvitation,
  useListMembers,
  useRemoveMember,
  getListInvitationsQueryKey,
  getListMembersQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Card, Chip } from "@/ui";
import { useToast } from "@/hooks/use-toast";
import { btnLink, btnLinkDanger, btnSecondary, input, table, td, th } from "@/ui";
import { stampDate } from "@/lib/dates";

const inviteSchema = z.object({
  email: z.string().email("Enter a valid email"),
});

type InviteFormValues = z.infer<typeof inviteSchema>;

function formatDate(epoch: number | null | undefined): string {
  if (!epoch) return "—";
  try {
    return stampDate(epoch) || "—";
  } catch {
    return "—";
  }
}

/** An invitation's state as one word. */
function InvitationStatus({ status }: { status: string }) {
  const words = status ? status.charAt(0).toUpperCase() + status.slice(1) : status;
  return <Chip tone={status === "accepted" ? "good" : "plain"}>{words}</Chip>;
}

export function OwnerInvitationsSection() {
  const { data: me, isLoading: meLoading } = useGetMe();
  const isOwner = me?.isOwner === true;
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: invitations, isLoading: invitesLoading } = useListInvitations({
    query: { enabled: isOwner, queryKey: getListInvitationsQueryKey() },
  });
  const { data: members, isLoading: membersLoading } = useListMembers({
    query: { enabled: isOwner, queryKey: getListMembersQueryKey() },
  });
  const createInvitation = useCreateInvitation();
  const revokeInvitation = useRevokeInvitation();
  const resendInvitation = useResendInvitation();
  const removeMember = useRemoveMember();

  const form = useForm<InviteFormValues>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { email: "" },
  });

  if (meLoading) return null;
  if (!isOwner) return null;

  const onSubmit = (values: InviteFormValues) => {
    createInvitation.mutate(
      { data: { email: values.email } },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({
            queryKey: getListInvitationsQueryKey(),
          });
          toast({
            title: "Invitation sent",
            description: `An invite email has been sent to ${values.email}.`,
          });
          form.reset({ email: "" });
        },
        onError: (err) => {
          toast({
            title: "Failed to send invitation",
            description: String(err),
            variant: "destructive",
          });
        },
      },
    );
  };

  const handleResend = (id: string, email: string) => {
    resendInvitation.mutate(
      { id },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({
            queryKey: getListInvitationsQueryKey(),
          });
          toast({
            title: "Invitation resent",
            description: `A new invite email has been sent to ${email}.`,
          });
        },
        onError: (err) => {
          toast({
            title: "Failed to resend invitation",
            description: String(err),
            variant: "destructive",
          });
        },
      },
    );
  };

  const handleRemoveMember = (id: string, label: string) => {
    if (
      !confirm(
        `Remove ${label}'s access to this family budget? They will be signed out and their account will be deleted.`,
      )
    )
      return;
    removeMember.mutate(
      { id },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({
            queryKey: getListMembersQueryKey(),
          });
          toast({ title: "Member removed", description: `${label} no longer has access.` });
        },
        onError: (err) => {
          toast({
            title: "Failed to remove member",
            description: String(err),
            variant: "destructive",
          });
        },
      },
    );
  };

  const handleRevoke = (id: string, email: string) => {
    if (!confirm(`Revoke the pending invitation for ${email}?`)) return;
    revokeInvitation.mutate(
      { id },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({
            queryKey: getListInvitationsQueryKey(),
          });
          toast({ title: "Invitation revoked" });
        },
        onError: (err) => {
          toast({
            title: "Failed to revoke",
            description: String(err),
            variant: "destructive",
          });
        },
      },
    );
  };

  const emailError = form.formState.errors.email?.message;

  // Stage 8: the Household card. Invite on the head row, then who is in; invitations only when there are some.
  return (
    <Card
      title="Household"
      aside={
        <form
          onSubmit={form.handleSubmit(onSubmit)}
          className="flex items-center gap-2"
          data-testid="form-invite"
          noValidate
        >
          <input
            type="email"
            placeholder="Email"
            aria-label="Email address"
            autoComplete="off"
            className={`${input} w-28 py-1.5 sm:w-44 md:w-56`}
            aria-invalid={emailError ? true : undefined}
            data-testid="input-invite-email"
            {...form.register("email")}
          />
          <button
            type="submit"
            className={btnSecondary}
            disabled={createInvitation.isPending}
            data-testid="button-send-invite"
          >
            {createInvitation.isPending ? "Sending…" : "Invite"}
          </button>
        </form>
      }
      data-testid="card-owner-invitations"
    >
      {emailError ? (
        <p className="-mt-2 mb-2 text-micro text-bad-ink" role="alert">
          {emailError}
        </p>
      ) : null}

      {membersLoading ? (
        <div className="skeleton h-12 rounded-control" />
      ) : (
        <div className="-mx-2 overflow-x-auto px-2 max-sm:overflow-visible" data-testid="table-members">
          <table className={`${table} max-sm:block`}>
            <thead className="max-sm:sr-only">
              <tr>
                <th className={th}>Name</th>
                <th className={th}>Email</th>
                <th className={th}>Joined</th>
                <th className={th}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="max-sm:block">
              {(members ?? []).map((m) => (
                <tr key={m.id} data-testid={`row-member-${m.id}`} className="max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-center max-sm:gap-x-3 max-sm:border-b max-sm:border-brand-line max-sm:py-2">
                  <td className={`${td} font-medium text-foreground max-sm:col-start-1 max-sm:row-start-1 max-sm:!border-0 max-sm:!px-0 max-sm:!pb-0`}>
                    {m.displayName ?? "—"}
                    {m.isOwner ? (
                      <span className="ml-2 align-middle" data-testid={`badge-owner-${m.id}`}>
                        <Chip>Owner</Chip>
                      </span>
                    ) : null}
                  </td>
                  <td className={`${td} text-secondary-ink max-sm:col-start-1 max-sm:row-start-2 max-sm:!border-0 max-sm:!px-0 max-sm:!py-0 max-sm:break-all`}>{m.email ?? "—"}</td>
                  <td className={`${td} fig text-secondary-ink max-sm:col-start-2 max-sm:row-start-1 max-sm:!border-0 max-sm:!px-0 max-sm:!pb-0 max-sm:text-right`}>{formatDate(m.createdAt)}</td>
                  <td className={`${td} whitespace-nowrap text-right max-sm:col-start-2 max-sm:row-start-2 max-sm:!border-0 max-sm:!px-0 max-sm:!py-0`}>
                    {!m.isOwner && (
                      <button
                        type="button"
                        className="press text-label font-medium text-foreground disabled:opacity-55"
                        onClick={() => handleRemoveMember(m.id, m.email ?? m.displayName ?? "this member")}
                        disabled={removeMember.isPending}
                        data-testid={`button-remove-member-${m.id}`}
                      >
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            {invitesLoading ? null : (invitations ?? []).length > 0 ? (
              <tbody className="max-sm:block" data-testid="table-invitations">
                {(invitations ?? []).map((inv) => (
                  <tr key={inv.id} data-testid={`row-invitation-${inv.id}`} className="max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-center max-sm:gap-x-3 max-sm:border-b max-sm:border-brand-line max-sm:py-2">
                    <td className={`${td} max-sm:col-start-1 max-sm:row-start-1 max-sm:!border-0 max-sm:!px-0 max-sm:!pb-0`}>
                      <InvitationStatus status={inv.status} />
                    </td>
                    <td className={`${td} text-secondary-ink max-sm:col-start-1 max-sm:row-start-2 max-sm:!border-0 max-sm:!px-0 max-sm:!py-0 max-sm:break-all`}>{inv.emailAddress}</td>
                    <td className={`${td} fig text-secondary-ink max-sm:col-start-2 max-sm:row-start-1 max-sm:!border-0 max-sm:!px-0 max-sm:!pb-0 max-sm:text-right`}>{formatDate(inv.createdAt)}</td>
                    <td className={`${td} whitespace-nowrap text-right max-sm:col-start-2 max-sm:row-start-2 max-sm:!border-0 max-sm:!px-0 max-sm:!py-0`}>
                      {inv.status === "pending" && (
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          className={btnLink}
                          onClick={() => handleResend(inv.id, inv.emailAddress)}
                          disabled={resendInvitation.isPending}
                          data-testid={`button-resend-${inv.id}`}
                        >
                          Resend
                        </button>
                        <button
                          type="button"
                          className={btnLinkDanger}
                          onClick={() => handleRevoke(inv.id, inv.emailAddress)}
                          disabled={revokeInvitation.isPending}
                          data-testid={`button-revoke-${inv.id}`}
                        >
                          Revoke
                        </button>
                      </div>
                    )}
                    </td>
                  </tr>
                ))}
              </tbody>
            ) : null}
          </table>
        </div>
      )}

    </Card>
  );
}
