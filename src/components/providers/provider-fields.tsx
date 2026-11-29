import type { ProviderDefinition, ProviderType } from "@/lib/ai-providers";

export function ProviderSelect({ providers, value, onChange, credentialsConfigured, disabled }: {
  providers: ProviderDefinition[];
  value: ProviderType;
  onChange: (value: ProviderType) => void;
  credentialsConfigured: boolean;
  disabled: boolean;
}) {
  return (
    <label className="field">Provider
      <select value={value} disabled={disabled} onChange={({ target }) => {
        const definition = providers.find(({ id }) => id === target.value);
        if (definition) onChange(definition.id);
      }}>
        {providers.map(({ id, label, keyRequired }) => <option key={id} value={id} disabled={keyRequired && !credentialsConfigured}>{label}</option>)}
      </select>
    </label>
  );
}

export function ProviderKeyInput({ required, disabled }: { required: boolean; disabled: boolean }) {
  return (
    <label className="field">API key
      <input type="password" name="apiKey" autoComplete="new-password" spellCheck={false} autoCapitalize="none"
        required={required} disabled={disabled} maxLength={2048} />
    </label>
  );
}

export function ProviderUrlInput({ value, onChange, disabled }: {
  value: string;
  onChange: (url: string) => void;
  disabled: boolean;
}) {
  return (
    <label className="field">Base URL
      <input type="url" placeholder="https://example.com/v1" autoCapitalize="none" spellCheck={false}
        value={value} onChange={({ target }) => onChange(target.value)} required disabled={disabled} maxLength={2048} />
      <small>Local addresses require administrator approval.</small>
    </label>
  );
}
