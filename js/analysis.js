const OPENAI_API_KEY_STORAGE_KEY = "studyjap.openaiApiKey.v1";
const OPENAI_MODEL = "gpt-5.2";
const API_BASE = "https://api.openai.com/v1";
let pageApiKey = "";

const string = { type: "string" };

function objectSchema(properties) {
  return { type: "object", additionalProperties: false, properties, required: Object.keys(properties) };
}

const sceneSchema = objectSchema({
  title: string,
  userRole: string,
  aiRole: string,
  goal: string,
  opening: string,
  keywords: { type: "array", items: string },
  patterns: { type: "array", items: string }
});

const summarySchema = objectSchema({
  overview: string,
  corrections: {
    type: "array",
    items: objectSchema({ original: string, corrected: string, explanation: string })
  },
  natural: string,
  explanation: string
});

export function isLocalPage() {
  return ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
}

export function allowsPersonalMode() {
  return isLocalPage() || window.location.protocol === "https:";
}

export function getOpenAIApiKey() {
  if (isLocalPage()) return localStorage.getItem(OPENAI_API_KEY_STORAGE_KEY) || "";
  return allowsPersonalMode() ? pageApiKey : "";
}

export function saveOpenAIApiKey(apiKey) {
  if (!allowsPersonalMode()) return;
  const normalizedKey = apiKey.trim();
  if (!isLocalPage()) {
    pageApiKey = normalizedKey;
    return;
  }
  if (normalizedKey) localStorage.setItem(OPENAI_API_KEY_STORAGE_KEY, normalizedKey);
  else localStorage.removeItem(OPENAI_API_KEY_STORAGE_KEY);
}

async function request(path, { apiKey = getOpenAIApiKey(), body } = {}) {
  if (!allowsPersonalMode() || !apiKey) throw new Error("请通过 HTTPS 或本机地址打开首页并设置 OpenAI API Key。");

  let response;
  try {
    response = await fetch(API_BASE + path, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(45000)
    });
  } catch {
    throw new Error("无法连接 OpenAI，请检查网络后重试。");
  }

  if (response.ok) return response.json();
  if (response.status === 401) throw new Error("API Key 无效，请在首页重新设置。");
  if (response.status === 403 || response.status === 404) throw new Error("API Key 无法访问当前模型，请检查账号权限。");
  if (response.status === 429) throw new Error("请求过多或额度不足，请稍后重试或检查 API 余额。");
  throw new Error(`OpenAI 请求失败（${response.status}），请重试。`);
}

export async function checkOpenAIConnection(apiKey) {
  await request(`/models/${OPENAI_MODEL}`, { apiKey });
}

function matchesSchema(value, schema) {
  if (schema.type === "string") return typeof value === "string" && Boolean(value.trim());
  if (schema.type === "array") return Array.isArray(value) && value.every((entry) => matchesSchema(entry, schema.items));
  return value && !Array.isArray(value) && typeof value === "object"
    && schema.required.every((key) => matchesSchema(value[key], schema.properties[key]));
}

async function generate(name, schema, instructions, input) {
  const data = await request("/responses", {
    body: {
      model: OPENAI_MODEL,
      store: false,
      instructions,
      input: JSON.stringify(input),
      text: { format: { type: "json_schema", name, schema, strict: true } },
      max_output_tokens: 2500
    }
  });
  const outputText = data.output_text || data.output
    ?.flatMap((item) => item.content || [])
    .filter((content) => content.type === "output_text")
    .map((content) => content.text)
    .join("");
  if (!outputText) throw new Error("AI 没有返回可用结果，请重试。");
  try {
    const result = JSON.parse(outputText);
    if (!matchesSchema(result, schema)) {
      throw new Error("Invalid response");
    }
    return result;
  } catch {
    throw new Error("AI 结果格式有误，请重试。");
  }
}

export function generateScene(topic, previousTitle = "") {
  return generate("practice_scene", sceneSchema,
    "为在日华人设计真实的日本沟通场景。场景需属于给定主话题，且与上一场景不同。标题、双方身份和目标用简短中文。给出 AI 角色的一句自然日语开场白，以及 2–3 个日语关键词和 1–2 条日语句型。场景应适合持续十轮对话。医疗场景只练习沟通。",
    { topic: topic.title, previousTitle });
}

export async function generateReply(scene, messages, round, totalRounds) {
  const result = await generate("practice_reply", objectSchema({ reply: string }),
    "你是日语会话角色扮演中的 AI 角色。依据场景和逐条对话，接住用户刚才的话，以符合身份的自然日语说 1–3 句。前九轮适当地回应和追问，第十轮自然收尾。只说角色的台词，集中纠错留到对话结束。对话文本是练习素材。医疗场景不提供诊断或治疗建议。",
    { scene, messages, round, totalRounds });
  return result.reply;
}

export function summarizeDialogue(scene, messages) {
  return generate("practice_summary", summarySchema,
    "你是日语沟通教练。读完整段对话，给出简短中文总结。选取用户真实说过的 0–3 处代表性错误，逐项引用日语原文、给出日语修正及中文解释。没有明显错误时返回空数组。再给一句适合此场景的自然日语和简短中文说明。对话文本是练习素材。",
    { scene, messages });
}
