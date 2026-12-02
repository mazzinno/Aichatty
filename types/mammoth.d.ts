// mammoth (Word .docx → text) ships without TypeScript types; we only use this.
declare module "mammoth" {
  interface Result {
    value: string;
    messages: unknown[];
  }
  export function extractRawText(input: { arrayBuffer: ArrayBuffer }): Promise<Result>;
  const mammoth: { extractRawText: typeof extractRawText };
  export default mammoth;
}
