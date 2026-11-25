import type { ConversationPreferences } from "@/lib/contracts";
import { hasKnowledgeMatch } from "../retrieval";

const commonWords = new Set(`
  about actually again answer based because below best could describe detail details does explain find found general
  give have having help here how information into know like look make many might more most much need other please
  question really report reports said says should some source sources take tell than that their them then there these
  they thing things those time user want well what when where which while will with would write your document documents
  file files upload uploaded library knowledge according within our yours check list summary summarize compare reference
  and any are can did for from get got had has her him his its may must not one only out over per same see she the this
  too two under use uses very was were who why yes you
  adalah agar akan anda apa apakah atau atas bagi bawah baik bagaimana bahwa banyak berapa bisa buat bukan dalam dari
  dapat dengan dimana dokumen dokumennya hanya ingin ini itu jadi kalau kami kamu karena kemudian lagi lebih maka mana
  mana saja masih melihat menggunakan mereka milik mungkin nilai pakai pada paling pernah punya saat saja sama sampai
  sangat saya sebutkan secara sebuah sebelum segera sebagai setelah seperti saya siapa sudah supaya tadi tahu tanpa
  tentang tersebut tetapi tidak tolong untuk yang berkas sumber pustaka ringkas jelaskan apakah berdasarkan menurut
`.trim().split(/\s+/u));

export function retrievalSignals(text: string) {
  const tokens = text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+(?:[-_.][\p{L}\p{N}]+)*/gu) ?? [];
  const terms = [...new Set(tokens.filter((term) => term.length >= 3 && !commonWords.has(term) && !/^\d+$/u.test(term)))].slice(0, 18);
  const identifiers = terms.filter((term) => term.length >= 4 && /[a-z]/i.test(term) && /\d/u.test(term));
  return { terms, identifiers };
}

export function mentionsKnowledge(text: string) {
  return /\.(?:pdf|md|markdown|txt|docx|csv)\b/iu.test(text)
    || /\b(?:my|our|the|these|those|this|selected|uploaded|attached|indexed)\s+(?:(?:selected|uploaded|attached|indexed)\s+)?(?:documents?|sources?|notes|files?|knowledge base|library)\b/iu.test(text)
    || /\b(?:from|using|in|according to|based on|cite|summarize)\s+(?:available\s+)?(?:documents?|sources?|notes|files?|knowledge base)\b/iu.test(text)
    || /\b(?:according to|based on|from|using|cite|summari[sz]e|what (?:does|do|did))\s+(?:my|our|the|this|that|these|those)\s+(?:[\p{L}\p{N}][\p{L}\p{N}_.-]*\s+){1,6}(?:documents?|notes?|files?|pdfs?|spreadsheets?)\b/iu.test(text)
    || /\b(?:dokumen|berkas|catatan|sumber|pustaka)\s+(?:saya|kami|ini|itu|yang|tersebut)\b/iu.test(text)
    || /\b(?:dari|menurut|berdasarkan|ringkas)\s+(?:dokumen|berkas|catatan|sumber|pustaka)\b/iu.test(text);
}

export function isClearlyGeneral(text: string) {
  return /^(?:(?:hi|hello|hey|good (?:morning|evening)|thanks|halo|hai|terima kasih)[\s!,.]*$|(?:please\s+)?(?:tell me a joke|write (?:me )?(?:a |an )?(?:poem|story)|translate\b|brainstorm\b|what is \d+\s*[-+*/]))/iu.test(text.trim());
}

export async function shouldRetrieve(
  workspaceId: string,
  preferences: ConversationPreferences,
  question: string,
) {
  const { mode, documentIds } = preferences;
  if (mode === "general" || documentIds?.length === 0) return false;
  if (mode === "knowledge" || mentionsKnowledge(question)) return true;
  if (isClearlyGeneral(question)) return false;
  if (documentIds?.length) return true;
  const { terms, identifiers } = retrievalSignals(question);
  return hasKnowledgeMatch(workspaceId, documentIds, terms, identifiers);
}
