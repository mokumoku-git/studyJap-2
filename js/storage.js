const LEGACY_RECORDS_KEY = "studyjap.practiceRecords.v1";
const RECORD_PREFIX = "studyjap.dialogueRecord.";

export function getRecords() {
  let legacy = [];
  try {
    const stored = JSON.parse(localStorage.getItem(LEGACY_RECORDS_KEY));
    if (Array.isArray(stored)) legacy = stored.filter((record) => record && typeof record === "object");
  } catch {
    // An unreadable legacy value is left intact.
  }

  const records = [...legacy];
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(RECORD_PREFIX)) continue;
    try {
      const record = JSON.parse(localStorage.getItem(key));
      if (record) records.push(record);
    } catch {
      // An unreadable record does not hide the other sessions.
    }
  }
  return records.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}

export function saveRecord(record) {
  // Individual keys allow tabs to save different sessions without dropping either one.
  localStorage.setItem(RECORD_PREFIX + record.id, JSON.stringify(record));
}

export function getRecord(id) {
  return getRecords().find((record) => String(record.id) === id);
}
