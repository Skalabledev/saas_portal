"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdmin } from "@/lib/auth-actions";
import {
  createUser,
  deleteUser,
  emailProblem,
  emailTaken,
  getUser,
  otherAdminCount,
  passwordProblem,
  setPassword,
  updateUser,
  usernameProblem,
  usernameTaken,
  normalizeUsername,
} from "@/lib/users";

// Every action re-checks admin for itself. Server actions are addressable
// endpoints -- a non-admin who knows the action id can invoke one directly, so
// "the page is admin-only" is not a control.

function back(path: string, params: Record<string, string>): never {
  const qs = new URLSearchParams(params).toString();
  redirect(qs ? `${path}?${qs}` : path);
}

const toolsFrom = (formData: FormData) =>
  formData.getAll("tools").map(String);

const boolFrom = (formData: FormData, name: string) =>
  formData.get(name) === "on" || formData.get(name) === "true";

export async function createUserAction(formData: FormData) {
  await requireAdmin();

  const username = String(formData.get("username") ?? "");
  const displayName = String(formData.get("displayName") ?? "");
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");

  const problem =
    usernameProblem(username) ?? emailProblem(email) ?? passwordProblem(password);
  if (problem) back("/users", { error: problem, u: username });

  if (await usernameTaken(username)) {
    back("/users", { error: "That username is already taken.", u: username });
  }
  if (await emailTaken(email)) {
    back("/users", {
      error: "That Google email already belongs to another account.",
      u: username,
    });
  }

  await createUser({
    username,
    displayName,
    email,
    password,
    isAdmin: boolFrom(formData, "isAdmin"),
    tools: toolsFrom(formData),
  });

  revalidatePath("/users");
  back("/users", { ok: `Created ${normalizeUsername(username)}.` });
}

export async function updateAccessAction(formData: FormData) {
  const admin = await requireAdmin();

  const id = String(formData.get("id") ?? "");
  const target = await getUser(id);
  if (!target) back("/users", { error: "That user no longer exists." });

  const isAdmin = boolFrom(formData, "isAdmin");
  const isActive = boolFrom(formData, "isActive");

  // Two ways to strand the estate, both worth refusing rather than explaining
  // afterwards. The env break-glass admin is deliberately not counted as cover
  // -- it is a recovery path, not a seat.
  const losingAdmin = target.isAdmin && !isAdmin;
  const losingAccess = target.isActive && !isActive;
  if ((losingAdmin || losingAccess) && target.isAdmin) {
    if ((await otherAdminCount(target.id)) === 0) {
      back(`/users/${id}`, {
        error:
          "This is the last active administrator. Promote someone else first.",
      });
    }
  }

  if (target.username === admin.username && !isAdmin) {
    back(`/users/${id}`, {
      error: "You cannot remove your own administrator role.",
    });
  }

  const email = String(formData.get("email") ?? "");
  const emailIssue = emailProblem(email);
  if (emailIssue) back(`/users/${id}`, { error: emailIssue });
  if (await emailTaken(email, id)) {
    back(`/users/${id}`, {
      error: "That Google email already belongs to another account.",
    });
  }

  await updateUser(id, {
    displayName: String(formData.get("displayName") ?? ""),
    email,
    isAdmin,
    isActive,
    tools: toolsFrom(formData),
  });

  revalidatePath("/users");
  revalidatePath(`/users/${id}`);
  back(`/users/${id}`, { ok: "Access updated." });
}

export async function resetPasswordAction(formData: FormData) {
  await requireAdmin();

  const id = String(formData.get("id") ?? "");
  const password = String(formData.get("password") ?? "");

  const problem = passwordProblem(password);
  if (problem) back(`/users/${id}`, { error: problem });

  const target = await getUser(id);
  if (!target) back("/users", { error: "That user no longer exists." });

  await setPassword(id, password);
  back(`/users/${id}`, {
    ok: "Password changed. Existing sessions stay valid until they expire.",
  });
}

export async function deleteUserAction(formData: FormData) {
  const admin = await requireAdmin();

  const id = String(formData.get("id") ?? "");
  const target = await getUser(id);
  if (!target) back("/users", { error: "That user no longer exists." });

  if (target.username === admin.username) {
    back(`/users/${id}`, { error: "You cannot delete your own account." });
  }

  if (target.isAdmin && (await otherAdminCount(target.id)) === 0) {
    back(`/users/${id}`, {
      error: "This is the last active administrator. Promote someone else first.",
    });
  }

  // Typing the username is the confirmation. A one-click delete next to a Save
  // button is a mis-click waiting to happen.
  if (normalizeUsername(String(formData.get("confirm") ?? "")) !== target.username) {
    back(`/users/${id}`, {
      error: "Type the username exactly to confirm deletion.",
    });
  }

  await deleteUser(id);
  revalidatePath("/users");
  back("/users", { ok: `Deleted ${target.username}.` });
}
