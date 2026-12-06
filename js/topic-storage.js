import { deleteCloudTopic, listCloudTopics, writeCloudTopic } from "./cloud.js";

function key(owner) {
  return `studyjap.customTopics.v1.${owner || "guest"}`;
}

export function getCachedTopics(owner) {
  try {
    const stored = JSON.parse(localStorage.getItem(key(owner)));
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

function storeTopics(owner, topics) {
  try {
    localStorage.setItem(key(owner), JSON.stringify(topics));
  } catch {
    if (!owner) throw new Error("无法保存话题，请检查浏览器的存储设置。");
  }
  return topics;
}

export async function getTopics(owner) {
  if (!owner) return getCachedTopics(null);
  return storeTopics(owner, await listCloudTopics(owner));
}

export async function saveTopic(owner, topics, topic, existing) {
  const saved = owner ? await writeCloudTopic(owner, topic, existing) : topic;
  const updated = existing ? topics.map((item) => item.id === saved.id ? saved : item) : [saved, ...topics];
  return storeTopics(owner, updated);
}

export async function removeTopic(owner, topics, topic) {
  if (owner) await deleteCloudTopic(owner, topic);
  return storeTopics(owner, topics.filter((item) => item.id !== topic.id));
}
