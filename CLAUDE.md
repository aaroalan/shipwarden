# ShipWarden

## Writing

Write the UI text, code comments and docs in Simplified Technical English. Use short sentences, active voice and simple
tenses.

Write natural amounts of time:

- Write "a few seconds", "a few minutes" and "a few days".
- Do not write "some seconds", "some minutes" or "some days". These phrases are not natural English.

Use the progressive tense ("is ...ing" or "...ing") for work that is in progress now. This exception to the "simple
tenses" rule applies to status labels, progress messages, notices and errors about the current state:

- Write "Agent is working", "Running", "Waiting for approval" and "The agent is asking a question."
- Do not write "Agent works", "Runs", "Waits for approval" or "The agent asks a question." These phrases are not
  natural English for a current state.

Use the simple present for what always happens, for example "ShipWarden uses the saved token" or "Each agent works in
its own git worktree".

## CLI and MCP parity

The `shipwarden` CLI and the MCP server must do what the UI does. A user or an agent must be able to do each action of
the window without the window. This rule applies to each change, not only to the CLI and MCP code.

Each action is one operation. The spec is in `src/shared/ops.ts`, and the handler is in `src/main/ops`. The CLI makes
its commands from the specs (`plan.step.add` is `shipwarden plan step add`), and the MCP server makes its tools from
them (`plan_step_add`). So an operation gives both at the same time. Do not add a CLI command or an MCP tool by hand.

### When the rule applies

- You add an action to the UI, for example a new button, a menu item, or a new field in a form that saves something.
- You change what a UI action does, for example a new option or a new check. Change the operation in the same way.
- You add a new kind of data that the user can create, change, or delete.

The rule does not apply to state of the view only: the selected tab, a scroll position, an open panel, a filter of a
list, or the layout. It also does not apply to the settings and the setup screens (the token, the connections, the
theme), unless an agent needs them for its work.

When an action cannot be an operation, for example because it needs a file dialog, write the reason in the change.

### How to add or change an operation

Do all these steps in the same change as the UI action:

1. Add or change the spec in `OPS` (`src/shared/ops.ts`): the name, the title, the description, the params, and the
   kind. Write the description and the param text in strict Simplified Technical English. An agent reads them.
2. Add the handler to the map of its area in `src/main/ops` (`core-ops.ts`, `plan-ops.ts`, `automation-ops.ts`,
   `pr-ops.ts`, or `task-ops.ts`). A new area gets a new file and an entry in `src/main/ops/index.ts`.
3. Use the same code as the UI. Do not write a second copy of the logic.
   - Logic that the main process and the page both need goes into `src/shared` as pure functions (for example
     `applyPlanEdit` in `src/shared/plan-edits.ts`).
   - An action that changes the state of the page (agent tabs, the worktree list, plans, the plan runner, or the
     automation engine) goes through the page bridge: a new `CliPageRequest` in `src/shared/cli.ts` and a case in
     `runCliRequest` (`src/renderer/src/app/use-cli-bridge.ts`). The page then runs the same functions as the button.
   - A main-process service that the handler needs goes into `OpsService` (`src/main/ops/ops-runner.ts`), and
     `services.ts` gives the real one.
4. Keep the caches correct. After a write in the main process, send the change to the page, and let the page patch its
   cache (for example `mcp:pullRequestChanged` or `tasks:taskChanged`). Do not make the page load the data again.
5. Select the kind:
   - "read": the action changes nothing. No approval.
   - "write": the action changes something. The user approves it the first time in each worktree.
   - "confirm": the action is difficult to undo (a merge, a delete, a stop, or a remove). The user approves each call.
   Call `call.approve(summary)` before the change. The summary tells the user exactly what changes.
6. Check the input and the state before the approval, so a wrong call fails without a dialog. Give an error that tells
   the agent what to do next, for example the list of the valid values.
7. Add tests to `src/main/ops/ops.test.ts`. The test "has a handler for each operation" fails when a spec or a handler
   is missing.
8. Update the docs. `src/shared/ops.test.ts` fails when an operation is not in `docs/cli.md` and `docs/mcp-server.md`.
   - `docs/cli.md`: the table of commands. Add an example for a new area.
   - `docs/mcp-server.md`: the table of the app tools.
   - `skills/shipwarden/SKILL.md`: add the command when agents often need it.
   - The user doc of the feature, for example `docs/automations.md`, when the CLI or the tool adds something.

Do not change the name or the params of an operation that exists. Scripts and agents use them. Add a new param or a
new operation instead. The first CLI commands keep their old approval IDs (the `approval` field) for the same reason.
