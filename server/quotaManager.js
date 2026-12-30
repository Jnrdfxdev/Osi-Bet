import fs from 'node:fs';
import path from 'node:path';
// File-backed, single process. Move to a Firestore transaction before hosting on an ephemeral disk.
export function createQuota(file, limits, now = () => new Date()) {
  const day = () => now().toISOString().slice(0, 10);
  const load = () => {
    let s;
    try { s = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw e; } // corrupt file: fail closed
    return s?.day === day() ? s : { day: day(), used: {} };
  };
  const save = s => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(s)); };
  const stopAt = k => Math.floor(limits[k] * 0.9);
  return {
    reserve(k) { // synchronous, so concurrent requests cannot interleave
      const s = load(), used = s.used[k] || 0;
      if (used >= stopAt(k)) return false;
      s.used[k] = used + 1; save(s); return true;
    },
    sync(k, remaining) {
      if (remaining === null || remaining === '' || Number.isNaN(Number(remaining))) return;
      const s = load(); s.used[k] = Math.max(s.used[k] || 0, limits[k] - Number(remaining)); save(s);
    },
    status: k => ({ used: load().used[k] || 0, limit: limits[k], stopAt: stopAt(k) })
  };
}
