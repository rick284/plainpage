/** A page of a PDF: one JPEG filling it. Sizes are in points, 72 to the inch. */
export interface PdfPage { jpeg: Uint8Array; pixels: { width: number; height: number }; width: number; height: number }

/** Writes a PDF with one picture on each page. */
export function picturePdf(title: string, pages: readonly PdfPage[]): Uint8Array {
  const parts: Uint8Array[] = [], starts: number[] = [];
  let at = 0;
  const push = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? new TextEncoder().encode(part) : part;
    parts.push(bytes);
    at += bytes.length;
  };
  const object = (body: string, stream?: Uint8Array) => {
    starts.push(at);
    push(`${starts.length} 0 obj\n${body}\n`);
    if (stream) { push('stream\n'); push(stream); push('\nendstream\n'); }
    push('endobj\n');
  };
  // Titles are written as UTF-16, so macrons and any other letters survive.
  const hex = `FEFF${Array.from({ length: title.length }, (_, i) => title.charCodeAt(i).toString(16).padStart(4, '0')).join('')}`;
  const n = (value: number) => String(Math.round(value * 100) / 100);

  push('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 3} 0 R`).join(' ')}] >>`);
  object(`<< /Title <${hex}> /Producer (Plainpage) >>`);
  pages.forEach((p, i) => {
    const first = 4 + i * 3, draw = `q ${n(p.width)} 0 0 ${n(p.height)} 0 0 cm /P Do Q`;
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(p.width)} ${n(p.height)}] /Contents ${first + 1} 0 R /Resources << /XObject << /P ${first + 2} 0 R >> >> >>`);
    object(`<< /Length ${draw.length} >>`, new TextEncoder().encode(draw));
    object(`<< /Type /XObject /Subtype /Image /Width ${p.pixels.width} /Height ${p.pixels.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>`, p.jpeg);
  });
  const table = at;
  push(`xref\n0 ${starts.length + 1}\n0000000000 65535 f \n${starts.map((s) => `${String(s).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size ${starts.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${table}\n%%EOF\n`);

  const out = new Uint8Array(at);
  let to = 0;
  for (const part of parts) { out.set(part, to); to += part.length; }
  return out;
}
