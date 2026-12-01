// Generates the fictional demo resume. No real personal data. Run: node samples/make-sample-resume.js
import PDFDocument from 'pdfkit';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SAMPLE = {
  name: 'Alex Sample',
  contact: 'Calgary, AB | alex@example.com | 555-010-0199',
  summary: 'Product analyst with 6 years of experience running reports and turning A/B test results into clear recommendations for product teams.',
  experience: [
    {
      head: 'Senior Analyst, Ledgerline', dates: '2022 - Present',
      bullets: [
        'Built dashboards in Tableau used weekly by 40+ stakeholders.',
        'Designed and analysed 30+ A/B tests, informing the 2024 onboarding redesign.',
        'Led a data fix during quarter-end close, restoring reporting accuracy in 2 days.',
      ],
    },
    {
      head: 'Analyst, Brightfield', dates: '2019 - 2022',
      bullets: [
        'Wrote SQL and Python to automate monthly reporting, saving 10 hours per month.',
        'Presented findings to stakeholders across product and operations.',
      ],
    },
  ],
  education: ['B.Sc. Statistics, University of Calgary, 2018'],
  skills: 'SQL, Python, Tableau, A/B testing, Stakeholder reporting, Excel',
};

export function buildSampleResume(outFile) {
  const doc = new PDFDocument({ margin: 54 });
  doc.pipe(fs.createWriteStream(outFile));
  doc.font('Helvetica-Bold').fontSize(20).text(SAMPLE.name);
  doc.font('Helvetica').fontSize(10).text(SAMPLE.contact).moveDown();
  const h = t => doc.moveDown(0.5).font('Helvetica-Bold').fontSize(12).text(t.toUpperCase()).font('Helvetica').fontSize(10.5);
  h('Summary'); doc.text(SAMPLE.summary);
  h('Experience');
  for (const e of SAMPLE.experience) {
    doc.font('Helvetica-Bold').text(`${e.head}   ${e.dates}`).font('Helvetica');
    for (const b of e.bullets) doc.text(`- ${b}`, { indent: 8 });
    doc.moveDown(0.4);
  }
  h('Education'); SAMPLE.education.forEach(l => doc.text(l));
  h('Skills'); doc.text(SAMPLE.skills);
  doc.end();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  buildSampleResume(path.join(path.dirname(fileURLToPath(import.meta.url)), 'sample_resume.pdf'));
  console.log('Wrote samples/sample_resume.pdf');
}
