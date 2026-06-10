import type { FormEvent } from "react";
import type { DASHBOARD_COLUMNS } from "./ui-state.js";

export type CreateTarget = (typeof DASHBOARD_COLUMNS)[number]["status"];

interface BoardControlsProps {
  readonly body: string;
  readonly createOpen: boolean;
  readonly createTarget: CreateTarget;
  readonly notice: string;
  readonly searchQuery: string;
  readonly settingsOpen: boolean;
  readonly title: string;
  readonly onBodyChange: (value: string) => void;
  readonly onClearFilters: () => void;
  readonly onCreateSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  readonly onOpenCreate: (target: CreateTarget) => void;
  readonly onRefresh: () => Promise<void>;
  readonly onSearchQueryChange: (value: string) => void;
  readonly onSettingsToggle: () => void;
  readonly onTargetChange: (value: CreateTarget) => void;
  readonly onTitleChange: (value: string) => void;
}

export function BoardControls(props: BoardControlsProps): React.JSX.Element {
  return (
    <>
      <section className="board-toolbar" aria-label="Board controls">
        <button className="primary-button" onClick={() => props.onOpenCreate("backlog")} type="button">
          + New card
        </button>
        <button
          aria-expanded={props.settingsOpen}
          className="toolbar-button"
          onClick={props.onSettingsToggle}
          type="button"
        >
          Settings
        </button>
        <label className="search-box">
          <span>Search</span>
          <input
            name="search"
            onChange={(event) => props.onSearchQueryChange(event.target.value)}
            placeholder="Search"
            value={props.searchQuery}
          />
        </label>
        <button className="toolbar-button" onClick={() => void props.onRefresh()} type="button">
          Refresh
        </button>
        <button className="toolbar-button" onClick={props.onClearFilters} type="button">
          Clear filters
        </button>
        <p className="notice" role="status">
          {props.notice}
        </p>
      </section>

      {props.createOpen ? (
        <form className="quick-create" onSubmit={(event) => void props.onCreateSubmit(event)}>
          <label>
            <span>Title</span>
            <input name="title" onChange={(event) => props.onTitleChange(event.target.value)} required value={props.title} />
          </label>
          <label>
            <span>Body</span>
            <textarea name="body" onChange={(event) => props.onBodyChange(event.target.value)} required value={props.body} />
          </label>
          <label>
            <span>Lane</span>
            <select
              name="createTarget"
              onChange={(event) => props.onTargetChange(event.target.value === "triage" ? "triage" : "backlog")}
              value={props.createTarget === "triage" ? "triage" : "backlog"}
            >
              <option value="backlog">Backlog</option>
              <option value="triage">Triage</option>
            </select>
          </label>
          <button type="submit">Create</button>
        </form>
      ) : null}
    </>
  );
}
