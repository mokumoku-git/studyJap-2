import {
  allowsPersonalMode, checkOpenAIConnection, generateReply, generateScene,
  getOpenAIApiKey, saveOpenAIApiKey, summarizeDialogue, transcribeRecording
} from "./analysis.js";
import { freeScene, getDemoReply, getDemoScene, getDemoSummary, isEndCommand, referenceTopics, topics } from "./questions.js";
import { currentRoute, navigate, setRenderer, startRouter } from "./router.js";
import { deleteRecord, getRecord, getRecords, saveRecord } from "./storage.js";
import { getCachedTopics, getTopics, removeTopic, saveTopic } from "./topic-storage.js";
import { card, chips, el, patternList, resultBlock, topbar } from "./ui.js";
import {
  cloudConfigured, cloudPasswordSetupRequested, cloudUser, deleteCloudRecord, getCloudRecord, importCloudRecords,
  initializeCloud, listCloudRecords, sendCloudSignup, sendCloudPasswordReset, setCloudPassword,
  signInCloudWithPassword, signOutCloud, writeCloudRecord
} from "./cloud.js";

const app = document.querySelector("#app");
let mode = "demo";
let connectionStatus = "";
let session;
let nextPractice;
let leaveScreen = () => {};
let microphoneOwner;
let cloudLoginNotice = "";
let cloudReady;
let appleSpeechFallback = false;
let speechAttemptCount = 0;
let recordingAttemptCount = 0;
const isAppleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const MAX_RECORDING_MS = 60_000;
const speechEvents = [];

function logSpeechEvent(attempt, event, detail = "") {
  const line = `${new Date().toISOString()} ${attempt} ${event}${detail ? ` ${detail}` : ""}`;
  speechEvents.push(line);
  if (speechEvents.length > 150) speechEvents.shift();
  console.info("[StudyJap speech]", line);
}

function speechDiagnostics() {
  const output = el("textarea", { className: "text-input", readonly: true, rows: "5", hidden: true, "aria-label": "语音诊断日志" });
  const status = el("p", { className: "status-line", role: "status" });
  const copy = button("复制语音日志", async () => {
    output.value = speechEvents.join("\n");
    if (!output.value) {
      status.textContent = "还没有语音日志。";
      return;
    }
    try {
      await navigator.clipboard.writeText(output.value);
      status.textContent = "语音日志已复制。";
      output.hidden = true;
    } catch {
      output.hidden = false;
      output.focus();
      output.select();
      status.textContent = "请手动复制这段日志。";
    }
  }, "text-button");
  return el("details", { className: "disclosure" }, [
    el("summary", { text: "语音诊断" }),
    copy, output, status
  ]);
}

function logAudioError(operation, code) {
  console.warn("[StudyJap audio]", operation, code);
}

function pauseSpeechPlayback() {
  const voice = window.speechSynthesis;
  if (voice?.speaking || voice?.pending) voice.cancel();
}

function render(route = currentRoute()) {
  leaveScreen();
  leaveScreen = () => {};
  app.replaceChildren();

  if (route === "/topics") renderTopics();
  else if (route === "/practice") renderPractice();
  else if (route === "/cloud") renderCloud();
  else if (route.startsWith("/cloud/result/") || route.startsWith("/result/")) {
    const fromCloud = route.startsWith("/cloud/result/");
    try {
      renderResult(decodeURIComponent(route.split("/").at(-1)), fromCloud);
    } catch {
      navigate(fromCloud ? "/cloud" : "/history");
    }
  }
  else if (route === "/history") renderHistory();
  else renderHome();
}

function screen(children, className = "") {
  const main = el("main", { className: `screen ${className}`.trim() }, children);
  app.append(main);
  return main;
}

function button(text, onClick, className = "ghost-button", options = {}) {
  return el("button", { type: "button", text, onClick, className, ...options });
}

async function renderHome() {
  const banner = el("img", { className: "home-sakura", src: "./assets/images/sakura-banner.jpg", alt: "春日绽放的浅粉色樱花" });
  const status = el("p", { className: "status-line", role: "status", text: cloudConfigured ? "正在检查邮箱登录状态…" : "" });
  const controls = el("div", { className: "stack" });
  const demoButton = button("体验 Demo", () => {
    mode = "demo";
    navigate("/topics");
  }, "ghost-button");
  const main = screen([banner, status, controls, demoButton], "home");

  await cloudReady;
  if (!main.isConnected) return;
  status.textContent = cloudLoginNotice;
  const account = cloudUser();
  if (cloudConfigured && !account) {
    controls.append(emailLoginCard(status));
    return;
  }

  const supportsAI = allowsPersonalMode();
  const startButton = button("进入 AI 练习", () => {
    mode = "personal";
    navigate("/topics");
  }, "primary-button", { disabled: !getOpenAIApiKey() });
  controls.append(card([
    el("h2", { className: "section-title", text: "AI 运行模式" }),
    account && el("p", { className: "status-line", text: `已登录 · ${account.email}` }),
    supportsAI ? createApiKeyControls(startButton, demoButton) : el("p", {
      className: "prompt-copy",
      text: "请通过 HTTPS 或本机地址打开首页来使用 AI 练习。"
    }),
    supportsAI && startButton
  ], "stack"));
  if (account) controls.append(passwordSettings(account.email), button("云同步", () => navigate("/cloud"), "text-button"));
}

function emailLoginCard(status) {
  const email = el("input", {
    id: "cloud-email", name: "email", className: "api-key-input", type: "email", required: true, autocomplete: "username"
  });
  const password = el("input", {
    name: "password", type: "password", className: "api-key-input", autocomplete: "current-password",
    "aria-label": "账号密码", placeholder: "输入账号密码", hidden: true
  });
  async function sendEmail(reset) {
    if (!email.reportValidity()) return;
    setBusy(true);
    status.textContent = reset ? "正在发送密码重置邮件…" : "正在发送注册确认邮件…";
    try {
      if (reset) {
        await sendCloudPasswordReset(email.value.trim());
        status.textContent = "若邮箱已注册，请查收重置邮件，在这个浏览器打开链接后设置新密码。";
      } else {
        await sendCloudSignup(email.value.trim());
        status.textContent = "请查收注册邮件，在这个浏览器打开链接后设置密码。";
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      setBusy(false);
    }
  }
  const send = button("发送登录链接", () => sendEmail(false), "primary-button");
  const reset = button("更改密码", () => sendEmail(true), "text-button");
  const login = el("button", { type: "submit", className: "ghost-button", text: "登录", onClick: (event) => {
    if (!password.hidden) return;
    event.preventDefault();
    showPassword();
  } });
  function setBusy(busy) {
    for (const field of [send, login, reset, email, password]) field.disabled = busy;
  }
  function showPassword() {
    password.hidden = false;
    password.required = true;
    password.focus();
    status.textContent = "请输入邮箱和密码。忘记密码时可以点击「更改密码」。";
  }

  return card([
    el("h2", { className: "section-title", text: "邮箱注册或登录" }),
    el("form", { className: "stack", onSubmit: async (event) => {
      event.preventDefault();
      if (password.hidden) {
        showPassword();
        return;
      }
      if (!password.value) return;
      setBusy(true);
      status.textContent = "正在登录…";
      try {
        await signInCloudWithPassword(email.value.trim(), password.value);
        cloudLoginNotice = "";
        if (status.isConnected) render();
      } catch (error) {
        status.textContent = error.message;
      } finally {
        password.value = "";
        setBusy(false);
      }
    } }, [
      el("label", { text: "邮箱", for: "cloud-email" }),
      email,
      password,
      el("p", { className: "status-line", text: "登录后即可设置 OpenAI API Key，并同步对话文字与分析。" }),
      el("div", { className: "two-actions" }, [send, login]),
      reset
    ])
  ], "stack");
}

function passwordSettings(email) {
  const password = el("input", {
    type: "password", name: "password", className: "api-key-input", autocomplete: "new-password",
    "aria-label": "新账号密码", placeholder: "输入至少 8 位的新密码", minlength: "8", required: true
  });
  const save = el("button", { type: "submit", className: "ghost-button", text: "保存密码" });
  const status = el("p", { className: "status-line", role: "status" });
  return el("details", { className: "disclosure", open: cloudPasswordSetupRequested() }, [
    el("summary", { text: "更改密码" }),
    el("form", { className: "stack", onSubmit: async (event) => {
      event.preventDefault();
      if (password.value.length < 8) return;
      save.disabled = true;
      password.disabled = true;
      status.textContent = "正在保存密码…";
      try {
        await setCloudPassword(password.value);
        password.value = "";
        status.textContent = "密码已保存。下次可使用邮箱和密码登录。";
      } catch (error) {
        status.textContent = error.message;
      } finally {
        save.disabled = false;
        password.disabled = false;
      }
    } }, [
      el("input", { type: "text", name: "email", value: email, autocomplete: "username", hidden: true }),
      password, save, status
    ])
  ]);
}

function createApiKeyControls(startButton, demoButton) {
  const input = el("input", {
    className: "api-key-input", type: "password", placeholder: "输入或更换 OpenAI API Key",
    autocomplete: "off", "aria-label": "OpenAI API Key", required: true
  });
  const status = el("p", {
    className: "status-line", role: "status",
    text: getOpenAIApiKey() ? connectionStatus || "API Key 已保存" : "未连接"
  });
  const saveButton = el("button", { className: "primary-button", type: "submit", text: "验证并进入 AI" });
  const clearButton = button("清除", () => {
    try {
      saveOpenAIApiKey("");
    } catch (error) {
      status.textContent = error.message;
      return;
    }
    connectionStatus = "";
    input.value = "";
    status.textContent = "API Key 已清除";
    clearButton.disabled = true;
    startButton.disabled = true;
  }, "text-button", { disabled: !getOpenAIApiKey() });

  const form = el("form", { className: "stack", onSubmit: async (event) => {
    event.preventDefault();
    const key = input.value.trim();
    if (!key) {
      status.textContent = "请输入 API Key。";
      return;
    }
    for (const control of [saveButton, clearButton, input, startButton, demoButton]) control.disabled = true;
    status.textContent = "正在验证连接…";
    try {
      await checkOpenAIConnection(key);
      if (!form.isConnected) return;
      saveOpenAIApiKey(key);
      connectionStatus = "已连接";
      input.value = "";
      status.textContent = connectionStatus;
      mode = "personal";
      navigate("/topics");
    } catch (error) {
      status.textContent = error.message;
    } finally {
      for (const control of [saveButton, input, demoButton]) control.disabled = false;
      startButton.disabled = !getOpenAIApiKey();
      clearButton.disabled = !getOpenAIApiKey();
    }
  } }, [
    status,
    input,
    el("div", { className: "two-actions" }, [saveButton, clearButton]),
    el("p", {
      className: "status-line",
      text: "验证成功后，Key 会保存在当前浏览器。共用设备上可在此清除。"
    })
  ]);

  return form;
}

async function renderTopics() {
  const status = el("p", { className: "status-line", role: "status" });
  const body = el("div", { className: "stack" });
  const main = screen([
    topbar("选择话题", () => navigate("/")),
    el("p", { className: "status-line", text: mode === "demo" ? "Demo · 本地预设对话" : "个人练习 · OpenAI 在线对话" }),
    body,
    status,
    button("历史记录", () => navigate("/history"), "text-button"),
    button("云同步", () => navigate("/cloud"), "text-button")
  ]);

  await cloudReady;
  if (!main.isConnected) return;
  const owner = cloudUser()?.id;
  let myTopics = getCachedTopics(owner);
  let loading = !!owner;
  let busy = false;
  let editing;

  const resume = session?.mode === mode && session.cloudOwner === owner && !session.record
    ? button(`继续练习 · ${session.scene.title}`, () => navigate("/practice"))
    : null;
  const free = topicButton(freeScene.title, "你先开口，想聊什么都可以", () => start(null), "topic-button free-topic");
  const normal = el("input", { type: "radio", name: "scenario-difficulty", value: "normal", checked: true });
  const challenge = el("input", { type: "radio", name: "scenario-difficulty", value: "challenge" });
  const difficultyPicker = el("fieldset", { className: "scenario-modes" }, [
    el("legend", { text: "情景练习模式" }),
    el("div", { className: "two-actions" }, [
      el("label", { className: "scenario-mode" }, [normal, "正常模式"]),
      el("label", { className: "scenario-mode" }, [challenge, "应变模式"])
    ])
  ]);
  const list = el("div", { className: "topic-list", "aria-live": "polite" });
  const add = button("＋ 添加话题", () => openEditor(), "primary-button add-topic");
  const title = el("input", { className: "api-key-input", type: "text", maxlength: "40", required: true, placeholder: "例如：跟上司商量调班" });
  const description = el("input", { className: "api-key-input", type: "text", maxlength: "100", placeholder: "例如：想把周五的班换到周四" });
  const remove = button("删除话题", async () => {
    if (!editing || !window.confirm(`删除「${editing.title}」？已有练习记录会保留。`)) return;
    await changeTopics(() => removeTopic(owner, myTopics, editing), "话题已删除。");
  }, "text-button");
  const save = el("button", { className: "primary-button", type: "submit", text: "保存话题" });
  const cancel = button("取消", () => {
    form.hidden = true;
    add.focus();
  }, "text-button");
  const form = el("form", { className: "card stack", hidden: true, onSubmit: async (event) => {
    event.preventDefault();
    const name = title.value.trim();
    if (!name) {
      status.textContent = "请输入话题名称。";
      title.focus();
      return;
    }
    const topic = { id: editing?.id || crypto.randomUUID(), title: name, description: description.value.trim() };
    await changeTopics(() => saveTopic(owner, myTopics, topic, editing), "话题已保存。");
  } }, [
    el("label", { className: "stack" }, ["话题名称", title]),
    el("label", { className: "stack" }, ["练习目标（可选）", description]),
    el("div", { className: "topic-form-actions" }, [remove, cancel, save])
  ]);

  const references = referenceTopics.map((topic) =>
    button(topic.title, () => openEditor(null, topic.title), "ghost-button"));
  body.append(
    ...[resume, free].filter(Boolean),
    el("section", { className: "stack" }, [
      el("div", { className: "topic-heading" }, [
        el("h2", { className: "section-title", text: "我的话题" }), add
      ]),
      form, difficultyPicker, list
    ]),
    el("section", { className: "stack" }, [
      el("h2", { className: "section-title", text: "参考话题" }),
      el("div", { className: "topic-references" }, references)
    ])
  );
  refreshList();
  if (owner) {
    try {
      myTopics = await getTopics(owner);
    } catch {
      status.textContent = "暂时无法读取云端话题，已显示此设备的缓存。";
    } finally {
      loading = false;
      if (main.isConnected) refreshList();
    }
  }

  function openEditor(topic, reference = "") {
    editing = topic;
    title.value = topic?.title || reference;
    description.value = topic?.description || "";
    remove.hidden = !topic;
    status.textContent = "";
    form.hidden = false;
    title.focus();
  }

  function refreshControls() {
    for (const control of [free, resume, normal, challenge, ...list.querySelectorAll(".topic-button")].filter(Boolean)) {
      control.disabled = busy;
    }
    for (const control of [add, ...references, ...list.querySelectorAll(".topic-edit"), title, description, save, remove, cancel]) {
      control.disabled = busy || loading;
    }
  }

  function refreshList() {
    list.replaceChildren();
    if (!myTopics.length) {
      list.append(card([el("p", { className: "status-line", text: loading ? "正在读取话题…" : "还没有自己的话题。" })]));
    } else {
      for (const topic of myTopics) {
        list.append(el("div", { className: "custom-topic" }, [
          topicButton(topic.title, topic.description, () => start(topic)),
          button("编辑", () => openEditor(topic), "text-button topic-edit", { "aria-label": `编辑 ${topic.title}` })
        ]));
      }
    }
    refreshControls();
  }

  async function changeTopics(operation, message) {
    if (busy || loading) return;
    busy = true;
    refreshControls();
    try {
      myTopics = await operation();
      form.hidden = true;
      refreshList();
      status.textContent = message;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      refreshControls();
      if (form.hidden && main.isConnected) add.focus();
    }
  }

  async function start(topic) {
    if (busy) return;
    if (mode === "personal" && !getOpenAIApiKey()) {
      status.textContent = "请返回首页设置 API Key，或体验 Demo。";
      return;
    }
    const practiceMode = mode;
    if (!topic) {
      beginPractice(null, freeScene, practiceMode);
      return;
    }
    const difficulty = challenge.checked ? "challenge" : "normal";
    busy = true;
    refreshControls();
    status.textContent = "正在准备场景…";
    try {
      const scene = practiceMode === "personal"
        ? await generateScene(topic, "", difficulty)
        : getDemoScene(topic, "", difficulty);
      if (main.isConnected && currentRoute() === "/topics") beginPractice(topic, scene, practiceMode);
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      refreshControls();
    }
  }
}

function topicButton(title, description, start, className = "topic-button") {
  const choice = button("", start, className);
  choice.append(el("strong", { text: title }));
  if (description) choice.append(el("span", { text: description }));
  return choice;
}

function beginPractice(topic, scene, practiceMode) {
  session = {
    id: crypto.randomUUID(),
    topic, scene: topic ? { ...scene, topicDescription: topic.description || "" } : scene, mode: practiceMode,
    messages: scene.opening ? [{ role: "assistant", text: scene.opening }] : [],
    recordings: [],
    draft: "", round: 0, startedAt: new Date().toISOString(),
    cloudOwner: cloudUser()?.id
  };
  navigate("/practice");
}

function syncPractice(practice) {
  if (!practice.cloudOwner) return;
  const record = practice.record || {
    id: practice.id, createdAt: practice.startedAt, mode: practice.mode,
    topic: practice.topic?.title || freeScene.title, scene: practice.scene,
    messages: [...practice.messages], status: "in_progress"
  };
  if (practice.record) {
    practice.cloudSaving = true;
    practice.refreshCloudStatus?.();
  }
  practice.cloudQueue = (practice.cloudQueue || Promise.resolve()).then(async () => {
    try {
      practice.cloudRevision = await writeCloudRecord(practice.cloudOwner, record, practice.cloudRevision);
      practice.cloudError = "";
      if (record.summary) practice.synced = true;
    } catch (error) {
      practice.cloudError = error.message;
    }
    if (record.summary) practice.cloudSaving = false;
    practice.refreshSyncStatus?.();
    practice.refreshCloudStatus?.();
  });
}

function resumeCloudPractice(record, owner) {
  if (record.mode === "personal" && !getOpenAIApiKey()) {
    throw new Error("请先在首页设置这一设备的 OpenAI API Key，再继续 AI 练习。");
  }
  if (session?.id === record.id && session.cloudOwner === owner && !session.finished
    && (session.cloudRevision ?? -1) >= record.revision) {
    navigate("/practice");
    return;
  }
  mode = record.mode;
  const topic = Object.hasOwn(record.scene, "topicDescription")
    ? { title: record.topic, description: record.scene.topicDescription }
    : topics.find((choice) => choice.title === record.topic)
      || (record.topic === freeScene.title ? null : { title: record.topic, description: "" });
  session = {
    id: record.id, scene: record.scene, topic, mode, messages: [...record.messages], recordings: [],
    startedAt: record.createdAt, draft: "", round: record.messages.filter((message) => message.role === "user").length,
    cloudOwner: owner, cloudRevision: record.revision
  };
  navigate("/practice");
}

function dialogueLine(message, scene) {
  const isUser = message.role === "user";
  return el("li", { className: `dialogue-line ${isUser ? "from-user" : ""}`.trim() }, [
    el("span", { className: "speaker", text: isUser ? `你 · ${scene.userRole}` : scene.aiRole }),
    el("p", { className: "bubble", text: message.text, lang: "ja" })
  ]);
}

function dialogueList(messages, scene, live = false) {
  return el("ol", { className: "dialogue", role: live ? "log" : null, tabindex: "0", "aria-label": "日语对话" },
    messages.map((message) => dialogueLine(message, scene)));
}

function renderPractice() {
  const practice = session;
  if (!practice || practice.record) {
    navigate(practice?.record ? `/result/${practice.id}` : "/topics");
    return;
  }
  const { scene, topic } = practice;
  const isFree = !topic;
  const log = dialogueList(practice.messages, scene, true);
  const progress = el("p", { className: "status-line", role: "status" });
  const input = el("textarea", {
    className: "text-input", rows: "2", placeholder: "输入日语…", lang: "ja",
    "aria-label": "你的日语回复", onInput: () => { practice.draft = input.value; }
  });
  input.value = practice.draft;

  const status = el("p", { className: "status-line", role: "status" });
  const syncStatus = el("p", { className: "status-line", role: "status" });
  const send = el("button", { className: "primary-button send-button", type: "submit", text: "发送" });
  const speech = createSpeechRecognitionControls(input, updateControls, () => recorder.pausePlayback(), isFree ? endFromSpeech : null);
  const recorder = createRecorderControls(practice.recordings, updateControls, practice.mode === "personal" ? (text) => {
    input.value = [input.value.trim(), text].filter(Boolean).join(" ");
    input.dispatchEvent(new Event("input"));
    if (isFree) endFromSpeech();
  } : null);
  const preferRecordedVoice = isAppleMobile && practice.mode === "personal" && recorder.canRecord();
  const fallbackVoice = button("录音并转写", () => {
    if (recorder.canStopVoiceRecording()) recorder.stopVoiceRecording();
    else recorder.startVoiceRecording(speech.status);
  }, `${preferRecordedVoice ? "primary-button" : "ghost-button"} voice-button`, { hidden: true });
  const transcribePending = button("转写刚才的录音", () => recorder.transcribePendingVoice(), "ghost-button", { hidden: true });
  const fallbackNotice = el("p", {
    className: "status-line", hidden: true, role: "status"
  });
  const composer = el("form", { className: "composer stack", onSubmit: sendReply }, [
    input,
    el("div", { className: "two-actions" }, [preferRecordedVoice ? fallbackVoice : speech.button, send]),
    preferRecordedVoice ? speech.button : fallbackVoice,
    transcribePending,
    fallbackNotice,
    speech.status
  ]);
  const endHint = el("p", { className: "status-line", role: "status" });
  const summaryButton = button("结束并分析", () => endPractice(), "ghost-button");

  function updateControls() {
    const finished = !!practice.finished;
    progress.textContent = `${practice.mode === "demo" ? "Demo · " : ""}已完成 ${practice.round} 轮`;
    log.hidden = practice.messages.length === 0;
    endHint.textContent = !finished && practice.readyToEnd
      ? "这段对话可以收尾。你可以继续聊，也可以结束并分析。"
      : "";
    composer.hidden = finished;
    const waiting = !!practice.pending || finished;
    const recording = recorder.isBusy();
    const recordedVoiceAvailable = preferRecordedVoice
      || (appleSpeechFallback && practice.mode === "personal" && recorder.canRecord());
    fallbackVoice.hidden = !recordedVoiceAvailable;
    fallbackNotice.hidden = !(recordedVoiceAvailable || appleSpeechFallback);
    const fallbackMessage = recordedVoiceAvailable
      ? "说完请点「停止并转写」。音频会发送给 OpenAI，并计入 API 用量。"
      : "本次浏览器识别已中断。可使用键盘上的麦克风，或完全退出 Safari 或主屏幕应用后再试。";
    if (fallbackNotice.textContent !== fallbackMessage) fallbackNotice.textContent = fallbackMessage;
    fallbackVoice.textContent = recorder.canStopVoiceRecording() ? "停止并转写" : "录音并转写";
    fallbackVoice.disabled = waiting || speech.listening() || (recording && !recorder.canStopVoiceRecording());
    transcribePending.hidden = !recorder.hasPendingVoice();
    transcribePending.disabled = waiting || speech.listening() || recording;
    input.disabled = waiting || speech.listening();
    speech.button.disabled = waiting || recording || speech.stopping();
    recorder.setBlocked(waiting || speech.listening());
    send.disabled = input.disabled || recording;
    summaryButton.textContent = finished ? "重试生成总结" : "结束并分析";
    summaryButton.hidden = finished && !!practice.pending;
    summaryButton.disabled = !!practice.pending || recording || speech.listening();
    status.textContent = practice.pending || practice.error || "";
    practice.refreshSyncStatus();
  }

  function endPractice() {
    if (practice.pending || speech.listening() || recorder.isBusy() || practice.record) return;
    if (!practice.finished) {
      const draft = input.value.trim();
      if (draft && !(isFree && isEndCommand(draft))) {
        practice.messages.push({ role: "user", text: draft });
      }
      if (!practice.messages.some((message) => message.role === "user")) {
        practice.error = "请先用日语说一句，再结束分析。";
        updateControls();
        return;
      }
      practice.draft = "";
      practice.finished = true;
      practice.completedAt = new Date().toISOString();
      practice.refresh();
    }
    finishPractice(practice, updateControls);
  }

  function endFromSpeech() {
    if (isEndCommand(input.value)) endPractice();
  }

  async function sendReply(event) {
    event.preventDefault();
    if (practice.pending || speech.listening() || recorder.isBusy() || practice.finished) return;
    const text = input.value.trim();
    if (!text) {
      practice.error = "请输入或转写一句日语。";
      updateControls();
      input.focus();
      return;
    }

    if (isFree && isEndCommand(text)) {
      endPractice();
      return;
    }

    practice.pending = "对方正在回复…";
    practice.error = "";
    updateControls();
    const userMessage = { role: "user", text };
    try {
      const reply = practice.mode === "personal"
        ? await generateReply(scene, [...practice.messages, userMessage], isFree)
        : getDemoReply(topic, practice.round, scene.difficulty, text);
      const aiMessage = { role: "assistant", text: reply.reply };
      practice.readyToEnd = !isFree && reply.readyToEnd;
      practice.messages.push(userMessage, aiMessage);
      practice.round += 1;
      practice.draft = "";
      syncPractice(practice);
    } catch (error) {
      practice.error = error.message;
    }
    practice.pending = "";
    practice.refresh?.();
    if (log.isConnected && document.activeElement === document.body) input.focus();
  }

  practice.refresh = () => {
    const renderedCount = log.children.length;
    log.append(...practice.messages.slice(renderedCount).map((message) => dialogueLine(message, scene)));
    input.value = practice.draft;
    log.scrollTop = log.scrollHeight;
    updateControls();
  };
  practice.refreshSyncStatus = () => { syncStatus.textContent = practice.cloudError || ""; };
  function releaseCapture(event) {
    speech.cancel(event.type, "语音识别已停止，可以重新开始。");
    recorder.cancel("录音已停止，可以重新开始。");
  }
  function onVisibilityChange(event) {
    if (document.hidden) releaseCapture(event);
  }
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pagehide", releaseCapture);
  leaveScreen = () => {
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pagehide", releaseCapture);
    speech.dispose();
    recorder.dispose();
    practice.refresh = undefined;
    practice.refreshSyncStatus = undefined;
  };

  screen([
    topbar("日语对话", () => navigate("/topics")),
    card([
      progress,
      el("h2", { className: "prompt-title", text: scene.title }),
      !isFree && el("p", {
        className: "status-line",
        text: `${scene.difficulty === "challenge" ? "应变模式" : "正常模式"} · ${scene.userRole} → ${scene.aiRole}`
      }),
      el("p", { className: "prompt-copy", text: isFree ? scene.goal : `你的目标是${scene.goal}` })
    ], "prompt"),
    !isFree && el("details", { className: "disclosure" }, [
      el("summary", { text: "关键词与句型提示" }),
      el("div", { className: "stack", lang: "ja" }, [chips(scene.keywords), patternList(scene.patterns)])
    ]),
    log,
    composer,
    el("details", { className: "disclosure" }, [
      el("summary", { text: "录音与回放" }),
      recorder.controls
    ]),
    speechDiagnostics(),
    status,
    syncStatus,
    endHint,
    summaryButton
  ], "practice");
  updateControls();
  log.scrollTop = log.scrollHeight;
}

async function finishPractice(practice, refresh) {
  if (practice.pending || practice.record) return;
  practice.pending = "正在整理练习总结…";
  practice.error = "";
  refresh();
  try {
    practice.summary ??= practice.mode === "personal"
      ? await summarizeDialogue(practice.scene, practice.messages)
      : getDemoSummary(practice.scene);
    const record = {
      id: practice.id, createdAt: practice.startedAt, completedAt: practice.completedAt, mode: practice.mode,
      topic: practice.topic?.title || freeScene.title,
      scene: practice.scene, messages: practice.messages,
      summary: practice.summary, recordings: practice.recordings
    };
    try {
      await saveRecord(record);
    } catch {
      throw new Error("无法保存历史记录。请检查浏览器存储空间后重试。");
    }
    practice.record = record;
    syncPractice(practice);
    if (practice === session) {
      nextPractice = practice.topic
        ? { recordId: record.id, mode: practice.mode, topic: practice.topic,
            previousTitle: practice.scene.title, difficulty: practice.scene.difficulty || "normal" }
        : undefined;
      if (currentRoute() === "/practice") navigate(`/result/${record.id}`);
      if (nextPractice) prepareNext(nextPractice);
    }
  } catch (error) {
    practice.error = error.message;
  } finally {
    practice.pending = "";
    practice.refresh?.();
  }
}

async function prepareNext(next) {
  if (next.pending || next.scene) return;
  next.pending = true;
  next.error = "";
  next.refresh?.();
  try {
    next.scene = next.mode === "personal"
      ? await generateScene(next.topic, next.previousTitle, next.difficulty)
      : getDemoScene(next.topic, next.previousTitle, next.difficulty);
    if (next.scene.title === next.previousTitle) {
      next.scene = null;
      throw new Error("下一场景与本次相同，请重新生成。");
    }
  } catch (error) {
    next.error = error.message;
  } finally {
    next.pending = false;
    next.refresh?.();
  }
}

function createSpeechRecognitionControls(input, refresh, pausePlayback, onEndCommand) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const speechLabel = isAppleMobile ? "浏览器语音识别" : "语音输入";
  const useSpokenCue = isAppleMobile && !!Recognition
    && !!window.speechSynthesis && typeof window.SpeechSynthesisUtterance === "function";
  const status = el("p", { className: "status-line", role: "status" });
  let session;

  const control = button(speechLabel, () => {
    if (!Recognition) {
      status.textContent = "浏览器不支持网页语音识别，可使用键盘上的麦克风或文字输入。";
      return;
    }
    if (session) {
      session.stop();
      return;
    }
    if (microphoneOwner) {
      status.textContent = "麦克风正在释放，请稍后再试。";
      return;
    }
    let recognition;
    try {
      recognition = new Recognition();
      recognition.lang = "ja-JP";
      recognition.continuous = false;
      recognition.interimResults = true;
    } catch (error) {
      logAudioError("recognition.create", error.name);
      status.textContent = "无法初始化识别，请重试或使用键盘上的麦克风。";
      return;
    }

    const listeners = new AbortController();
    const prefix = input.value;
    const active = { stop, cancel, stopping: false, waitingForNativeEnd: false };
    const attempt = `recognition#${++speechAttemptCount}`;
    let problem = "";
    let final = false;
    let finalReceived = false;
    let transcript = "";
    let timer;
    let releaseTimer;
    let cue;
    let started = false;
    session = active;
    microphoneOwner = active;
    const safariVersion = navigator.userAgent.match(/\bVersion\/([\d.]+).*?\bSafari\//)?.[1] || "unavailable";
    const standalone = !!(navigator.standalone || window.matchMedia?.("(display-mode: standalone)")?.matches);
    logSpeechEvent(attempt, "begin", [
      useSpokenCue ? "ios-cue" : "browser",
      `ctor=${Recognition === window.SpeechRecognition ? "unprefixed" : "webkit"}`,
      `same=${window.SpeechRecognition === window.webkitSpeechRecognition}`,
      `safariVersionInUA=${safariVersion}`,
      `standalone=${standalone}`
    ].join(" "));
    pauseSpeechPlayback();
    pausePlayback();
    control.textContent = "停止识别";
    status.textContent = "正在开启语音识别…";
    refresh();

    function setTimeoutForCapture(delay, message, code) {
      clearTimeout(timer);
      timer = setTimeout(() => {
        logSpeechEvent(attempt, "timeout", code);
        if (isAppleMobile && code === "no-result") appleSpeechFallback = true;
        cancel(code, message);
        if (code === "final" && final && !problem) onEndCommand?.();
      }, delay);
    }

    function release() {
      clearTimeout(releaseTimer);
      listeners.abort();
      if (microphoneOwner === active) microphoneOwner = undefined;
    }

    function reset(message) {
      clearTimeout(timer);
      session = undefined;
      control.textContent = speechLabel;
      status.textContent = message;
      refresh();
    }

    function onEnd() {
      release();
      if (session !== active) return;
      if (!transcript.trim() && !problem) logAudioError("recognition.end", "no-result");
      reset(problem || (transcript.trim()
        ? "识别已结束，发送前可以编辑。"
        : "没有识别到语音，请重试或使用键盘上的麦克风。"));
      if (final && !problem) onEndCommand?.();
    }

    function cancel(reason, message, update = true) {
      if (session !== active) return;
      logSpeechEvent(attempt, "cancel", reason);
      clearTimeout(timer);
      session = undefined;
      // Safari can deliver end asynchronously, or omit it after interruption.
      releaseTimer = setTimeout(release, 700);
      try {
        if (cue) {
          cue.onend = null;
          cue.onerror = null;
          window.speechSynthesis.cancel();
          release();
        } else if (started && !(useSpokenCue && finalReceived)) {
          logSpeechEvent(attempt, "abort()", reason);
          if (useSpokenCue && reason !== "leave-practice") {
            appleSpeechFallback = true;
            logSpeechEvent(attempt, "fallback", "本次识别已中断，当前页面改用备用转写");
          }
          recognition.abort();
        } else {
          if (started) {
            logSpeechEvent(attempt, "released without abort", reason);
            if (reason === "final") {
              appleSpeechFallback = true;
              logSpeechEvent(attempt, "mic-release-unverified");
              const watch = new AbortController();
              for (const name of ["audioend", "end"]) {
                recognition.addEventListener(name, () => logSpeechEvent(attempt, `late-${name}`), {
                  once: true, signal: watch.signal
                });
              }
              setTimeout(() => watch.abort(), 15000);
            }
          }
          release();
        }
      } catch (error) {
        logAudioError("recognition.abort", error.name);
      }
      if (update) reset(message);
    }

    function stop() {
      if (active.stopping) return;
      if (useSpokenCue && started) {
        status.textContent = "请停顿一下，识别会自动结束。";
        return;
      }
      if (cue) {
        cancel("cue-click", "已取消语音识别，可以重新开始。");
        return;
      }
      active.stopping = true;
      status.textContent = "正在结束识别…";
      refresh();
      setTimeoutForCapture(2500, "识别未正常结束，可以重新开始。", "stop");
      try {
        logSpeechEvent(attempt, "stop()", "button");
        recognition.stop();
      } catch (error) {
        logAudioError("recognition.stop", error.name);
        cancel("stop-error", "无法停止识别，已有文字仍可编辑。");
      }
    }

    function listen(event, handler) {
      recognition.addEventListener(event, handler, { signal: listeners.signal });
    }

    for (const event of ["audiostart", "soundstart", "speechstart", "speechend", "soundend", "audioend", "nomatch"]) {
      listen(event, () => logSpeechEvent(attempt, event));
    }
    listen("start", () => {
      logSpeechEvent(attempt, "start");
      if (session === active && !active.stopping) status.textContent = "正在识别日语，请说一句。";
    });
    listen("result", (event) => {
      if (session !== active) return;
      const results = Array.from(event.results);
      transcript = results.map((result) => result[0]?.transcript || "").join("");
      final = results.length > 0 && results.every((result) => result.isFinal);
      finalReceived ||= final;
      logSpeechEvent(attempt, "result", final ? "final" : "interim");
      input.value = [prefix, transcript].filter(Boolean).join(" ");
      input.dispatchEvent(new Event("input"));
      const waitingForEnd = useSpokenCue && finalReceived;
      if (!active.stopping || waitingForEnd) {
        setTimeoutForCapture(waitingForEnd ? 10000 : final ? 2500 : 14000,
          "识别未正常结束，已有文字仍可编辑。", waitingForEnd || final ? "final" : "result");
      }
    });
    listen("error", (event) => {
      if (session !== active) return;
      logSpeechEvent(attempt, "error", event.error);
      logAudioError("recognition.error", event.error);
      if (["not-allowed", "service-not-allowed"].includes(event.error)) {
        problem = "麦克风或语音识别权限未开启。请在浏览器设置中允许后重试。";
      } else if (event.error === "audio-capture") {
        problem = "无法取得麦克风，请关闭占用麦克风的应用后重试。";
      } else if (event.error === "network") {
        problem = "浏览器的语音识别服务无法联网，请重试或使用键盘上的麦克风。";
      } else {
        problem = "没有完成语音识别，可重试或使用键盘上的麦克风。";
      }
      active.stopping = true;
      status.textContent = problem;
      refresh();
      if (!(useSpokenCue && finalReceived)) setTimeoutForCapture(2500, problem, "error-end");
    });
    listen("end", () => {
      logSpeechEvent(attempt, "end");
      onEnd();
    });
    function startRecognition() {
      if (session !== active) return;
      cue = undefined;
      if (useSpokenCue) {
        active.waitingForNativeEnd = true;
        control.textContent = "等待自动结束";
        refresh();
      }
      setTimeoutForCapture(14000, "14 秒内没有收到语音识别结果。", "no-result");
      try {
        started = true;
        logSpeechEvent(attempt, "start()");
        recognition.start();
      } catch (error) {
        logAudioError("recognition.start", error.name);
        cancel("start-error", "无法开始语音识别，请检查麦克风权限后重试。");
      }
    }

    if (useSpokenCue) {
      // On affected iOS WebKit releases, speak first and let recognition end naturally.
      cue = new window.SpeechSynthesisUtterance("どうぞ");
      cue.lang = "ja-JP";
      cue.onend = startRecognition;
      cue.onerror = (event) => {
        if (session !== active) return;
        logAudioError("recognition.cue", event.error);
        cancel("cue-error", "无法播放识别提示音，可重试或使用键盘上的麦克风。");
      };
      setTimeoutForCapture(6000, "语音提示没有播放完成，可重试或使用键盘上的麦克风。", "cue");
      try {
        window.speechSynthesis.speak(cue);
      } catch (error) {
        logAudioError("recognition.cue", error.name);
        cancel("cue-error", "无法播放识别提示音，可重试或使用键盘上的麦克风。");
      }
    } else {
      startRecognition();
    }
  }, "ghost-button voice-button");

  return {
    button: control, status, listening: () => !!session,
    stopping: () => !!(session?.stopping || session?.waitingForNativeEnd),
    cancel(reason, message) { session?.cancel(reason, message); },
    dispose() { session?.cancel("leave-practice", "", false); }
  };
}

function createRecorderControls(recordings, refresh, onTranscript) {
  let active;
  let blocked = false;
  let audioUrl = "";
  let transcribing = false;
  let disposed = false;
  let pendingVoice;

  const status = el("p", { className: "status-line", role: "status", text: "录音将在练习结束时保存到历史记录，供你回听。" });
  const audio = el("audio", { className: "audio-player", controls: true, hidden: true, preload: "none" });
  audio.addEventListener("play", () => {
    if (microphoneOwner) pausePlayback();
  });

  if (recordings.length) {
    audioUrl = URL.createObjectURL(recordings.at(-1));
    audio.src = audioUrl;
    audio.hidden = false;
  }

  function canRecord() {
    return !!navigator.mediaDevices?.getUserMedia && !!window.MediaRecorder;
  }

  const startButton = button("开始录音", () => startRecording());
  async function startRecording(voiceStatus) {
    if (disposed || active || blocked || transcribing) return;
    const recording = { chunks: [], listeners: new AbortController(), voiceStatus };
    if (microphoneOwner) {
      showRecordingStatus(recording, "麦克风正在释放，请稍后再试。");
      return;
    }
    if (!canRecord()) {
      showRecordingStatus(recording, "当前页面无法访问麦克风，请使用支持录音的浏览器，并通过本机地址或 HTTPS 打开。");
      return;
    }

    active = recording;
    microphoneOwner = recording;
    pendingVoice = undefined;
    const attempt = `MediaRecorder#${++recordingAttemptCount}`;
    recording.attempt = attempt;
    logSpeechEvent(attempt, "getUserMedia", voiceStatus ? "voice-transcription" : "manual");
    pauseSpeechPlayback();
    pausePlayback();
    showRecordingStatus(recording, "正在打开麦克风…");
    refresh();
    recording.timer = setTimeout(() => {
      logAudioError("recorder.timeout", "open");
      finish(recording, "打开麦克风超时，请检查权限后重试。");
    }, 20000);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (active !== recording) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      clearTimeout(recording.timer);
      recording.stream = stream;
      const audioTracks = stream.getAudioTracks();
      if (!audioTracks.some((track) => track.readyState === "live")) {
        logAudioError("recorder.open", "no-live-track");
        finish(recording, "麦克风没有提供可用的音轨，请重试。");
        return;
      }
      const recorder = new window.MediaRecorder(stream);
      recording.recorder = recorder;
      const options = { signal: recording.listeners.signal };
      function logTracks(phase) {
        audioTracks.forEach((track, index) => {
          logSpeechEvent(attempt, "track", `phase=${phase} track=${index + 1} state=${track.readyState} muted=${track.muted} enabled=${track.enabled}`);
        });
      }

      recorder.addEventListener("dataavailable", (event) => {
        if (active === recording && event.data.size > 0) recording.chunks.push(event.data);
      }, options);
      recorder.addEventListener("error", (event) => {
        if (active !== recording) return;
        logAudioError("recorder.error", event.error?.name || "unknown");
        finish(recording, "录音中断，可以重新开始录音。");
      }, options);
      recorder.addEventListener("stop", () => {
        if (active !== recording) return;
        logTracks("stop");
        if (!recording.chunks.length) {
          logSpeechEvent(attempt, "blob", "bytes=0");
          finish(recording, "没有录到声音，请重新录音。");
          return;
        }
        const blob = new Blob(recording.chunks, { type: recorder.mimeType || recording.chunks[0].type });
        logSpeechEvent(attempt, "blob", `type=${blob.type || "unknown"} bytes=${blob.size}`);
        recordings.push(blob);
        const previousUrl = audioUrl;
        audioUrl = URL.createObjectURL(blob);
        if (previousUrl) URL.revokeObjectURL(previousUrl);
        if (recording.sendOnStop) {
          finish(recording, "正在转写录音…");
          void transcribe(blob, recording);
        } else if (recording.voiceStatus) {
          pendingVoice = { blob, recording };
          finish(recording, `${recording.stopReason || "录音已停止。"}可先回听，或点「转写刚才的录音」。`);
        } else {
          finish(recording, `${recording.stopReason || "录音完成。"}可以回听或录下一句。`);
        }
      }, options);
      audioTracks.forEach((track, index) => {
        track.addEventListener("ended", () => {
          logSpeechEvent(attempt, "track-ended", `track=${index + 1}`);
          stopRecording(recording, "麦克风已断开。");
        }, options);
        for (const event of ["mute", "unmute"]) {
          track.addEventListener(event, () => logSpeechEvent(attempt, `track-${event}`, `track=${index + 1}`), options);
        }
      });

      recorder.start();
      if (active !== recording) return;
      recording.maxTimer = setTimeout(() => {
        if (active !== recording || recording.stopping) return;
        logSpeechEvent(attempt, "auto-stop", "max-length");
        stopRecording(recording, "已达到 60 秒录音上限。");
      }, MAX_RECORDING_MS);
      logSpeechEvent(attempt, "start");
      logTracks("start");
      showRecordingStatus(recording, "正在录音，请自然说出你的日语表达。");
      refresh();
    } catch (error) {
      if (active !== recording) return;
      logAudioError("recorder.start", error.name);
      const message = {
        NotAllowedError: "麦克风权限未开启，请允许后重试。",
        NotFoundError: "找不到麦克风，请确认设备连接后重试。",
        NotReadableError: "无法使用麦克风，请关闭其他录音应用后重试。"
      }[error.name];
      finish(recording, message || "无法开始录音，请重试。");
    }
  }
  const stopButton = button("停止录音", () => stopRecording(active));
  function stopRecording(recording, reason) {
    if (!recording || active !== recording || recording.stopping) return;
    recording.stopping = true;
    recording.stopReason = reason;
    clearTimeout(recording.maxTimer);
    logSpeechEvent(recording.attempt, "stop");
    showRecordingStatus(recording, "正在整理录音…");
    refresh();
    recording.timer = setTimeout(() => {
      logAudioError("recorder.timeout", "stop");
      finish(recording, "录音未能正常结束，可以重新开始录音。");
    }, 5000);
    try {
      if (recording.recorder.state !== "inactive") recording.recorder.stop();
    } catch (error) {
      logAudioError("recorder.stop", error.name);
      finish(recording, "无法完成录音，请重新录音。");
    }
  }
  const transcribeButton = onTranscript && button("用 OpenAI 转写最新录音", async () => {
    if (blocked || active || transcribing || !recordings.length) return;
    await transcribe(recordings.at(-1));
  });

  function showRecordingStatus(recording, message) {
    status.textContent = message;
    if (recording?.voiceStatus) recording.voiceStatus.textContent = message;
  }

  async function transcribe(blob, recording) {
    transcribing = true;
    logSpeechEvent(recording?.attempt || "MediaRecorder", "transcribe");
    showRecordingStatus(recording, "正在转写录音…");
    refresh();
    try {
      const text = await transcribeRecording(blob);
      if (disposed) return;
      if (pendingVoice?.blob === blob) pendingVoice = undefined;
      transcribing = false;
      onTranscript(text);
      showRecordingStatus(recording, "转写完成，可以在输入框编辑后发送。");
    } catch (error) {
      showRecordingStatus(recording, error.message);
    } finally {
      transcribing = false;
      if (!disposed) refresh();
    }
  }

  function pausePlayback() {
    audio.pause();
    if (audio.hasAttribute("src")) {
      audio.removeAttribute("src");
      audio.load();
    }
  }

  function releaseRecording(recording) {
    clearTimeout(recording.timer);
    clearTimeout(recording.maxTimer);
    recording.listeners.abort();
    try {
      if (recording.recorder && recording.recorder.state !== "inactive") recording.recorder.stop();
    } catch (error) {
      logAudioError("recorder.release", error.name);
    } finally {
      recording.stream?.getTracks().forEach((track) => track.stop());
      recording.stream = undefined;
      if (microphoneOwner === recording) microphoneOwner = undefined;
    }
  }

  function finish(recording, message) {
    if (active !== recording) return;
    active = undefined;
    releaseRecording(recording);
    logSpeechEvent(recording.attempt, "released");
    showRecordingStatus(recording, message);
    refresh();
  }

  return {
    controls: el("div", { className: "stack" }, [
      status,
      el("div", { className: "two-actions" }, [startButton, stopButton]),
      audio,
      transcribeButton,
      onTranscript && el("p", {
        className: "status-line",
        text: "浏览器识别无响应时，可先录音，再点转写。点击转写会将最新一段录音发送给 OpenAI。"
      })
    ]),
    isBusy: () => !!active || transcribing,
    canRecord,
    hasPendingVoice: () => !!pendingVoice,
    transcribePendingVoice() {
      if (!pendingVoice || blocked || active || transcribing) return;
      return transcribe(pendingVoice.blob, pendingVoice.recording);
    },
    canStopVoiceRecording: () => !!active?.voiceStatus && active.recorder?.state === "recording" && !active.stopping,
    startVoiceRecording: startRecording,
    stopVoiceRecording() {
      if (!active?.voiceStatus) return;
      active.sendOnStop = true;
      stopRecording(active);
    },
    pausePlayback,
    cancel(message) { if (active) finish(active, message); },
    setBlocked(value) {
      blocked = value;
      startButton.disabled = blocked || !!active || transcribing;
      stopButton.disabled = active?.recorder?.state !== "recording" || !!active.stopping;
      if (transcribeButton) transcribeButton.disabled = blocked || !!active || transcribing || !recordings.length;
      if (!blocked && !active && audioUrl && !audio.hasAttribute("src")) {
        audio.src = audioUrl;
        audio.hidden = false;
      }
    },
    dispose() {
      disposed = true;
      const recording = active;
      active = undefined;
      if (recording) releaseRecording(recording);
      pausePlayback();
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    }
  };
}

function feedbackSection(title, entries) {
  return card([
    el("h2", { className: "section-title", text: title }),
    ...entries.map((entry) => el("div", { className: "feedback-entry" }, [
      entry.original && el("p", { className: "result-text", lang: "ja", text: entry.original }),
      entry.revised && entry.revised !== entry.original
        ? el("p", { className: "result-text correction", lang: "ja", text: entry.revised })
        : null,
      el("p", { className: "prompt-copy", text: entry.explanation })
    ])),
    !entries.length && el("p", { className: "status-line", text: "无代表性示例。" })
  ], "stack");
}

function summarySections(summary) {
  if (summary.strengths) {
    return [
      resultBlock("回顾", summary.overview),
      feedbackSection("说得好的地方", summary.strengths),
      feedbackSection("中式日语需要留意的地方", summary.chineseInfluence),
      feedbackSection("明确的错误", summary.corrections),
      feedbackSection("地道的日语表达", summary.naturalExpressions)
    ];
  }
  return [
    resultBlock("回顾", summary.overview),
    feedbackSection("表达纠正", summary.corrections.map((entry) => ({ ...entry, revised: entry.corrected }))),
    resultBlock("自然表达", summary.natural, true, "ja"),
    resultBlock("中文说明", summary.explanation)
  ];
}

function nextPracticeCard(next) {
  const panel = card([], "stack");
  next.refresh = () => panel.replaceChildren(
    el("h2", { className: "section-title", text: "下一题" }),
    el("p", { className: "status-line", role: "status", text: next.scene?.title || next.error || "正在准备同一话题的新场景…" }),
    ...(next.scene ? [button("开始下一题", () => {
      mode = next.mode;
      beginPractice(next.topic, next.scene, next.mode);
    }, "primary-button")] : next.error ? [button("重试准备下一题", () => prepareNext(next))] : [])
  );
  next.refresh();
  return panel;
}

async function renderResult(id, fromCloud = false) {
  const historyRoute = fromCloud ? "/cloud" : "/history";
  const status = el("p", { className: "status-line", role: "status", text: "正在读取记录…" });
  const main = screen([topbar(fromCloud ? "云端练习" : "练习总结", () => navigate(historyRoute)), status]);
  if (fromCloud) await cloudReady;
  if (!main.isConnected) return;
  const owner = fromCloud ? cloudUser()?.id : undefined;
  let record;
  try {
    if (fromCloud && !owner) {
      navigate(historyRoute);
      return;
    }
    record = fromCloud ? await getCloudRecord(owner, id) : await getRecord(id);
  } catch (error) {
    status.textContent = fromCloud ? error.message : "暂时无法读取这条记录。";
    return;
  }
  if (!main.isConnected) return;
  if (!record) {
    navigate(historyRoute);
    return;
  }

  const next = !fromCloud && nextPractice?.recordId === id ? nextPractice : null;
  const savedPractice = !fromCloud && session?.record?.id === id && session.cloudOwner ? session : null;
  const urls = (record.recordings || []).map((blob) => URL.createObjectURL(blob));
  const recordings = urls.length ? card([
    el("h2", { className: "section-title", text: "我的录音" }),
    ...urls.map((url, index) => el("div", { className: "stack" }, [
      el("p", { className: "status-line", text: `录音 ${index + 1}` }),
      el("audio", { className: "audio-player", controls: true, preload: "none", src: url, "aria-label": `录音 ${index + 1}` })
    ]))
  ], "stack") : null;
  const nextPanel = next ? nextPracticeCard(next) : null;
  leaveScreen = () => {
    for (const url of urls) URL.revokeObjectURL(url);
    if (next) next.refresh = undefined;
    if (savedPractice) savedPractice.refreshCloudStatus = undefined;
  };

  const remove = button("删除这条记录", async () => {
    if (!window.confirm(fromCloud ? "删除这条云端练习？" : "删除这条练习和关联录音？删除后无法恢复。")) return;
    remove.disabled = true;
    status.textContent = "";
    try {
      if (fromCloud) {
        await deleteCloudRecord(owner, id);
        if (session?.id === id && session.cloudOwner === owner) session.cloudOwner = undefined;
      } else {
        await deleteRecord(id);
        if (session?.record?.id === id) session = undefined;
        if (nextPractice?.recordId === id) nextPractice = undefined;
      }
      if (main.isConnected) navigate(historyRoute);
    } catch {
      status.textContent = "暂时无法删除这条记录，请重试。";
      remove.disabled = false;
    }
  }, "text-button");

  status.textContent = "";
  const cloudSyncStatus = el("p", { className: "status-line", role: "status" });
  const retrySync = savedPractice && button("重试同步", () => syncPractice(savedPractice), "text-button");
  if (savedPractice) {
    savedPractice.refreshCloudStatus = () => {
      cloudSyncStatus.textContent = savedPractice.cloudError || (savedPractice.synced ? "已保存到云端" : "正在同步文字与分析…");
      retrySync.hidden = !savedPractice.cloudError;
      retrySync.disabled = !!savedPractice.cloudSaving;
    };
    savedPractice.refreshCloudStatus();
  }
  main.append(
    card([
      el("p", {
        className: "status-line",
        text: [
          record.topic || record.scenario,
          record.scene?.difficulty && (record.scene.difficulty === "challenge" ? "应变模式" : "正常模式")
        ].filter(Boolean).join(" · ")
      }),
      el("h2", { className: "prompt-title", text: record.scene?.title || record.questionTitle || "日语练习" })
    ], "prompt"),
    ...(record.summary || fromCloud ? [
      ...(record.summary ? summarySections(record.summary) : []),
      el("details", { className: "disclosure" }, [
        el("summary", { text: "查看本次对话" }),
        dialogueList(record.messages, record.scene)
      ])
    ] : [
      resultBlock("原文", record.original, true, "ja"),
      resultBlock("修正版", record.corrected, false, "ja"),
      resultBlock("中文说明", record.thinking || record.explanation)
    ]),
    ...[recordings, nextPanel, savedPractice && cloudSyncStatus, retrySync].filter(Boolean),
    ...(record.status === "in_progress" ? [button("继续这次练习", () => {
      try {
        resumeCloudPractice(record, owner);
      } catch (error) {
        status.textContent = error.message;
      }
    }, "primary-button")] : []),
    button("选择主话题", () => navigate("/topics")),
    remove
  );
}

async function renderHistory() {
  const status = el("p", { className: "status-line", role: "status", text: "正在读取记录…" });
  const list = el("div", { className: "history-list" });
  const main = screen([
    topbar("历史记录", () => navigate("/topics")),
    status,
    list,
    button("云同步", () => navigate("/cloud"), "text-button"),
    button("返回首页", () => navigate("/"))
  ]);
  try {
    const { records, warning } = await getRecords();
    if (!main.isConnected) return;
    status.textContent = warning;
    if (!records.length && !warning) {
      list.append(card([el("p", { className: "empty", text: "完成一次练习后，记录会显示在这里。" })]));
    }
    appendHistoryItems(list, records);
  } catch {
    status.textContent = "暂时无法读取历史记录，请重试。";
  }
}

async function renderCloud() {
  const status = el("p", { className: "status-line", role: "status", text: "正在读取登录状态…" });
  const content = el("div", { className: "history-list" });
  const main = screen([topbar("云同步", () => navigate("/topics")), status, content]);
  await cloudReady;
  if (!main.isConnected) return;
  status.textContent = cloudLoginNotice;
  if (!cloudConfigured) {
    status.textContent = "云同步尚未连接到 Supabase。你仍可在本机练习和查看记录。";
    return;
  }
  const account = cloudUser();
  if (!account) {
    content.append(emailLoginCard(status));
    return;
  }
  const recordList = el("section", { className: "history-list" });
  async function refreshCloudHistory() {
    const records = await listCloudRecords(account.id);
    recordList.replaceChildren();
    appendHistoryItems(recordList, records, true);
    if (!records.length) recordList.append(el("p", { className: "status-line", text: "云端还没有练习。" }));
  }
  const upload = button("导入本机文字历史", async () => {
    if (!window.confirm("将这个浏览器里的练习文字和分析上传到当前账号？")) return;
    upload.disabled = true;
    status.textContent = "正在导入…";
    try {
      const { records, warning } = await getRecords();
      await importCloudRecords(account.id, records);
      await refreshCloudHistory();
      status.textContent = warning || "导入完成。已有记录已跳过。";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      upload.disabled = false;
    }
  });
  content.append(
    card([
      el("p", { className: "status-line", text: account.email }),
      upload,
      button("退出云同步", async () => {
        try {
          await signOutCloud();
          mode = "demo";
          session = undefined;
          nextPractice = undefined;
          if (main.isConnected) navigate("/");
        } catch (error) {
          status.textContent = error.message;
        }
      }, "text-button")
    ], "stack"),
    recordList
  );
  try {
    await refreshCloudHistory();
  } catch (error) {
    status.textContent = error.message;
  }
}

function appendHistoryItems(list, records, fromCloud = false) {
  let currentDay;
  for (const record of records) {
    const date = new Date(record.createdAt);
    const hasDate = !Number.isNaN(date.getTime());
    const day = hasDate ? date.toLocaleDateString("zh-CN") : "日期未知";
    if (day !== currentDay) {
      list.append(el("h2", { className: "section-title history-day", text: day }));
      currentDay = day;
    }
    list.append(historyItem(record, hasDate ? date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : "", fromCloud));
  }
}

function historyItem(record, time, fromCloud = false) {
  const title = record.scene?.title || record.questionTitle || record.purpose || "日语练习";
  const details = [record.topic || record.scenario];
  if (fromCloud) details.push(record.status === "completed" ? "已完成" : "练习中");
  if (record.recordings?.length) details.push(`${record.recordings.length} 段录音`);
  return el("button", { className: "history-item", type: "button", onClick: () =>
    navigate(`${fromCloud ? "/cloud" : ""}/result/${encodeURIComponent(record.id)}`) }, [
    el("span", { className: "history-date", text: time, hidden: !time }),
    el("span", { className: "history-title", text: title }),
    el("span", { className: "history-excerpt", text: details.filter(Boolean).join(" · ") })
  ]);
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./service-worker.js", { updateViaCache: "none" }).catch(console.warn);
}

const returningFromEmail = cloudConfigured && new URLSearchParams(window.location.search).has("code");
cloudReady = initializeCloud()
  .then((notice) => { cloudLoginNotice = notice; })
  .catch(() => { cloudLoginNotice = "暂时无法连接云同步服务，请检查网络。"; });
setRenderer(render);
startRouter();
if (returningFromEmail) cloudReady.then(() => navigate("/"));
