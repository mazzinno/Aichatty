"use client";

// Browser side of the chat data: API calls plus SWR caches. Writes update the
// cache immediately (optimistic UI) and then the server; a failed write
// re-fetches from the server so the screen never shows data that wasn't saved.

import useSWR, { mutate } from "swr";
import type {
  AdminSettings,
  Attachment,
  Conversation,
  ProviderInput,
  ProviderTestResult,
  StoredMessage,
  User,
} from "@/lib/types";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: init?.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json", ...init.headers } : init?.headers,
    });
  } catch {
    throw new ApiError("Can't reach the server", 0);
  }
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      message = (await res.json()).error ?? message;
    } catch {
      // not JSON
    }
    // Session ended (expired, logged out elsewhere, or private mode switched
    // on): re-check who we are so the app falls back to the login screen.
    if (res.status === 401 && !url.startsWith("/api/auth/")) void mutate("/api/auth/me");
    throw new ApiError(message, res.status);
  }
  return res.json();
}

const fetcher = <T,>(url: string) => api<T>(url);

// ---------- keys ----------

const ME = "/api/auth/me";
const CONVERSATIONS = "/api/conversations";
const messagesKey = (conversationId: string) => `/api/conversations/${conversationId}/messages`;

// ---------- auth ----------

/** undefined while loading, null when logged out. */
export function useMe() {
  const { data, error, isLoading } = useSWR<{ user: User } | null>(ME, async (url: string) => {
    try {
      return await api<{ user: User }>(url);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return null;
      throw err;
    }
  });
  return { user: data === undefined ? undefined : (data?.user ?? null), error: error as Error | undefined, isLoading };
}

export async function login(email: string, password: string) {
  const res = await api<{ user: User }>("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
  await mutate(ME, res, { revalidate: false });
}

export async function signup(name: string, email: string, password: string) {
  const res = await api<{ user: User }>("/api/auth/signup", {
    method: "POST",
    body: JSON.stringify({ name, email, password }),
  });
  await mutate(ME, res, { revalidate: false });
}

export async function logout() {
  await api("/api/auth/logout", { method: "POST" }).catch(() => {});
  // A full reload discards every cached response and all in-memory state, so
  // nothing from this account can show up for whoever logs in next.
  window.location.reload();
}

// ---------- conversations ----------

export function useConversations() {
  return useSWR<Conversation[]>(CONVERSATIONS, fetcher);
}

export function getConversation(id: string) {
  return api<Conversation>(`/api/conversations/${id}`);
}

export async function createConversation(conv: Pick<Conversation, "id" | "title" | "provider" | "model" | "systemPrompt">) {
  const now = Date.now();
  const optimistic: Conversation = { ...conv, titled: false, pinned: false, createdAt: now, updatedAt: now };
  await mutate<Conversation[]>(CONVERSATIONS, (list = []) => [optimistic, ...list], { revalidate: false });
  // A new conversation has no messages: seed the cache so nothing is fetched yet.
  await mutate(messagesKey(conv.id), [], { revalidate: false });
  try {
    await api<Conversation>(CONVERSATIONS, { method: "POST", body: JSON.stringify(conv) });
  } catch (err) {
    await mutate(CONVERSATIONS);
    throw err;
  }
}

export async function updateConversation(id: string, changes: Partial<Conversation>) {
  await mutate<Conversation[]>(
    CONVERSATIONS,
    (list = []) => list.map((c) => (c.id === id ? { ...c, ...changes } : c)),
    { revalidate: false },
  );
  try {
    await api(`/api/conversations/${id}`, { method: "PATCH", body: JSON.stringify(changes) });
  } catch (err) {
    await mutate(CONVERSATIONS);
    throw err;
  }
}

export async function deleteConversation(id: string) {
  await mutate<Conversation[]>(CONVERSATIONS, (list = []) => list.filter((c) => c.id !== id), { revalidate: false });
  try {
    await api(`/api/conversations/${id}`, { method: "DELETE" });
  } finally {
    await mutate(messagesKey(id), undefined, { revalidate: false });
    await mutate(CONVERSATIONS);
  }
}

// ---------- messages ----------

export function useMessages(conversationId: string | null) {
  return useSWR<StoredMessage[]>(conversationId ? messagesKey(conversationId) : null, fetcher);
}

/** Fresh from the server (used to build the history sent to the model). */
export function fetchMessages(conversationId: string) {
  return api<StoredMessage[]>(messagesKey(conversationId));
}

/** Upload an audio recording so it can be played back later; returns its id. */
export async function uploadFile(blob: Blob, filename: string): Promise<string> {
  const form = new FormData();
  form.append("file", blob, filename);
  return (await api<{ id: string }>("/api/files", { method: "POST", body: form })).id;
}

/** Audio blobs are uploaded first; the message then references them by fileId. */
export async function prepareAttachments(attachments: Attachment[]): Promise<Attachment[]> {
  return Promise.all(
    attachments.map(async ({ blob, ...a }) => (blob && !a.fileId ? { ...a, fileId: await uploadFile(blob, a.name) } : a)),
  );
}

export async function addMessage(msg: Omit<StoredMessage, "createdAt">) {
  const optimistic: StoredMessage = { ...msg, createdAt: Date.now() };
  await mutate<StoredMessage[]>(messagesKey(msg.conversationId), (list = []) => [...list, optimistic], {
    revalidate: false,
  });
  await mutate<Conversation[]>(
    CONVERSATIONS,
    (list = []) =>
      list
        .map((c) => (c.id === msg.conversationId ? { ...c, updatedAt: optimistic.createdAt } : c))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    { revalidate: false },
  );
  try {
    const { conversationId, ...body } = msg;
    await api(messagesKey(conversationId), { method: "POST", body: JSON.stringify(body) });
  } catch (err) {
    await mutate(messagesKey(msg.conversationId));
    throw err;
  }
}

export async function deleteMessage(conversationId: string, messageId: string) {
  await mutate<StoredMessage[]>(messagesKey(conversationId), (list = []) => list.filter((m) => m.id !== messageId), {
    revalidate: false,
  });
  try {
    await api(`/api/messages/${messageId}`, { method: "DELETE" });
  } catch (err) {
    await mutate(messagesKey(conversationId));
    throw err;
  }
}

// ---------- public auth config ----------

export function useAuthConfig() {
  return useSWR<{ allowSignups: boolean; private: boolean }>("/api/auth/config", fetcher);
}

// ---------- admin settings ----------

const ADMIN_SETTINGS = "/api/admin/settings";

export function useAdminSettings(enabled: boolean) {
  return useSWR<AdminSettings>(enabled ? ADMIN_SETTINGS : null, fetcher);
}

export async function setAllowSignups(allowSignups: boolean) {
  const settings = await api<AdminSettings>(ADMIN_SETTINGS, { method: "PATCH", body: JSON.stringify({ allowSignups }) });
  await mutate(ADMIN_SETTINGS, settings, { revalidate: false });
}

/** Create (id = null) or update a provider connection. */
export async function saveProvider(id: string | null, input: ProviderInput) {
  await api(id ? `/api/admin/providers/${id}` : "/api/admin/providers", {
    method: id ? "PATCH" : "POST",
    body: JSON.stringify(input),
  });
  await mutate(ADMIN_SETTINGS);
}

export async function removeProvider(id: string) {
  await api(`/api/admin/providers/${id}`, { method: "DELETE" });
  await mutate(ADMIN_SETTINGS);
}

export function testProvider(input: ProviderInput & { id?: string }) {
  return api<ProviderTestResult>("/api/admin/providers/test", { method: "POST", body: JSON.stringify(input) });
}

export async function setPrivateMode(adminsOnly: boolean) {
  const settings = await api<AdminSettings>(ADMIN_SETTINGS, { method: "PATCH", body: JSON.stringify({ adminsOnly }) });
  await mutate(ADMIN_SETTINGS, settings, { revalidate: false });
}
