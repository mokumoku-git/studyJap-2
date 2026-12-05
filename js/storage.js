const LEGACY_RECORDS_KEY = "studyjap.practiceRecords.v1";
const RECORD_PREFIX = "studyjap.dialogueRecord.";
const STORE = "sessions";
let database;

function openDatabase() {
  if (database) return database;
  database = new Promise((resolve, reject) => {
    const request = indexedDB.open("studyjap.history", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const connection = request.result;
      connection.onversionchange = () => {
        connection.close();
        database = undefined;
      };
      resolve(connection);
    };
  }).catch((error) => {
    database = undefined;
    throw error;
  });
  return database;
}

async function useStore(mode, operation) {
  const connection = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = connection.transaction(STORE, mode);
    const request = operation(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

function getLegacyRecords() {
  try {
    const stored = JSON.parse(localStorage.getItem(LEGACY_RECORDS_KEY));
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

function getEarlierDialogue(id) {
  try {
    return JSON.parse(localStorage.getItem(RECORD_PREFIX + id));
  } catch {
    return null;
  }
}

export async function getRecords() {
  const legacy = getLegacyRecords().filter((record) => record && typeof record === "object");
  const earlier = Object.keys(localStorage)
    .filter((key) => key.startsWith(RECORD_PREFIX))
    .map((key) => getEarlierDialogue(key.slice(RECORD_PREFIX.length)))
    .filter(Boolean);
  let recent = [];
  let warning = "";
  try {
    recent = await useStore("readonly", (store) => store.getAll());
  } catch {
    warning = "暂时无法读取新练习记录。";
  }
  const records = [...recent, ...earlier, ...legacy]
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return { records, warning };
}

export function saveRecord(record) {
  // A session and its audio are committed together.
  return useStore("readwrite", (store) => store.put(record));
}

export async function getRecord(id) {
  return getEarlierDialogue(id)
    || getLegacyRecords().find((record) => record && String(record.id) === id)
    || await useStore("readonly", (store) => store.get(id));
}

export async function deleteRecord(id) {
  if (getEarlierDialogue(id)) {
    localStorage.removeItem(RECORD_PREFIX + id);
    return;
  }
  const legacy = getLegacyRecords();
  const remaining = legacy.filter((record) => !record || String(record.id) !== id);
  if (remaining.length !== legacy.length) {
    localStorage.setItem(LEGACY_RECORDS_KEY, JSON.stringify(remaining));
    return;
  }
  await useStore("readwrite", (store) => store.delete(id));
}
