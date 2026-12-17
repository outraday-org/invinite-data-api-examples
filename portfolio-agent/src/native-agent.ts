import { AgentSessionRuntime, InteractiveMode } from '@earendil-works/pi-coding-agent';
import { runResearch, type RunnerHost } from './runner.ts';
import { RunnerRefusal } from './tools/process-supervisor.ts';
import { isModelKeyName } from './model-route.ts';
import type { SessionExecutor } from './pi-session.ts';
/** Installed Pi1.8 has no supported pre-I/O command/startup admission hook.
 * Fail BEFORE InteractiveMode construction: it reads ambient keybindings itself,
 * and private share/import/export/shortcut handlers bypass the model tool roster.
 * This is a CODE blocker, never a caller/owner boolean or missing-network assumption. */
export function requireNativeCommandBoundary(): void { throw new RunnerRefusal('native_sdk_command_boundary_unavailable'); }
/** Real Pi TUI over the SAME bounded session; blocked until the SDK supplies the above boundary.
 * No recorded/synthetic conversation renderer or vendor-private method patch. */
export const nativeInteractive: SessionExecutor = async (prepared, prompt, images) => {
  requireNativeCommandBoundary();
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.env.PI_OFFLINE !== '1' || Object.keys(process.env).some(isModelKeyName)) throw new RunnerRefusal('native_environment');
  // TUI session/cwd switching cannot recreate an ambient runtime.
  prepared.expectImages(images);
  const runtime = new AgentSessionRuntime(prepared.session, prepared.services, async () => { throw new RunnerRefusal('session_switch_refused'); });
  // Auxiliary summarization has an independent model road: disabled, never paid fallback.
  prepared.session.compact = async () => { throw new RunnerRefusal('auxiliary_model_refused'); };
  const mode = new InteractiveMode(runtime, { initialMessage: prompt, initialImages: images, startupDiagnostics: [] });
  try {
    return await new Promise<string>((accept, reject) => {
      const unsubscribe = prepared.session.subscribe(event => {
        if (event.type !== 'agent_end') return;
        unsubscribe();
        try { accept(prepared.finalText()); } catch { reject(new RunnerRefusal('native_incomplete')); }
      });
      void mode.run().catch(() => { unsubscribe(); reject(new RunnerRefusal('native_incomplete')); });
    });
  } finally { mode.stop(); }
};
export const runNativeResearch = async (request: unknown, host: RunnerHost) => { requireNativeCommandBoundary(); return runResearch(request, host, nativeInteractive); };
// No CLI dynamically imports an arbitrary model-supplied host module. The trusted
// Task20 constructs a bounded RunnerHost for runResearch; runNativeResearch is
// additionally CODE-blocked by requireNativeCommandBoundary before UI startup.
// This harmless preflight never opens auth, a provider, a Sheet or a browser.
if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  process.stdout.write(JSON.stringify({ status: 'blocked', code: 'trusted_supervisor_and_owner_readiness_required', providerCalls: 0 }) + '\n');
  process.exitCode = 2;
}
