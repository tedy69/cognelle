import { CircleAlert, CircleCheck, Clock3, LoaderCircle, Trash2 } from "lucide-react";

const statuses: Record<string, { label: string; tone: string; icon: typeof CircleCheck }> = {
  queued: { label: "Queued", tone: "neutral", icon: Clock3 },
  processing: { label: "Processing", tone: "progress", icon: LoaderCircle },
  extracting: { label: "Extracting", tone: "progress", icon: LoaderCircle },
  splitting: { label: "Splitting", tone: "progress", icon: LoaderCircle },
  embedding: { label: "Embedding", tone: "progress", icon: LoaderCircle },
  ready: { label: "Ready", tone: "success", icon: CircleCheck },
  failed: { label: "Failed", tone: "danger", icon: CircleAlert },
  deleting: { label: "Deleting", tone: "neutral", icon: Trash2 },
  unavailable: { label: "Unavailable", tone: "neutral", icon: CircleAlert },
};

export function Status({ status }: { status: string }) {
  const { label, tone, icon: Icon } = statuses[status] ?? statuses.unavailable;
  return <span className={`status status-${tone}`}><Icon aria-hidden="true" /> {label}</span>;
}
