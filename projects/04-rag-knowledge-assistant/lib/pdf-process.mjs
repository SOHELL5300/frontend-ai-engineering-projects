import { fork } from "node:child_process";
import { PdfIngestionError, validatePdfHeader } from "./pdf.mjs";

// A separate Node process lets the parent stop CPU-bound parsing.
// This limits resource use but does not sandbox the local filesystem.
let parsing = false;
export async function parsePdf(bytes, signal) {
  validatePdfHeader(bytes);
  signal.throwIfAborted();
  if (parsing) throw new PdfIngestionError("Another PDF is being read. Try again shortly.", 429, "PDF_BUSY");
  parsing = true;
  try {
    return await new Promise((resolve, reject) => {
      const child = fork(/* turbopackIgnore: true */ "./lib/pdf-child.mjs", [], {
        execArgv: ["--max-old-space-size=192"],
        env: process.platform === "win32" ? { SystemRoot: process.env.SystemRoot } : {},
        stdio: ["ignore", "ignore", "ignore", "ipc"],
        serialization: "advanced",
      });
      const stop = () => child.kill("SIGKILL");
      const timer = setTimeout(() => {
        reject(new PdfIngestionError("PDF parsing exceeded 20 seconds. Try a smaller file.", 408, "PDF_TIMEOUT"));
        stop();
      }, 20000);
      const abort = () => {
        reject(signal.reason);
        stop();
      };
      signal.addEventListener("abort", abort, { once: true });
      child.once("message", ({ result, failure }) => {
        if (failure) reject(new PdfIngestionError(failure.message, failure.status, failure.code));
        else resolve(result);
        stop();
      });
      child.once("error", () => {
        reject(new PdfIngestionError("Could not start PDF processing."));
        stop();
      });
      child.once("close", () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        reject(new PdfIngestionError("Unable to read this PDF within the resource limits."));
      });
      child.send(bytes, (error) => { if (error) stop(); });
    });
  } finally {
    parsing = false;
  }
}
