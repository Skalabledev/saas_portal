import { notFound } from "next/navigation";

import { PasswordField } from "@/components/users/password-field";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { Check, Field, Input } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { PageHeader, Panel, PanelDescription, PanelTitle } from "@/components/ui/panel";
import { requireAdmin } from "@/lib/auth-actions";
import {
  deleteUserAction,
  resetPasswordAction,
  updateAccessAction,
} from "@/lib/user-actions";
import { getTools } from "@/lib/tools";
import { getUser } from "@/lib/users";

export const dynamic = "force-dynamic";

export default async function EditUserPage({
  params,
  searchParams,
}: PageProps<"/users/[id]">) {
  const admin = await requireAdmin();

  const { id } = await params;
  const user = await getUser(id);
  if (!user) notFound();

  const query = await searchParams;
  const one = (v: string | string[] | undefined) =>
    Array.isArray(v) ? v[0] : v;
  const error = one(query.error);
  const ok = one(query.ok);

  const tools = getTools();
  const granted = new Set(user.tools);
  const isSelf = user.username === admin.username;

  return (
    <div className="flex flex-col gap-10">
      <PageHeader
        eyebrow="Administration"
        title={user.username}
        description={
          user.displayName ?? "No display name set for this account."
        }
        action={
          <ButtonLink href="/users" variant="ghost" size="sm">
            All users
          </ButtonLink>
        }
      />

      {error ? (
        <Notice tone="error" label="Rejected">
          {error}
        </Notice>
      ) : null}
      {ok ? (
        <Notice tone="success" label="Done">
          {ok}
        </Notice>
      ) : null}

      {/* --- access ------------------------------------------------------ */}
      <Panel>
        <div>
          <PanelTitle>Access</PanelTitle>
          <PanelDescription>
            Tool grants are carried in the session, so the tools enforce them
            themselves. A change here reaches this portal immediately; a session
            already handed to a tool keeps its old grants until it expires.
          </PanelDescription>
        </div>

        <form action={updateAccessAction} className="flex flex-col gap-6">
          <input type="hidden" name="id" value={user.id} />

          <Field label="Display name" hint="Optional.">
            <Input
              name="displayName"
              defaultValue={user.displayName ?? ""}
              autoComplete="off"
            />
          </Field>

          <Field
            label="Email"
            hint="Optional. What this account signs in with -- by password or with “Continue with Google” -- and where a “Forgot your password?” link is sent. Clear it and the account signs in with its username only, with no recovery except this page."
          >
            <Input
              name="email"
              type="email"
              defaultValue={user.email ?? ""}
              autoComplete="off"
            />
          </Field>

          <div className="flex flex-col gap-3 border-t pt-5">
            <span className="font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
              Tools
            </span>
            <div className="flex flex-wrap gap-x-7 gap-y-3">
              {tools.map((tool) => (
                <Check
                  key={tool.id}
                  name="tools"
                  value={tool.id}
                  label={tool.name}
                  defaultChecked={granted.has(tool.id)}
                />
              ))}
            </div>
            {user.isAdmin ? (
              <p className="text-[13px] text-muted-foreground">
                Administrators reach every tool regardless, so these are not
                consulted today — but they are kept, and apply the moment the
                administrator role is removed.
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-3 border-t pt-5">
            <Check
              name="isAdmin"
              defaultChecked={user.isAdmin}
              disabled={isSelf}
              label="Administrator — manages users, and reaches every tool"
            />
            <Check
              name="isActive"
              defaultChecked={user.isActive}
              disabled={isSelf}
              label="Active — may sign in"
            />
            {isSelf ? (
              <p className="text-[13px] text-muted-foreground">
                You cannot change your own role or disable yourself. Ask another
                administrator.
              </p>
            ) : null}
          </div>

          {/* Disabled checkboxes submit nothing, which would silently clear the
              values they are showing. Post the current state alongside them. */}
          {isSelf ? (
            <>
              <input type="hidden" name="isAdmin" value={String(user.isAdmin)} />
              <input type="hidden" name="isActive" value={String(user.isActive)} />
            </>
          ) : null}

          <div>
            <Button type="submit">Save access</Button>
          </div>
        </form>
      </Panel>

      {/* --- password ---------------------------------------------------- */}
      <Panel>
        <div>
          <PanelTitle>Reset password</PanelTitle>
          <PanelDescription>
            Generated in your browser. Copy it before submitting — it is stored
            only as a scrypt hash and cannot be read back.
          </PanelDescription>
        </div>

        <form action={resetPasswordAction} className="flex flex-col gap-6">
          <input type="hidden" name="id" value={user.id} />
          <PasswordField
            label="New password"
            required
            hint="At least 12 characters."
          />
          <div>
            <Button type="submit" variant="ghost">
              Set password
            </Button>
          </div>
        </form>
      </Panel>

      {/* --- delete ------------------------------------------------------ */}
      <Panel>
        <div>
          <PanelTitle>Delete</PanelTitle>
          <PanelDescription>
            Deactivating is usually better: it keeps the username taken and the
            history readable. Deletion cannot be undone.
          </PanelDescription>
        </div>

        <form action={deleteUserAction} className="flex flex-col gap-6">
          <input type="hidden" name="id" value={user.id} />
          <Field
            label={`Type “${user.username}” to confirm`}
            hint="A delete button next to a save button is a mis-click waiting to happen."
          >
            <Input name="confirm" autoComplete="off" />
          </Field>
          <div>
            <Button type="submit" variant="destructive" disabled={isSelf}>
              Delete this user
            </Button>
          </div>
        </form>
      </Panel>
    </div>
  );
}
