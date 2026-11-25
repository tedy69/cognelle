export type FileSourceType = "pdf" | "text" | "markdown" | "docx" | "csv";
export type WrittenSourceType = "note" | "pasted_text";
export type SourceType = FileSourceType | WrittenSourceType;
export const writtenSourceCharacterLimit = 100_000;

export type TemporaryAttachment = {
  id: string;
  name: string;
  mimeType: string;
  sourceType: FileSourceType;
  bytes: number;
  expiresAt: string;
};
