import { EventBus, ObservableModel } from "./common";
import type { AudioTrack, Unsubscribe } from "./common";

export type { AudioTrack, Unsubscribe };

const STORAGE_KEY = "aura_playlist_v1";
const AUDIO_EXTENSION_PATTERN =
  /\.(mp3|wav|ogg|flac|m4a|aac|opus|webm|weba|mid|midi|wma|aiff|aif)$/i;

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

export function isAudioFile(file: Pick<File, "type" | "name">): boolean {
  if (file.type && file.type.startsWith("audio/")) {
    return true;
  }
  return AUDIO_EXTENSION_PATTERN.test(file.name);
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
    const audioFiles = files.filter(isAudioFile);
    if (audioFiles.length === 0) return [];

    const added: AudioTrack[] = audioFiles.map((file) => {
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

  public reorderTrack(fromIndex: number, toIndex: number): void {
    const len = this.state.tracks.length;
    if (
      fromIndex < 0 ||
      fromIndex >= len ||
      toIndex < 0 ||
      toIndex >= len ||
      fromIndex === toIndex
    ) {
      return;
    }

    const next = [...this.state.tracks];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    this.#commitTracks(next);
  }

  public sortByTitle(): void {
    if (this.state.tracks.length < 2) return;

    const next = [...this.state.tracks].sort((a, b) =>
      a.title.localeCompare(b.title, undefined, {
        numeric: true,
        sensitivity: "base",
      }),
    );

    const changed = next.some((track, i) => track.id !== this.state.tracks[i].id);
    if (!changed) return;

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
  onSort: () => void;
  onClear: () => void;
  onSelect: (track: AudioTrack, index: number) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
  onRename: (index: number) => void;
  onRemove: (index: number) => void;
}

function hasDraggedFiles(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer) return false;
  return Array.from(dataTransfer.types).includes("Files");
}

export class PlaylistEditorView {
  readonly #editorEl: HTMLElement;
  readonly #addUrlForm: HTMLFormElement;
  readonly #titleInput: HTMLInputElement;
  readonly #urlInput: HTMLInputElement;
  readonly #fileInput: HTMLInputElement;
  readonly #sortBtn: HTMLButtonElement;
  readonly #clearBtn: HTMLButtonElement;
  readonly #playlistEl: HTMLUListElement;
  readonly #handlers: PlaylistViewHandlers;
  readonly #unsubscribeModel: Unsubscribe;

  #draggedIndex: number | null = null;
  #fileDragDepth = 0;

  public constructor(model: PlaylistModel, handlers: PlaylistViewHandlers) {
    this.#editorEl = document.querySelector<HTMLElement>(".editor")!;
    this.#addUrlForm =
      document.querySelector<HTMLFormElement>("#add-url-form")!;
    this.#titleInput =
      document.querySelector<HTMLInputElement>("#track-title-input")!;
    this.#urlInput =
      document.querySelector<HTMLInputElement>("#track-url-input")!;
    this.#fileInput = document.querySelector<HTMLInputElement>("#file-input")!;
    this.#sortBtn = document.querySelector<HTMLButtonElement>("#sort-btn")!;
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

    this.#sortBtn.addEventListener("click", () => {
      this.#handlers.onSort();
    });

    this.#clearBtn.addEventListener("click", () => {
      this.#handlers.onClear();
    });

    this.#setupFileDropZone();

    this.#unsubscribeModel = model.subscribe((state) => {
      this.render(state);
    });

    this.render(model.state);
  }

  #setupFileDropZone(): void {
    this.#editorEl.addEventListener("dragenter", (e) => {
      if (this.#draggedIndex !== null || !hasDraggedFiles(e.dataTransfer)) {
        return;
      }
      e.preventDefault();
      this.#fileDragDepth += 1;
      this.#editorEl.classList.add("file-drag-over");
    });

    this.#editorEl.addEventListener("dragover", (e) => {
      if (this.#draggedIndex !== null || !hasDraggedFiles(e.dataTransfer)) {
        return;
      }
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "copy";
      }
    });

    this.#editorEl.addEventListener("dragleave", () => {
      if (this.#fileDragDepth <= 0) return;
      this.#fileDragDepth -= 1;
      if (this.#fileDragDepth === 0) {
        this.#editorEl.classList.remove("file-drag-over");
      }
    });

    this.#editorEl.addEventListener("drop", (e) => {
      if (this.#draggedIndex !== null || !hasDraggedFiles(e.dataTransfer)) {
        return;
      }
      e.preventDefault();
      this.#fileDragDepth = 0;
      this.#editorEl.classList.remove("file-drag-over");

      const droppedFiles = Array.from(e.dataTransfer?.files ?? []);
      if (droppedFiles.length > 0) {
        this.#handlers.onAddFiles(droppedFiles);
      }
    });
  }

  #clearDropIndicators(): void {
    for (const child of Array.from(this.#playlistEl.children)) {
      child.classList.remove("drag-over-above", "drag-over-below");
    }
  }

  public render(state: Readonly<PlaylistState>): void {
    this.#sortBtn.disabled = state.tracks.length < 2;
    this.#clearBtn.disabled = state.tracks.length === 0;
    this.#playlistEl.innerHTML = "";

    if (state.tracks.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty-state";
      empty.textContent =
        "Playlist is empty. Add an audio URL, choose files, or drag & drop local audio files here.";
      this.#playlistEl.appendChild(empty);
      return;
    }

    const total = state.tracks.length;

    state.tracks.forEach((track, index) => {
      const li = document.createElement("li");
      li.className = `track-item${track.id === state.activeTrackId ? " active" : ""}`;
      li.draggable = true;

      li.addEventListener("dragstart", (e) => {
        this.#draggedIndex = index;
        li.classList.add("dragging");
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", String(index));
        }
      });

      li.addEventListener("dragover", (e) => {
        if (this.#draggedIndex === null) return;
        e.preventDefault();
        if (e.dataTransfer) {
          e.dataTransfer.dropEffect = "move";
        }
        if (this.#draggedIndex === index) {
          this.#clearDropIndicators();
          return;
        }
        const rect = li.getBoundingClientRect();
        const isAbove = e.clientY < rect.top + rect.height / 2;
        this.#clearDropIndicators();
        li.classList.add(isAbove ? "drag-over-above" : "drag-over-below");
      });

      li.addEventListener("dragleave", () => {
        li.classList.remove("drag-over-above", "drag-over-below");
      });

      li.addEventListener("drop", (e) => {
        if (this.#draggedIndex === null) return;
        e.preventDefault();
        e.stopPropagation();

        const fromIndex = this.#draggedIndex;
        const rect = li.getBoundingClientRect();
        const isAbove = e.clientY < rect.top + rect.height / 2;
        const rawInsert = isAbove ? index : index + 1;
        const targetIndex = Math.min(
          total - 1,
          Math.max(0, fromIndex < rawInsert ? rawInsert - 1 : rawInsert),
        );

        this.#draggedIndex = null;
        this.#clearDropIndicators();

        if (fromIndex !== targetIndex) {
          this.#handlers.onReorder(fromIndex, targetIndex);
        }
      });

      li.addEventListener("dragend", () => {
        this.#draggedIndex = null;
        li.classList.remove("dragging");
        this.#clearDropIndicators();
      });

      const dragHandle = document.createElement("span");
      dragHandle.className = "drag-handle";
      dragHandle.textContent = "⋮⋮";
      dragHandle.setAttribute("aria-hidden", "true");
      dragHandle.title = "Drag to reorder";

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

      const renameBtn = document.createElement("button");
      renameBtn.type = "button";
      renameBtn.textContent = "Rename";
      renameBtn.addEventListener("click", () => this.#handlers.onRename(index));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.textContent = "✕";
      delBtn.title = "Remove";
      delBtn.addEventListener("click", () => this.#handlers.onRemove(index));

      actions.append(renameBtn, delBtn);
      li.append(dragHandle, selectBtn, actions);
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
    onSort: () => {
      model.sortByTitle();
    },
    onClear: () => {
      model.clear();
    },
    onSelect: (track, index) => {
      events.emit("trackSelect", { track, index });
    },
    onReorder: (fromIndex, toIndex) => {
      model.reorderTrack(fromIndex, toIndex);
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
