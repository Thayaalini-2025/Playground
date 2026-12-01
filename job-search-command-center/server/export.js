// Resume export to PDF and DOCX. Plain, ATS-friendly layout: one column, real text, standard headings.
import PDFDocument from 'pdfkit';
import { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType } from 'docx';

const contact = r => [r.location, r.email, r.phone].filter(Boolean).join(' | ');
const dates = e => [e.start, e.end].filter(Boolean).join(' - ');
const head = e => [e.title, e.company].filter(Boolean).join(', ');

export function resumeToPdf(r) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 54, info: { Title: `${r.name} - Resume` } });
    const chunks = [];
    doc.on('data', c => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
    doc.font('Helvetica-Bold').fontSize(20).text(r.name || '');
    doc.font('Helvetica').fontSize(10).text(contact(r)).moveDown();
    const h = t => doc.moveDown(0.5).font('Helvetica-Bold').fontSize(12).text(t.toUpperCase()).font('Helvetica').fontSize(10.5);
    if (r.summary) { h('Summary'); doc.text(r.summary); }
    if (r.skills?.length) { h('Skills'); doc.text(r.skills.join(', ')); }
    if (r.experience?.length) {
      h('Experience');
      for (const e of r.experience) {
        doc.font('Helvetica-Bold').text(`${head(e)}${dates(e) ? `   ${dates(e)}` : ''}`).font('Helvetica');
        for (const b of e.bullets) doc.text(`- ${b}`, { indent: 8 });
        doc.moveDown(0.4);
      }
    }
    if (r.education?.length) { h('Education'); r.education.forEach(l => doc.text(l)); }
    doc.end();
  });
}

export async function resumeToDocx(r) {
  const p = (text, o = {}) => new Paragraph({ spacing: { after: 60 }, ...o, children: [new TextRun({ text, ...(o.run || {}) })] });
  const h = t => new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 200, after: 80 }, children: [new TextRun({ text: t.toUpperCase(), bold: true })] });
  const kids = [
    new Paragraph({ children: [new TextRun({ text: r.name || '', bold: true, size: 36 })] }),
    p(contact(r)),
  ];
  if (r.summary) kids.push(h('Summary'), p(r.summary));
  if (r.skills?.length) kids.push(h('Skills'), p(r.skills.join(', ')));
  if (r.experience?.length) {
    kids.push(h('Experience'));
    for (const e of r.experience) {
      kids.push(new Paragraph({ children: [new TextRun({ text: head(e), bold: true }), new TextRun({ text: dates(e) ? `   ${dates(e)}` : '' })] }));
      for (const b of e.bullets) kids.push(new Paragraph({ text: b, bullet: { level: 0 }, spacing: { after: 40 } }));
    }
  }
  if (r.education?.length) kids.push(h('Education'), ...r.education.map(l => p(l)));
  return Packer.toBuffer(new Document({ sections: [{ children: kids }] }));
}

export function textToPdf(text, title) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 72, info: { Title: title } });
    const chunks = [];
    doc.on('data', c => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
    doc.font('Helvetica').fontSize(11).text(text, { lineGap: 3, paragraphGap: 8 });
    doc.end();
  });
}

export function textToDocx(text) {
  const kids = text.split(/\n\s*\n/).map(block => new Paragraph({
    spacing: { after: 160 },
    children: block.split('\n').flatMap((line, i) => [new TextRun({ text: line, break: i ? 1 : 0 })]),
  }));
  return Packer.toBuffer(new Document({ sections: [{ children: kids }] }));
}

export const CONTENT_TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export const safeName = s => String(s || 'resume').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
