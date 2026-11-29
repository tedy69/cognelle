export function CognelleMark() {
  return (
    <svg aria-hidden="true" viewBox="8 8 32 32" fill="currentColor">
      <path d="M36 12.5H23a11.5 11.5 0 0 0 0 23h8l5-5H23a6.5 6.5 0 0 1 0-13h8l5-5ZM23.5 21.5H34l-5 5h-5.5a2.5 2.5 0 0 1 0-5Z" />
    </svg>
  );
}

export function Brand({ markOnly = false }: { markOnly?: boolean }) {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true"><CognelleMark /></span>
      {!markOnly && <span>Cognelle</span>}
    </span>
  );
}
