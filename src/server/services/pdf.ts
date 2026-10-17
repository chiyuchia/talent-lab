import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import { pathToFileURL } from "node:url";

export async function extractPdfText(data: Uint8Array): Promise<string> {
  const { PDFParse } = await import("pdf-parse");
  const runtimeRequire = createRequire(join(/* turbopackIgnore: true */ process.cwd(), "package.json"));
  const pdfjsRoot = dirname(runtimeRequire.resolve("pdfjs-dist/package.json"));
  PDFParse.setWorker(pathToFileURL(join(pdfjsRoot, "legacy/build/pdf.worker.mjs")).href);
  const parser = new PDFParse({ data: new Uint8Array(data), cMapPacked: true,
    cMapUrl: join(pdfjsRoot, "cmaps") + sep, standardFontDataUrl: join(pdfjsRoot, "standard_fonts") + sep,
    wasmUrl: join(pdfjsRoot, "wasm") + sep,
  });
  try {
    const result = await parser.getText({ pageJoiner: "\n" });
    return result.text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).join("\n");
  } finally { await parser.destroy(); }
}
