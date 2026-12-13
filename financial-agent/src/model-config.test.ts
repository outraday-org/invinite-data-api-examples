import assert from "node:assert/strict";
import test from "node:test";
import { defaultModel, readNativeConfig } from "./model-config.ts";
import { nativePiArgs, nativePiEnv } from "./native-agent.ts";

const data = { INVINITE_DATA_API_KEY: "test-data-key" };
const cases = [
  { model: defaultModel, key: "ANTHROPIC_API_KEY" },
  { model: "anthropic/claude-sonnet-5-5", key: "ANTHROPIC_API_KEY" },
  { model: "anthropic/claude-haiku-5-5", key: "ANTHROPIC_API_KEY" },
  { model: "openai/gpt-5.4", key: "OPENAI_API_KEY" },
  { model: "openai/gpt-5-mini", key: "OPENAI_API_KEY" },
  { model: "google/gemini-2.5-pro", key: "GEMINI_API_KEY" },
  { model: "google/gemini-2.5-flash", key: "GEMINI_API_KEY" },
];

for (const { model, key } of cases) {
  test(`configures and isolates ${model} with only ${key}`, async () => {
    const result = await readNativeConfig({ ...data, AGENT_MODEL: model, [key]: "test-model-key" });
    assert.ok(result.config, result.error);
    assert.deepEqual(result.config, { data: data.INVINITE_DATA_API_KEY, model, keyVariable: key, apiKey: "test-model-key" });
    const args = nativePiArgs("isolated-test-dir", result.config.model);
    assert.equal(args[args.indexOf("--model") + 1], model);
    assert.equal(args[args.indexOf("--models") + 1], model);
    assert.ok(!args.includes("test-model-key"));
    const env = nativePiEnv("isolated-test-dir", result.config, {
      PATH: "/bin", TERM: "xterm", ANTHROPIC_API_KEY: "other-anthropic",
      OPENAI_API_KEY: "other-openai", GEMINI_API_KEY: "other-google",
      OPENAI_BASE_URL: "https://untrusted.invalid", ANTHROPIC_BASE_URL: "https://untrusted.invalid",
      GOOGLE_APPLICATION_CREDENTIALS: "/other/credentials", PI_CODING_AGENT_DIR: "/other/settings",
      HOME: "/real/home", UNRELATED_SECRET: "other-secret",
    });
    assert.deepEqual(env, {
      PATH: "/bin", TERM: "xterm", HOME: "isolated-test-dir", USERPROFILE: "isolated-test-dir",
      [key]: "test-model-key", ...data,
    });
  });
}

test("defaults to Opus 5.5 and reads keys from .env", async () => {
  const result = await readNativeConfig({}, { ...data, ANTHROPIC_API_KEY: "test-key" });
  assert.equal(result.config?.model, defaultModel);
  assert.equal(result.config?.apiKey, "test-key");
  const args = nativePiArgs("isolated-test-dir");
  assert.equal(args[args.indexOf("--model") + 1], defaultModel);
});

test("shell overrides .env model and keys independently, trimming whitespace", async () => {
  const result = await readNativeConfig({ AGENT_MODEL: " openai/gpt-5.4 ", OPENAI_API_KEY: " shell-key " }, {
    ...data, AGENT_MODEL: defaultModel, ANTHROPIC_API_KEY: "file-anthropic-key", OPENAI_API_KEY: "file-openai-key",
  });
  assert.equal(result.config?.model, "openai/gpt-5.4");
  assert.equal(result.config?.apiKey, "shell-key");
  assert.equal(result.config?.data, data.INVINITE_DATA_API_KEY);
});

test("requires only the selected provider key, with explicit missing-key errors", async () => {
  for (const { model, key } of cases) {
    const result = await readNativeConfig({ ...data, AGENT_MODEL: model });
    assert.equal(result.error, `Set ${key} in financial-agent/.env or the environment.`);
  }
  assert.equal((await readNativeConfig({})).error,
    "Set INVINITE_DATA_API_KEY and ANTHROPIC_API_KEY in financial-agent/.env or the environment.");
});

test("rejects blank and example keys, without falling back to .env", async () => {
  for (const key of ["", " ", "sk-ant-XXX", "sk-XXX", "gemini_XXX"]) {
    const result = await readNativeConfig({ ...data, ANTHROPIC_API_KEY: key }, { ANTHROPIC_API_KEY: "valid-file-key" });
    assert.match(result.error!, /Set ANTHROPIC_API_KEY/);
  }
  assert.match((await readNativeConfig({ INVINITE_DATA_API_KEY: "invd_XXX", ANTHROPIC_API_KEY: "test-key" })).error!, /Set INVINITE_DATA_API_KEY/);
});

test("rejects unknown models, unsupported providers and ambiguous selectors without echoing input", async () => {
  for (const model of ["", "claude-opus-5-5", "openai/no-such-model", "anthropic/no-such-model", "google/gemini-no-such-model",
    "google/gemma-4-31b-it", "google/deep-research-preview-04-2026", "other/model", "openai/gpt-5.4/extra", "openai/*", "openai/gpt-5.4,anthropic/claude-opus-5-5"]) {
    const result = await readNativeConfig({ ...data, AGENT_MODEL: model, ANTHROPIC_API_KEY: "secret-key" });
    assert.ok(!result.config);
    assert.match(result.error!, /AGENT_MODEL/);
    assert.ok(!result.error!.includes("secret-key"));
  }
});
