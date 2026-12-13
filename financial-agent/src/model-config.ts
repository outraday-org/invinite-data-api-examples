import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";

export const defaultModel = "anthropic/claude-opus-5-5";
const providerKeys = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GEMINI_API_KEY",
} as const;

export type NativeConfig = {
  data: string;
  model: string;
  keyVariable: typeof providerKeys[keyof typeof providerKeys];
  apiKey: string;
};

// Validate against the pinned, local catalog without refreshing it or loading user settings.
export async function readNativeConfig(env: NodeJS.ProcessEnv, file: NodeJS.ProcessEnv = {}): Promise<
  { config: NativeConfig; error?: never } | { config?: never; error: string }
> {
  const value = (name: string) => (env[name] ?? file[name])?.trim();
  const model = value("AGENT_MODEL") ?? defaultModel;
  const [provider, id, extra] = model.split("/");
  if (!Object.hasOwn(providerKeys, provider) || !id || extra !== undefined ||
      (provider === "google" && !id.startsWith("gemini-"))) {
    return { error: "AGENT_MODEL must be anthropic/<model>, openai/<model>, or google/gemini-<model>. See README.md." };
  }
  const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, refreshOnCreate: false });
  const selected = runtime.getModel(provider, id);
  if (!selected || !selected.input.includes("text")) {
    return { error: "AGENT_MODEL is not a text model in the bundled Pi catalog. See README.md for supported examples." };
  }
  const keyVariable = providerKeys[provider as keyof typeof providerKeys];
  const data = value("INVINITE_DATA_API_KEY");
  const apiKey = value(keyVariable);
  const missing = [
    ...(!data || data === "invd_XXX" ? ["INVINITE_DATA_API_KEY"] : []),
    ...(!apiKey || ["sk-ant-XXX", "sk-XXX", "gemini_XXX"].includes(apiKey) ? [keyVariable] : []),
  ];
  if (missing.length) return { error: `Set ${missing.join(" and ")} in financial-agent/.env or the environment.` };
  return { config: { data: data!, model, keyVariable, apiKey: apiKey! } };
}
