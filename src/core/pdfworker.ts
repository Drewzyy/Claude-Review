// Tiny module so tests can mock the Vite ?url import.
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
export default workerUrl as string;
