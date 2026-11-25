import { readFile } from "node:fs/promises";

export async function wordFixture() {
  return readFile(new URL("./knowledge-window.docx", import.meta.url));
}

export const csvFixture = 'reference,shift,remark\r\nBIRCH-69,second,"Inspect valve 7, then sign the register."\r\n';
export const noteFixture = "NIGHTJAR-38 receives inspection every seventeen minutes.";
export const pastedFixture = "WILLOW-28 keeps three approved spare filters in the west cabinet.";
