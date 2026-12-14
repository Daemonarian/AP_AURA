import { EventBus, ObservableModel } from "./common";
import type { AudioTrack, Unsubscribe } from "./common";

export type { AudioTrack, Unsubscribe };

const STORAGE_KEY = "aura_playlist_v1";

// ---------------------------------------------------------------------------
// Domain Types & Model
// ---------------------------------------------------------------------------

export interface PlaylistState {
  readonly tracks: readonly AudioTrack[];
  readonly activeTrackId: string | null;
}

export interface PlaylistChangedEvent {
  readonly tracks: readonly AudioTrack[];
  readonly previousTracks: readonly AudioTrack[];
}

export interface TrackSelectEvent {
  readonly track: AudioTrack;
  readonly index: number;
}

export type PlaylistChangedListener = (event: PlaylistChangedEvent) => void;
export type TrackSelectListener = (event: TrackSelectEvent) => void;

type PlaylistModelEvents = {
  playlistChanged: PlaylistChangedEvent;
};

function loadSavedTracks(): AudioTrack[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AudioTrack[];
    // Blob/Object URLs do not survive page reloads
    return Array.isArray(parsed)
      ? parsed.filter((t) => !t.isObjectUrl && Boolean(t.src))
      : [];
  } catch {
    return [];
  }
}

function saveTracks(tracks: readonly AudioTrack[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    const serializable = tracks.filter((t) => !t.isObjectUrl);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serializable));
  } catch {
    // Ignore storage errors (e.g. quota exceeded or private mode)
  }
}

function revokeObjectUrl(track: AudioTrack): void {
  if (track.isObjectUrl && typeof URL !== "undefined") {
    URL.revokeObjectURL(track.src);
  }
}

export class PlaylistModel extends ObservableModel<PlaylistState> {
  readonly #events = new EventBus<PlaylistModelEvents>();

  public constructor(initialTracks: readonly AudioTrack[] = loadSavedTracks()) {
    super({
      tracks: Object.freeze([...initialTracks]),
      activeTrackId: null,
    });
  }

  public get tracks(): readonly AudioTrack[] {
    return this.state.tracks;
  }

  public onPlaylistChanged(listener: PlaylistChangedListener): Unsubscribe {
    return this.#events.on("playlistChanged", listener);
  }

  public setActiveTrackId(activeTrackId: string | null): void {
    this.setState({ activeTrackId });
  }

  public addTrack(track: AudioTrack): void {
    this.#commitTracks([...this.state.tracks, Object.freeze({ ...track })]);
  }

  public addUrlTrack(rawUrl: string, rawTitle?: string): AudioTrack | null {
    const src = rawUrl.trim();
    if (!src) return null;

    const fallbackName = decodeURIComponent(
      src.split("/").pop()?.split("?")[0] || "Audio Track",
    );
    const title = rawTitle?.trim() || fallbackName;
    const track: AudioTrack = Object.freeze({
      id: crypto.randomUUID(),
      title,
      src,
    });

    this.#commitTracks([...this.state.tracks, track]);
    return track;
  }

  public addLocalFiles(files: readonly File[]): AudioTrack[] {
    if (files.length === 0) return [];

    const added: AudioTrack[] = files.map((file) => {
      const cleanName = file.name.replace(/\.[^/.]+$/, "");
      return Object.freeze({
        id: crypto.randomUUID(),
        title: cleanName || file.name,
        src: URL.createObjectURL(file),
        isObjectUrl: true,
      });
    });

    this.#commitTracks([...this.state.tracks, ...added]);
    return added;
  }

  public moveTrack(fromIndex: number, delta: -1 | 1): void {
    const toIndex = fromIndex + delta;
    if (
      fromIndex < 0 ||
      fromIndex >= this.state.tracks.length ||
      toIndex < 0 ||
      toIndex >= this.state.tracks.length
    ) {
      return;
    }

    const next = [...this.state.tracks];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    this.#commitTracks(next);
  }

  public renameTrack(index: number, nextTitle: string): void {
    const track = this.state.tracks[index];
    const trimmed = nextTitle.trim();
    if (!track || !trimmed || trimmed === track.title) return;

    const next = [...this.state.tracks];
    next[index] = Object.freeze({ ...track, title: trimmed });
    this.#commitTracks(next);
  }

  public removeTrack(index: number): void {
    const track = this.state.tracks[index];
    if (!track) return;

    revokeObjectUrl(track);
    const next = [...this.state.tracks];
    next.splice(index, 1);
    this.#commitTracks(next);
  }

  public clear(): void {
    if (this.state.tracks.length === 0) return;

    for (const track of this.state.tracks) {
      revokeObjectUrl(track);
    }
    this.#commitTracks([]);
  }

  #commitTracks(nextTracks: AudioTrack[]): void {
    const previousTracks = this.state.tracks;
    const frozenTracks = Object.freeze(nextTracks);
    saveTracks(frozenTracks);
    this.setState({ tracks: frozenTracks });
    this.#events.emit("playlistChanged", {
      tracks: frozenTracks,
      previousTracks,
    });
  }
}

// ---------------------------------------------------------------------------
// View (Observes PlaylistModel and updates HTML panel)
// ---------------------------------------------------------------------------

interface PlaylistViewHandlers {
  onAddUrl: (url: string, title: string) => void;
  onAddFiles: (files: File[]) => void;
  onClear: () => void;
  onSelect: (track: AudioTrack, index: number) => void;
  onMove: (index: number, delta: -1 | 1) => void;
  onRename: (index: number) => void;
  onRemove: (index: number) => void;
}

export class PlaylistEditorView {
  readonly #addUrlForm: HTMLFormElement;
  readonly #titleInput: HTMLInputElement;
  readonly #urlInput: HTMLInputElement;
  readonly #fileInput: HTMLInputElement;
  readonly #clearBtn: HTMLButtonElement;
  readonly #playlistEl: HTMLUListElement;
  readonly #handlers: PlaylistViewHandlers;
  readonly #unsubscribeModel: Unsubscribe;

  public constructor(model: PlaylistModel, handlers: PlaylistViewHandlers) {
    this.#addUrlForm =
      document.querySelector<HTMLFormElement>("#add-url-form")!;
    this.#titleInput =
      document.querySelector<HTMLInputElement>("#track-title-input")!;
    this.#urlInput =
      document.querySelector<HTMLInputElement>("#track-url-input")!;
    this.#fileInput = document.querySelector<HTMLInputElement>("#file-input")!;
    this.#clearBtn = document.querySelector<HTMLButtonElement>("#clear-btn")!;
    this.#playlistEl = document.querySelector<HTMLUListElement>("#playlist")!;
    this.#handlers = handlers;

    this.#addUrlForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const src = this.#urlInput.value.trim();
      if (!src) return;
      const title = this.#titleInput.value;
      this.#titleInput.value = "";
      this.#urlInput.value = "";
      this.#handlers.onAddUrl(src, title);
    });

    this.#fileInput.addEventListener("change", () => {
      const files = Array.from(this.#fileInput.files ?? []);
      this.#fileInput.value = "";
      if (files.length > 0) {
        this.#handlers.onAddFiles(files);
      }
    });

    this.#clearBtn.addEventListener("click", () => {
      this.#handlers.onClear();
    });

    this.#unsubscribeModel = model.subscribe((state) => {
      this.render(state);
    });

    this.render(model.state);
  }

  public render(state: Readonly<PlaylistState>): void {
    this.#playlistEl.innerHTML = "";

    if (state.tracks.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty-state";
      empty.textContent =
        "Playlist is empty. Add an audio URL or local audio files.";
      this.#playlistEl.appendChild(empty);
      return;
    }

    state.tracks.forEach((track, index) => {
      const li = document.createElement("li");
      li.className = `track-item${track.id === state.activeTrackId ? " active" : ""}`;

      const selectBtn = document.createElement("button");
      selectBtn.type = "button";
      selectBtn.className = "track-select";
      selectBtn.textContent = `${index + 1}. ${track.title}`;
      selectBtn.title = track.title;
      selectBtn.addEventListener("click", () => {
        this.#handlers.onSelect(track, index);
      });

      const actions = document.createElement("div");
      actions.className = "track-actions";

      const upBtn = document.createElement("button");
      upBtn.type = "button";
      upBtn.textContent = "↑";
      upBtn.title = "Move up";
      upBtn.disabled = index === 0;
      upBtn.addEventListener("click", () => this.#handlers.onMove(index, -1));

      const downBtn = document.createElement("button");
      downBtn.type = "button";
      downBtn.textContent = "↓";
      downBtn.title = "Move down";
      downBtn.disabled = index === state.tracks.length - 1;
      downBtn.addEventListener("click", () => this.#handlers.onMove(index, 1));

      const renameBtn = document.createElement("button");
      renameBtn.type = "button";
      renameBtn.textContent = "Rename";
      renameBtn.addEventListener("click", () => this.#handlers.onRename(index));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.textContent = "✕";
      delBtn.title = "Remove";
      delBtn.addEventListener("click", () => this.#handlers.onRemove(index));

      actions.append(upBtn, downBtn, renameBtn, delBtn);
      li.append(selectBtn, actions);
      this.#playlistEl.appendChild(li);
    });
  }

  public dispose(): void {
    this.#unsubscribeModel();
  }
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

type PlaylistControllerEvents = {
  trackSelect: TrackSelectEvent;
};

export interface PlaylistEditorController {
  readonly tracks: readonly AudioTrack[];
  getTracks: () => readonly AudioTrack[];
  onPlaylistChanged: (listener: PlaylistChangedListener) => Unsubscribe;
  onTrackSelect: (listener: TrackSelectListener) => Unsubscribe;
  setActiveTrackId: (trackId: string | null) => void;
}

export function initPlaylistEditorPanel(): PlaylistEditorController {
  const model = new PlaylistModel();
  const events = new EventBus<PlaylistControllerEvents>();

  new PlaylistEditorView(model, {
    onAddUrl: (url, title) => {
      model.addUrlTrack(url, title);
    },
    onAddFiles: (files) => {
      model.addLocalFiles(files);
    },
    onClear: () => {
      model.clear();
    },
    onSelect: (track, index) => {
      events.emit("trackSelect", { track, index });
    },
    onMove: (index, delta) => {
      model.moveTrack(index, delta);
    },
    onRename: (index) => {
      const track = model.tracks[index];
      if (!track) return;
      const nextTitle = window.prompt("Rename track:", track.title);
      if (nextTitle !== null) {
        model.renameTrack(index, nextTitle);
      }
    },
    onRemove: (index) => {
      model.removeTrack(index);
    },
  });

  return {
    get tracks(): readonly AudioTrack[] {
      return model.tracks;
    },
    getTracks: () => model.tracks,
    onPlaylistChanged: (listener: PlaylistChangedListener) =>
      model.onPlaylistChanged(listener),
    onTrackSelect: (listener: TrackSelectListener) =>
      events.on("trackSelect", listener),
    setActiveTrackId: (trackId: string | null) =>
      model.setActiveTrackId(trackId),
  };
}
