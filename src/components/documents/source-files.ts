export const sourceFileAccept = ".pdf,.txt,.md,.docx,.csv";
export const sourceFileTypes = "PDF, TXT, Markdown, DOCX or CSV";

export function isSupportedSourceFile(name: string) {
  return /\.(pdf|txt|md|docx|csv)$/i.test(name);
}
