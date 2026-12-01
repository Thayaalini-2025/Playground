// Tiny single-user JSON store. Multi-user is out of scope per the brief.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const file = process.env.JSC_STORE || path.join(dir, 'store.json');

const empty = () => ({
  profile: null,
  filters: {},
  jobs: [],
  decisions: {}, // jobId -> 'interested' | 'not_interested'
  drafts: [], // prepared applications (resume + cover letter + answers, with versions)
  applications: [], // approved + logged
  memory: { stories: [], qa: [], styleRules: [], notes: [] },
});

let db = null;
function load() {
  if (db) return db;
  try { db = { ...empty(), ...JSON.parse(fs.readFileSync(file, 'utf8')) }; }
  catch { db = empty(); }
  return db;
}
export const get = () => load();
export function save() {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(load(), null, 2));
}
export function reset() { db = empty(); save(); }
export const uid = (p = 'id') => `${p}_${Math.random().toString(36).slice(2, 10)}`;
