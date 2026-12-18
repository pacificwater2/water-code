# Water Code plan

## Current milestone

Make long coding sessions inspectable and repeatable across the CLI and bridge. The initial runtime, project extensions, task workers and editor integration shipped in v0.1.0. See the [changelog](CHANGELOG.md) for the feature history.

### Implemented on main

- Separate the Anthropic message window from the saved transcript.
- Keep native tool calls distinct from examples in answer text.
- Reuse root project instructions and discover skills by description.
- Verify permission outcomes, saved state and API requests with offline fixtures.

### Next experiments

1. Replay a fixed set of read, patch and verification tasks against a pinned live model. Record task completion, repeated reads, usage, latency and unexpected file changes across trials.
2. Compare the current window with a summary of older exchanges. Include follow-up questions that depend on facts just outside the window. Keep the summary only if those tasks improve without losing user constraints.
3. Evaluate explicit project trust before importing plugins or launching MCP servers. Test the same project through startup, project switches and task workers.

## Regression checks

- `npm run verify -- --bridge` covers tests and CLI, adapter, provider, editor and localhost checks.
- `npm run ship-check` also covers package installation, real Git worktrees and release metadata. Run the bridge check separately.
