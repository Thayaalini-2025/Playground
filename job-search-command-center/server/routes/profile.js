import { Router } from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { get, save, reset } from '../store.js';
import { extractText, parseResume } from '../parse.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
export const profileRouter = Router();

profileRouter.get('/profile', (_req, res) => res.json({ profile: get().profile }));

profileRouter.post('/profile/upload', upload.single('resume'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose a PDF or DOCX file.' });
  const text = await extractText(req.file.buffer, req.file.originalname);
  if (text.trim().length < 50) {
    return res.status(422).json({ error: 'No readable text found. Scanned PDFs are not supported yet.' });
  }
  const profile = parseResume(text);
  profile.source = req.file.originalname;
  get().profile = profile; // the raw file is never stored, only the parsed profile
  save();
  res.json({ profile });
});

// Demo helper: load the fictional sample resume so nobody has to upload real data on camera.
profileRouter.post('/profile/sample', async (_req, res) => {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'samples', 'sample_resume.pdf');
  const profile = parseResume(await extractText(fs.readFileSync(file), 'sample_resume.pdf'));
  profile.source = 'sample_resume.pdf';
  get().profile = profile;
  save();
  res.json({ profile });
});

// User corrections. Only known fields are accepted; unknown keys are dropped.
profileRouter.put('/profile', (req, res) => {
  const b = req.body || {};
  const str = v => String(v ?? '').trim();
  const list = v => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
  const profile = {
    name: str(b.name), email: str(b.email), phone: str(b.phone), location: str(b.location),
    summary: str(b.summary), skills: list(b.skills), education: list(b.education),
    experience: (Array.isArray(b.experience) ? b.experience : []).map(e => ({
      title: str(e.title), company: str(e.company), start: str(e.start), end: str(e.end),
      bullets: list(e.bullets), flags: [],
    })),
    checks: [], source: get().profile?.source || '', confirmed: true,
  };
  get().profile = profile;
  save();
  res.json({ profile });
});

// Privacy: the user can delete everything the app holds.
profileRouter.delete('/data', (_req, res) => { reset(); res.json({ ok: true }); });
