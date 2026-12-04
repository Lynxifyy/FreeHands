import { create } from "zustand";

interface BrowserEntry {
  url: string;
  screenshotSrc: string;
}

interface BrowserState {
  // URL of the last page the agent navigated to in the browser panel.
  url: string;
  // Base64-encoded screenshot of the browser window, when the tool provides one.
  screenshotSrc: string;
  // Snapshots observed from the agent, oldest first.
  entries: BrowserEntry[];
  entryIndex: number;
  // Bumped by reload so the image element remounts.
  reloadNonce: number;
}

interface BrowserStore extends BrowserState {
  setUrl: (url: string) => void;
  setScreenshotSrc: (screenshotSrc: string) => void;
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  reset: () => void;
}

const initialState: BrowserState = {
  url: "",
  screenshotSrc: "",
  entries: [],
  entryIndex: -1,
  reloadNonce: 0,
};

function currentEntry(state: BrowserState): BrowserEntry | undefined {
  return state.entries[state.entryIndex];
}

export const useBrowserStore = create<BrowserStore>((set) => ({
  ...initialState,
  setUrl: (url: string) =>
    set((state) => {
      const entry = currentEntry(state);
      if (!entry) {
        return {
          url,
          entries: [{ url, screenshotSrc: state.screenshotSrc }],
          entryIndex: 0,
        };
      }
      const entries = [...state.entries];
      entries[state.entryIndex] = { ...entry, url };
      return { url, entries };
    }),
  setScreenshotSrc: (screenshotSrc: string) =>
    set((state) => {
      if (state.screenshotSrc === screenshotSrc) return state;
      const entry = currentEntry(state);
      if (!entry) {
        return {
          screenshotSrc,
          entries: [{ url: state.url, screenshotSrc }],
          entryIndex: 0,
        };
      }
      const entries = [
        ...state.entries.slice(0, state.entryIndex + 1),
        { url: state.url, screenshotSrc },
      ];
      return {
        screenshotSrc,
        entries,
        entryIndex: entries.length - 1,
      };
    }),
  goBack: () =>
    set((state) => {
      if (state.entryIndex <= 0) return state;
      const entryIndex = state.entryIndex - 1;
      const entry = state.entries[entryIndex];
      return {
        entryIndex,
        url: entry.url,
        screenshotSrc: entry.screenshotSrc,
      };
    }),
  goForward: () =>
    set((state) => {
      if (state.entryIndex >= state.entries.length - 1) return state;
      const entryIndex = state.entryIndex + 1;
      const entry = state.entries[entryIndex];
      return {
        entryIndex,
        url: entry.url,
        screenshotSrc: entry.screenshotSrc,
      };
    }),
  reload: () => set((state) => ({ reloadNonce: state.reloadNonce + 1 })),
  reset: () => set(initialState),
}));
