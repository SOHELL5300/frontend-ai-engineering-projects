import { extractPdfPages, PdfIngestionError } from "./pdf.mjs";

process.once("message", async (bytes) => {
  try {
    process.send({ result: await extractPdfPages(bytes) });
  } catch (error) {
    const { message, status, code } = error instanceof PdfIngestionError
      ? error : new PdfIngestionError("PDF extraction failed.");
    process.send({ failure: { message, status, code } });
  }
});
