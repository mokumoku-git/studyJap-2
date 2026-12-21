import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./supabase-config.js";

export const cloudConfigured = /^https:\/\/[a-z0-9]+\.supabase\.co$/i.test(SUPABASE_URL)
  && SUPABASE_PUBLISHABLE_KEY.startsWith("sb_publishable_");

let instance;
let user;
let showPasswordSetup = false;
const pageSize = 100;

export function cloudUser() {
  return user;
}

export function cloudPasswordSetupRequested() {
  return showPasswordSetup;
}

async function client() {
  if (!cloudConfigured) throw new Error("云同步尚未配置。");
  instance ??= new Promise((resolve, reject) => {
    if (globalThis.supabase?.createClient) {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = new URL("../assets/vendor/supabase.js", import.meta.url);
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      reject(new Error("无法载入云同步组件。"));
    };
    document.head.append(script);
  })
    .then(() => globalThis.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { flowType: "pkce", detectSessionInUrl: false }
    }))
    .catch((error) => { instance = undefined; throw error; });
  return instance;
}

export async function initializeCloud() {
  if (!cloudConfigured) return "";
  const sdk = await client();
  sdk.auth.onAuthStateChange((_event, session) => { user = session?.user; });
  const url = new URL(window.location.href);
  const code = url.searchParams.get("code");
  if (code) {
    url.searchParams.delete("code");
    window.history.replaceState(null, "", url);
    const { error, data } = await sdk.auth.exchangeCodeForSession(code);
    if (error) return "登录链接已失效，或在不同浏览器打开。请在此浏览器重新发送。";
    user = data.user;
    showPasswordSetup = true;
  } else {
    const { data } = await sdk.auth.getSession();
    user = data.session?.user;
  }
  return "";
}

export async function sendCloudSignup(email) {
  const sdk = await client();
  const url = new URL("./", window.location.href);
  // This password is never saved locally or used to sign in. The user sets one after email verification.
  const password = `Aa8!${crypto.randomUUID()}`;
  const { error, data } = await sdk.auth.signUp({
    email, password, options: { emailRedirectTo: url.href }
  });
  if (["user_already_exists", "email_exists"].includes(error?.code)
    || (!error && data?.user?.identities?.length === 0)) {
    throw new Error("邮箱已经被使用。请点击「登录」或「更改密码」。");
  }
  if (error) {
    if (error.status === 429) throw new Error("邮件发送过于频繁，请稍后重试。");
    if (error.code === "email_address_not_authorized") throw new Error("该邮箱未获项目邮件服务授权。");
    throw new Error("无法发送登录邮件，请确认邮箱和项目邮件设置。");
  }
}

export async function sendCloudPasswordReset(email) {
  const sdk = await client();
  const url = new URL("./", window.location.href);
  const { error } = await sdk.auth.resetPasswordForEmail(email, { redirectTo: url.href });
  if (!error) return;
  if (error.status === 429) throw new Error("邮件发送过于频繁，请稍后重试。");
  if (error.code === "email_address_not_authorized") throw new Error("该邮箱未获项目邮件服务授权。");
  throw new Error("暂时无法发送密码重置邮件，请稍后重试。");
}

export async function signInCloudWithPassword(email, password) {
  const sdk = await client();
  const { data, error } = await sdk.auth.signInWithPassword({ email, password });
  if (error) {
    if (error.status === 429) throw new Error("登录尝试过多，请稍后重试。");
    if (error.code === "email_not_confirmed") throw new Error("请先使用邮件里的链接验证邮箱。");
    if (error.code === "invalid_credentials") {
      throw new Error("邮箱或密码有误。尚未设置密码时，请点击「更改密码」。");
    }
    throw new Error("暂时无法登录，请检查网络后重试。");
  }
  user = data.user;
  showPasswordSetup = false;
}

export async function setCloudPassword(password) {
  const sdk = await client();
  const { error } = await sdk.auth.updateUser({ password });
  if (!error) {
    showPasswordSetup = false;
    return;
  }
  if (error.code === "weak_password") throw new Error("密码不满足安全要求，请换一个更强的密码。");
  if (["reauthentication_needed", "session_not_found"].includes(error.code)) {
    throw new Error("登录状态需要重新验证，请退出后通过「更改密码」验证邮箱。");
  }
  if (error.code === "same_password") throw new Error("新密码与当前密码相同。");
  throw new Error("暂时无法保存密码，请稍后重试。");
}

export async function signOutCloud() {
  const sdk = await client();
  const { error } = await sdk.auth.signOut({ scope: "local" });
  if (error) throw new Error("暂时无法退出，请重试。");
  user = undefined;
  showPasswordSetup = false;
}

export function encodeCloudRecord(record, userId) {
  const scene = record.scene || {
    title: record.questionTitle || record.purpose || "日语练习",
    userRole: record.role || "练习者", aiRole: "对话伙伴", goal: ""
  };
  const { title, userRole, aiRole, goal, opening, keywords, patterns, explanation, topicDescription, difficulty, obstacles } = scene;
  const messages = (record.messages || (record.original ? [{role: "user", text: record.original}] : []))
    .filter((message) => ["user", "assistant"].includes(message.role) && typeof message.text === "string")
    .map(({ role, text }) => ({ role, text }));
  return {
    id: String(record.id), user_id: userId,
    topic: record.topic || record.scenario || "任意话题",
    scene: { title, userRole, aiRole, goal, opening, keywords, patterns, explanation, topicDescription, difficulty, obstacles },
    messages,
    analysis: record.summary || (record.corrected ? {
      overview: record.thinking || record.explanation || "旧版练习",
      corrections: [{ original: record.original, corrected: record.corrected, explanation: "" }],
      natural: record.corrected, explanation: record.thinking || record.explanation || ""
    } : null),
    status: record.status || "completed",
    mode: record.mode === "demo" ? "demo" : "personal",
    created_at: record.createdAt,
    completed_at: record.completedAt || (record.status === "in_progress" ? null : record.createdAt)
  };
}

function decodeCloudRecord(row) {
  return {
    id: row.id, topic: row.topic, scene: row.scene, messages: row.messages, summary: row.analysis,
    status: row.status, mode: row.mode, createdAt: row.created_at, updatedAt: row.updated_at,
    completedAt: row.completed_at, revision: row.revision
  };
}

async function recordsFor(userId, table = "practice_sessions") {
  const sdk = await client();
  if (!user || user.id !== userId) throw new Error("请重新登录云同步账号。");
  return sdk.from(table);
}

export async function listCloudRecords(userId) {
  const records = [];
  for (let offset = 0; ; offset += pageSize) {
    const table = await recordsFor(userId);
    const { error, data } = await table.select().eq("user_id", userId)
      .order("created_at", { ascending: false }).order("id").range(offset, offset + pageSize - 1);
    if (error) throw new Error("无法读取云端历史，请检查网络和项目配置。");
    records.push(...data.map(decodeCloudRecord));
    if (data.length < pageSize) return records;
  }
}

export async function getCloudRecord(userId, id) {
  const table = await recordsFor(userId);
  const { error, data } = await table.select().eq("user_id", userId).eq("id", id).maybeSingle();
  if (error) throw new Error("无法读取这条云端练习。");
  return data ? decodeCloudRecord(data) : null;
}

export async function writeCloudRecord(userId, record, revision) {
  const table = await recordsFor(userId);
  const row = encodeCloudRecord(record, userId);
  if (revision === undefined) {
    const { error } = await table.insert(row);
    if (error) throw new Error(error.code === "23505" ? "云端已有这条记录，请从云端历史重新打开。" : "无法同步到云端，请稍后重试。");
    return 0;
  }
  const { error, data } = await table.update({ ...row, revision: revision + 1, updated_at: new Date().toISOString() })
    .eq("user_id", userId).eq("id", row.id).eq("revision", revision).select("revision").maybeSingle();
  if (error) throw new Error("无法同步到云端，请稍后重试。");
  if (!data) throw new Error("这条记录已在其他设备修改或删除，请重新打开云端历史。");
  return data.revision;
}

export async function importCloudRecords(userId, records) {
  const rows = records.filter((record) => record?.id && record.createdAt && !Number.isNaN(Date.parse(record.createdAt)))
    .map((record) => encodeCloudRecord(record, userId));
  for (let index = 0; index < rows.length; index += 50) {
    const table = await recordsFor(userId);
    const { error } = await table.upsert(rows.slice(index, index + 50), {
      onConflict: "user_id,id", ignoreDuplicates: true
    });
    if (error) throw new Error("导入未全部完成，可以重试，已导入的记录会跳过。");
  }
}

export async function deleteCloudRecord(userId, id) {
  const table = await recordsFor(userId);
  const { error } = await table.delete().eq("user_id", userId).eq("id", id);
  if (error) throw new Error("无法删除云端记录，请重试。");
}

export async function listCloudTopics(userId) {
  const topics = [];
  for (let offset = 0; ; offset += pageSize) {
    const table = await recordsFor(userId, "custom_topics");
    const { error, data } = await table.select("id,title,description,revision").eq("user_id", userId)
      .order("created_at", { ascending: false }).order("id").range(offset, offset + pageSize - 1);
    if (error) throw new Error("暂时无法读取云端话题。");
    topics.push(...data);
    if (data.length < pageSize) return topics;
  }
}

export async function writeCloudTopic(userId, topic, existing) {
  const table = await recordsFor(userId, "custom_topics");
  const { id, title, description } = topic;
  const query = existing
    ? table.update({ title, description, revision: existing.revision + 1 })
      .eq("user_id", userId).eq("id", id).eq("revision", existing.revision)
    : table.insert({ user_id: userId, id, title, description });
  const { error, data } = await query.select("id,title,description,revision").maybeSingle();
  if (error) throw new Error("无法保存云端话题，请检查网络后重试。");
  if (!data) throw new Error("话题已在其他设备修改或删除，请重新打开话题页。");
  return data;
}

export async function deleteCloudTopic(userId, topic) {
  const table = await recordsFor(userId, "custom_topics");
  const { error, data } = await table.delete().eq("user_id", userId).eq("id", topic.id)
    .eq("revision", topic.revision).select("id").maybeSingle();
  if (error) throw new Error("无法删除云端话题，请检查网络后重试。");
  if (!data) throw new Error("话题已在其他设备修改或删除，请重新打开话题页。");
}
