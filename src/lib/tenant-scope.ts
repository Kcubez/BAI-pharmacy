import type { auth } from "@/lib/auth";

type Session = Awaited<ReturnType<typeof auth.api.getSession>>;

export function isAdminSession(session: Session) {
  return session?.user.role === "admin";
}

export function ownedByUserOrAdmin(session: NonNullable<Session>, ownerField = "userId") {
  if (!session) throw new Error("Authentication required for tenant scope");
  return { [ownerField]: session.user.id };
}

export function uploadedByUserOrAdmin(session: NonNullable<Session>) {
  if (!session) throw new Error("Authentication required for tenant scope");
  return { uploadedByUserId: session.user.id };
}

export function senderOwnedByUserOrAdmin(session: NonNullable<Session>) {
  if (!session) throw new Error("Authentication required for tenant scope");
  return { sender: { userId: session.user.id } };
}

export function customerOwnedByUserOrAdmin(session: NonNullable<Session>) {
  if (!session) throw new Error("Authentication required for tenant scope");
  return { userId: session.user.id };
}
