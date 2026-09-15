import Link from "next/link";

import { PasswordField } from "@/components/users/password-field";
import { Button } from "@/components/ui/button";
import { Check, Field, Input } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { PageHeader, Panel, PanelDescription, PanelTitle } from "@/components/ui/panel";
import { requireAdmin } from "@/lib/auth-actions";
import { createUserAction } from "@/lib/user-actions";
import { getTools } from "@/lib/tools";
import { envAdminUsername, listUsers } from "@/lib/users";

// Reads cookies and the database on every request.
export const dynamic = "force-dynamic";

export const metadata = { title: "Users" };

const fmt = (d: Date | null) =>
  d
    ? new Intl.DateTimeFormat("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(d)
    : "never";

export default async function UsersPage({ searchParams }: PageProps<"/users">) {
  await requireAdmin();

  const params = await searchParams;
  const one = (v: string | string[] | undefined) =>
    Array.isArray(v) ? v[0] : v;

  const error = one(params.error);
  const ok = one(params.ok);
  const username = one(params.u) ?? "";

  const [users, tools, envAdmin] = await Promise.all([
    listUsers(),
    Promise.resolve(getTools()),
    Promise.resolve(envAdminUsername()),
  ]);

  return (
    <div className="flex flex-col gap-10">
      <PageHeader
        eyebrow="Administration"
        title="Users"
        description="Who can sign in, and which tools they reach once they do."
        action={
          <span className="font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
            {users.filter((u) => u.isActive).length} active
          </span>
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

      {/* --- the list ---------------------------------------------------- */}
      <div>
        <div className="grid grid-cols-[1fr_auto] items-end gap-4 border-b pb-3">
          <span className="font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
            Account
          </span>
          <span className="font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
            Access
          </span>
        </div>

        {users.length === 0 ? (
          <p className="py-8 text-[15px] text-muted-foreground">
            No accounts yet. The one below is the first.
          </p>
        ) : (
          users.map((user) => (
            <Link
              key={user.id}
              href={`/users/${user.id}`}
              className="group/row grid grid-cols-[1fr_auto] items-center gap-4 border-b py-4 transition-colors duration-150 hover:bg-[var(--fill-1)]"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-heading text-[17px] font-bold tracking-tight transition-colors duration-150 group-hover/row:text-accent-tx">
                    {user.username}
                  </span>
                  {user.isAdmin ? (
                    <span className="font-mono text-[10px] font-semibold tracking-[0.14em] text-accent-tx uppercase">
                      Admin
                    </span>
                  ) : null}
                  {!user.isActive ? (
                    <span className="font-mono text-[10px] font-semibold tracking-[0.14em] text-destructive uppercase">
                      Disabled
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 truncate text-[13px] text-muted-foreground">
                  {user.displayName ? `${user.displayName} · ` : ""}
                  {user.email ? `${user.email} · ` : ""}
                  last seen {fmt(user.lastLoginAt)}
                </p>
              </div>

              <span className="text-right font-mono text-[10.5px] tracking-[0.14em] text-subtle uppercase">
                {user.isAdmin
                  ? "Every tool"
                  : user.tools.length === 0
                    ? "None"
                    : user.tools.join(" · ")}
              </span>
            </Link>
          ))
        )}
      </div>

      {envAdmin ? (
        <p className="font-mono text-[10.5px] tracking-[0.14em] text-subtle uppercase">
          Plus the break-glass admin “{envAdmin}”, which lives in the
          environment and cannot be edited here.
        </p>
      ) : null}

      {/* --- create ------------------------------------------------------ */}
      <Panel>
        <div>
          <PanelTitle>New user</PanelTitle>
          <PanelDescription>
            The password is generated in your browser and never round-trips
            through a URL. Copy it before you submit — it is stored only as a
            hash and cannot be read back.
          </PanelDescription>
        </div>

        <form action={createUserAction} className="flex flex-col gap-6">
          <div className="grid gap-6 sm:grid-cols-2">
            <Field label="Username" hint="Lowercase; letters, digits, . - _">
              <Input
                name="username"
                defaultValue={username}
                autoComplete="off"
                required
              />
            </Field>
            <Field label="Display name" hint="Optional.">
              <Input name="displayName" autoComplete="off" />
            </Field>
          </div>

          <Field
            label="Email"
            hint="Optional. What this account signs in with -- by password or with “Continue with Google” -- and where a “Forgot your password?” link is sent. Without one, the account signs in with its username."
          >
            <Input name="email" type="email" autoComplete="off" />
          </Field>

          <PasswordField
            required
            hint="At least 12 characters."
          />

          <div className="flex flex-col gap-3 border-t pt-5">
            <span className="font-mono text-[10.5px] tracking-[0.16em] text-subtle uppercase">
              Tools
            </span>
            <div className="flex flex-wrap gap-x-7 gap-y-3">
              {tools.map((tool) => (
                <Check key={tool.id} name="tools" value={tool.id} label={tool.name} />
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-3 border-t pt-5">
            <Check
              name="isAdmin"
              label="Administrator — manages users, and reaches every tool"
            />
          </div>

          <div>
            <Button type="submit">Create user</Button>
          </div>
        </form>
      </Panel>
    </div>
  );
}
