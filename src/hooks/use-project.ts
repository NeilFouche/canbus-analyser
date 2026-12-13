import { useEffect, useReducer } from "react";
import { PROJECT_VERSION, readProject, type AnyNetwork } from "../model/network";

/**
 * The networks being edited, the selected item, and undo history.
 * Saved automatically, so the project is still there after a restart.
 */
const STORAGE_KEY = "project";
const MAX_UNDO = 100;

type Snapshot = { networks: AnyNetwork[]; selectedId: string | null };
type State = Snapshot & { past: Snapshot[]; future: Snapshot[] };

type Action =
  | { type: "select"; id: string | null }
  | { type: "change"; networks: AnyNetwork[]; selectedId?: string | null }
  | { type: "undo" }
  | { type: "redo" };

const snapshot = ({ networks, selectedId }: State): Snapshot => ({ networks, selectedId });

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "select":
      return { ...state, selectedId: action.id };
    case "change":
      return {
        networks: action.networks,
        selectedId: action.selectedId === undefined ? state.selectedId : action.selectedId,
        past: [...state.past, snapshot(state)].slice(-MAX_UNDO),
        future: [],
      };
    case "undo": {
      const previous = state.past.at(-1);
      if (!previous) return state;
      return { ...previous, past: state.past.slice(0, -1), future: [snapshot(state), ...state.future] };
    }
    case "redo": {
      const [next, ...future] = state.future;
      if (!next) return state;
      return { ...next, past: [...state.past, snapshot(state)], future };
    }
  }
}

function load(): State {
  const empty: State = { networks: [], selectedId: null, past: [], future: [] };
  const saved = localStorage.getItem(STORAGE_KEY);
  if (!saved) return empty;
  try {
    const project = JSON.parse(saved);
    const networks = readProject(project);
    if (networks) {
      // Keep the original when it was converted from an older version.
      if (project.version !== PROJECT_VERSION) localStorage.setItem(`${STORAGE_KEY}-v${project.version}`, saved);
      return { ...empty, networks, selectedId: networks[0]?.id ?? null };
    }
  } catch {
    // Not valid JSON: handled below.
  }
  // Keep a copy, because the next change overwrites the saved project.
  localStorage.setItem(`${STORAGE_KEY}-unreadable`, saved);
  return empty;
}

export function useProject() {
  const [state, dispatch] = useReducer(reducer, undefined, load);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: PROJECT_VERSION, networks: state.networks }));
  }, [state.networks]);

  return {
    networks: state.networks,
    selectedId: state.selectedId,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    select: (id: string | null) => dispatch({ type: "select", id }),
    /** Leave selectedId out to keep the current selection. */
    change: (networks: AnyNetwork[], selectedId?: string | null) => dispatch({ type: "change", networks, selectedId }),
    undo: () => dispatch({ type: "undo" }),
    redo: () => dispatch({ type: "redo" }),
  };
}
