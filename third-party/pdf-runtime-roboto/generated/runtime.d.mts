import type { TDocumentDefinitions } from 'pdfmake/interfaces';

interface PdfStream {
  on(event: 'data', listener: (chunk: Uint8Array) => void): this;
  on(event: 'error', listener: (error: Error) => void): this;
  on(event: 'end', listener: () => void): this;
  end(): void;
  destroy(): void;
}
interface PdfRuntime {
  addVirtualFileSystem(files: Record<string, string | { data: string; encoding: string }>): void;
  setUrlAccessPolicy(policy: (url: string) => boolean): void;
  createPdf(definition: TDocumentDefinitions): { getStream(): Promise<PdfStream> };
}
declare const runtime: PdfRuntime;
export default runtime;
