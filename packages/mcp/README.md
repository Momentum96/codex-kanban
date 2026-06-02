# Codex Kanban MCP

Role-safe Kanban tools for Codex workers. Mutation tools require the current run context through `CK_TASK_ID`, `CK_RUN_ID`, and `CK_RUN_OWNER`.

## Tools

- `kanban_show`
- `kanban_list_tasks`
- `kanban_list_runs`
- `kanban_comment`
- `kanban_complete`
- `kanban_block`
- `kanban_heartbeat`
- `kanban_list_allowed`
- `kanban_read_event_log`

The MVP intentionally does not expose arbitrary file read/write, dispatcher start/cancel, or unbounded child task creation.
