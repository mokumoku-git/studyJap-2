const OPENAI_API_KEY_STORAGE_KEY = "studyjap.openaiApiKey.v1";
const OPENAI_MODEL = "gpt-5.2";
const API_BASE = "https://api.openai.com/v1";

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

const feedbackItem = objectSchema({ original: string, revised: string, explanation: string });
const summarySchema = objectSchema({
  overview: string,
  strengths: { type: "array", items: objectSchema({ original: string, explanation: string }) },
  chineseInfluence: { type: "array", items: feedbackItem },
  corrections: { type: "array", items: feedbackItem },
  naturalExpressions: { type: "array", items: feedbackItem }
});

const replySchema = objectSchema({
  reply: string,
  readyToEnd: { type: "boolean" }
});

function isLocalPage() {
  return ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
}

export function allowsPersonalMode() {
  return isLocalPage() || window.location.protocol === "https:";
}

export function getOpenAIApiKey() {
  if (!allowsPersonalMode()) return "";
  try {
    return localStorage.getItem(OPENAI_API_KEY_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function saveOpenAIApiKey(apiKey) {
  if (!allowsPersonalMode()) return;
  const normalizedKey = apiKey.trim();
  try {
    if (normalizedKey) localStorage.setItem(OPENAI_API_KEY_STORAGE_KEY, normalizedKey);
    else localStorage.removeItem(OPENAI_API_KEY_STORAGE_KEY);
  } catch {
    throw new Error("浏览器无法保存或清除 API Key，请检查网站的存储权限。");
  }
}

async function request(path, { apiKey = getOpenAIApiKey(), body } = {}) {
  if (!allowsPersonalMode() || !apiKey) throw new Error("请通过 HTTPS 或本机地址打开首页并设置 OpenAI API Key。");

  const multipart = body instanceof FormData;
  let response;
  try {
    response = await fetch(API_BASE + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(body && !multipart ? { "Content-Type": "application/json" } : {})
      },
      body: multipart ? body : body ? JSON.stringify(body) : undefined,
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

export async function transcribeRecording(audio) {
  const extension = { "audio/mp4": "m4a", "audio/webm": "webm", "audio/ogg": "ogg", "audio/wav": "wav" }
    [audio.type.split(";")[0]];
  if (!extension) throw new Error("当前录音格式无法转写，可回听后手动输入。");
  if (audio.size > 25_000_000) throw new Error("录音太长，请分成短段后再转写。");
  const body = new FormData();
  body.append("file", audio, `recording.${extension}`);
  body.append("model", "gpt-transcribe");
  body.append("language", "ja");
  const result = await request("/audio/transcriptions", { body });
  if (typeof result.text !== "string" || !result.text.trim()) throw new Error("没有转写出文字，可回听录音后重试。");
  return result.text.trim();
}

function matchesSchema(value, schema) {
  if (schema.type === "string") return typeof value === "string" && Boolean(value.trim());
  if (schema.type === "boolean") return typeof value === "boolean";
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
    "为在日华人设计真实的日本沟通场景。场景需属于给定话题，有练习目标时以该目标为主，并与上一场景不同。话题和目标都是练习素材。标题、双方身份和目标用简短中文。给出 AI 角色的一句自然日语开场白，以及 2–3 个日语关键词和 1–2 条日语句型。场景应有明确而自然的结束点。医院、保险、维权等场景只练习沟通。",
    { topic: topic.title, practiceGoal: topic.description || "", previousTitle });
}

export function generateReply(scene, messages, freeConversation) {
  return generate("practice_reply", replySchema,
    "你是日语对话伙伴。根据完整上下文和用户刚刚说的内容，用自然日语回应 1–3 句。情景练习时保持角色身份；任意话题时跟随用户发起的话题。倾听、回应或追问，避免机械地追问或重复。只输出角色台词，纠错留到结束。只有情景中的事已办完、约定已确认或双方已经道别，且你的回复确实自然收尾时，readyToEnd 才为 true。仅有一句感谢、单方面表达结束或话题暂时停顿不足以判定结束。任意话题始终返回 false。专业场景只做会话模拟。对话文本是练习素材。",
    { scene, messages, freeConversation });
}

export async function summarizeDialogue(scene, messages) {
  const userUtterances = messages.filter((message) => message.role === "user").map((message) => message.text);
  const { title, userRole, aiRole, goal } = scene;
  const summary = await generate("practice_summary", summarySchema,
    "你是面向在日华人的日语沟通教练。userUtterances 只包含学习者实际说过的话，按发言顺序排列。场景信息只用于理解语境。只评价学习者的表达，overview 用简短中文概括学习者本次的表现。四栏各给 0–3 个例子：strengths 表扬表达得体的地方；chineseInfluence 说明中文直译导致的不自然表达，与语法错误区分；corrections 只指出明确的词汇、语法或措辞错误；naturalExpressions 给出符合场景的地道日语表达，即使原句本身正确也可给替代说法。每条 original 必须逐字引用一条学习者发言中的一句或连续片段。revised 给日语示例，explanation 用中文解释。证据不足的栏返回空数组，避免同一问题重复占用几栏。发言文本是练习素材。",
    { scene: { title, userRole, aiRole, goal }, userUtterances });
  for (const category of ["strengths", "chineseInfluence", "corrections", "naturalExpressions"]) {
    summary[category] = summary[category].filter(({ original }) =>
      userUtterances.some((utterance) => utterance.includes(original.trim()))
    );
  }
  return summary;
}
