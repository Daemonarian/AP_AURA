import "./style.css";
import { initArchipelagoPanel } from "./archipelago";

interface Track {
  id: string;
  title: string;
  src: string;
  isObjectUrl?: boolean;
}

const STORAGE_KEY = "aura_playlist_v1";

const audio = new Audio();
audio.preload = "metadata";

// DOM references
const nowPlayingTitle =
  document.querySelector<HTMLElement>("#now-playing-title")!;
const playBtn = document.querySelector<HTMLButtonElement>("#play-btn")!;
const prevBtn = document.querySelector<HTMLButtonElement>("#prev-btn")!;
const nextBtn = document.querySelector<HTMLButtonElement>("#next-btn")!;
const seekBar = document.querySelector<HTMLInputElement>("#seek-bar")!;
const currentTimeEl = document.querySelector<HTMLElement>("#current-time")!;
const durationTimeEl = document.querySelector<HTMLElement>("#duration-time")!;
const volumeBar = document.querySelector<HTMLInputElement>("#volume-bar")!;
const addUrlForm = document.querySelector<HTMLFormElement>("#add-url-form")!;
const titleInput =
  document.querySelector<HTMLInputElement>("#track-title-input")!;
const urlInput = document.querySelector<HTMLInputElement>("#track-url-input")!;
const fileInput = document.querySelector<HTMLInputElement>("#file-input")!;
const clearBtn = document.querySelector<HTMLButtonElement>("#clear-btn")!;
const playlistEl = document.querySelector<HTMLUListElement>("#playlist")!;

let tracks: Track[] = loadSavedTracks();
let currentIndex = -1;
let isSeeking = false;

const archipelago = initArchipelagoPanel();

function loadSavedTracks(): Track[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Track[];
    // Blob/Object URLs do not survive page reloads
    return Array.isArray(parsed)
      ? parsed.filter((t) => !t.isObjectUrl && t.src)
      : [];
  } catch {
    return [];
  }
}

function saveTracks(): void {
  const serializable = tracks.filter((t) => !t.isObjectUrl);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(serializable));
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function getCurrentTrack(): Track | null {
  return currentIndex >= 0 && currentIndex < tracks.length
    ? tracks[currentIndex]
    : null;
}

async function selectTrack(index: number, autoplay = true): Promise<void> {
  if (index < 0 || index >= tracks.length) {
    currentIndex = -1;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    render();
    return;
  }

  currentIndex = index;
  const track = tracks[currentIndex];
  audio.src = track.src;
  audio.load();
  render();

  if (autoplay) {
    try {
      await audio.play();
    } catch {
      // Autoplay or unsupported/unreachable source can reject; UI stays synced
    }
    render();
  }
}

function moveTrack(fromIndex: number, delta: -1 | 1): void {
  const toIndex = fromIndex + delta;
  if (toIndex < 0 || toIndex >= tracks.length) return;

  const activeId = getCurrentTrack()?.id;
  const [moved] = tracks.splice(fromIndex, 1);
  tracks.splice(toIndex, 0, moved);

  currentIndex = activeId ? tracks.findIndex((t) => t.id === activeId) : -1;
  saveTracks();
  render();
}

function renameTrack(index: number): void {
  const track = tracks[index];
  if (!track) return;

  const nextTitle = window.prompt("Rename track:", track.title);
  if (nextTitle !== null && nextTitle.trim() !== "") {
    track.title = nextTitle.trim();
    saveTracks();
    render();
  }
}

function removeTrack(index: number): void {
  const track = tracks[index];
  if (!track) return;

  if (track.isObjectUrl) {
    URL.revokeObjectURL(track.src);
  }

  const wasCurrent = index === currentIndex;
  const prevCurrentId = getCurrentTrack()?.id;

  tracks.splice(index, 1);
  saveTracks();

  if (tracks.length === 0) {
    void selectTrack(-1, false);
    return;
  }

  if (wasCurrent) {
    const nextIdx = Math.min(index, tracks.length - 1);
    void selectTrack(nextIdx, !audio.paused);
  } else if (prevCurrentId) {
    currentIndex = tracks.findIndex((t) => t.id === prevCurrentId);
    render();
  }
}

function render(): void {
  archipelago.setTrackCount(tracks.length);

  const current = getCurrentTrack();
  nowPlayingTitle.textContent = current ? current.title : "No track selected";
  playBtn.textContent = !audio.paused && current ? "Pause" : "Play";
  playBtn.disabled = tracks.length === 0;
  prevBtn.disabled = currentIndex <= 0;
  nextBtn.disabled = currentIndex < 0 || currentIndex >= tracks.length - 1;

  playlistEl.innerHTML = "";

  if (tracks.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty-state";
    empty.textContent =
      "Playlist is empty. Add an audio URL or local audio files.";
    playlistEl.appendChild(empty);
    return;
  }

  tracks.forEach((track, index) => {
    const li = document.createElement("li");
    li.className = `track-item${index === currentIndex ? " active" : ""}`;

    const selectBtn = document.createElement("button");
    selectBtn.type = "button";
    selectBtn.className = "track-select";
    selectBtn.textContent = `${index + 1}. ${track.title}`;
    selectBtn.title = track.title;
    selectBtn.addEventListener("click", () => {
      if (index === currentIndex) {
        if (audio.paused) {
          void audio.play().finally(render);
        } else {
          audio.pause();
          render();
        }
      } else {
        void selectTrack(index, true);
      }
    });

    const actions = document.createElement("div");
    actions.className = "track-actions";

    const upBtn = document.createElement("button");
    upBtn.type = "button";
    upBtn.textContent = "↑";
    upBtn.title = "Move up";
    upBtn.disabled = index === 0;
    upBtn.addEventListener("click", () => moveTrack(index, -1));

    const downBtn = document.createElement("button");
    downBtn.type = "button";
    downBtn.textContent = "↓";
    downBtn.title = "Move down";
    downBtn.disabled = index === tracks.length - 1;
    downBtn.addEventListener("click", () => moveTrack(index, 1));

    const renameBtn = document.createElement("button");
    renameBtn.type = "button";
    renameBtn.textContent = "Rename";
    renameBtn.addEventListener("click", () => renameTrack(index));

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.textContent = "✕";
    delBtn.title = "Remove";
    delBtn.addEventListener("click", () => removeTrack(index));

    actions.append(upBtn, downBtn, renameBtn, delBtn);
    li.append(selectBtn, actions);
    playlistEl.appendChild(li);
  });
}

// Event listeners
playBtn.addEventListener("click", () => {
  if (tracks.length === 0) return;
  if (currentIndex === -1) {
    void selectTrack(0, true);
    return;
  }
  if (audio.paused) {
    void audio.play().finally(render);
  } else {
    audio.pause();
    render();
  }
});

prevBtn.addEventListener("click", () => {
  if (currentIndex > 0) {
    void selectTrack(currentIndex - 1, !audio.paused);
  }
});

nextBtn.addEventListener("click", () => {
  if (currentIndex < tracks.length - 1) {
    void selectTrack(currentIndex + 1, !audio.paused);
  }
});

audio.addEventListener("loadedmetadata", () => {
  durationTimeEl.textContent = formatTime(audio.duration);
  seekBar.max = Number.isFinite(audio.duration)
    ? String(audio.duration)
    : "100";
});

audio.addEventListener("timeupdate", () => {
  if (isSeeking) return;
  currentTimeEl.textContent = formatTime(audio.currentTime);
  seekBar.value = String(audio.currentTime);
});

audio.addEventListener("ended", () => {
  if (currentIndex < tracks.length - 1) {
    void selectTrack(currentIndex + 1, true);
  } else {
    render();
  }
});

audio.addEventListener("play", render);
audio.addEventListener("pause", render);

seekBar.addEventListener("input", () => {
  isSeeking = true;
  currentTimeEl.textContent = formatTime(Number(seekBar.value));
});

seekBar.addEventListener("change", () => {
  audio.currentTime = Number(seekBar.value);
  isSeeking = false;
});

volumeBar.addEventListener("input", () => {
  audio.volume = Number(volumeBar.value);
});

addUrlForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const src = urlInput.value.trim();
  if (!src) return;

  const fallbackName = decodeURIComponent(
    src.split("/").pop()?.split("?")[0] || "Audio Track",
  );
  const title = titleInput.value.trim() || fallbackName;

  tracks.push({
    id: crypto.randomUUID(),
    title,
    src,
  });

  saveTracks();
  titleInput.value = "";
  urlInput.value = "";

  if (currentIndex === -1) {
    void selectTrack(0, false);
  } else {
    render();
  }
});

fileInput.addEventListener("change", () => {
  const files = Array.from(fileInput.files ?? []);
  if (files.length === 0) return;

  const firstNewIndex = tracks.length;
  for (const file of files) {
    const cleanName = file.name.replace(/\.[^/.]+$/, "");
    tracks.push({
      id: crypto.randomUUID(),
      title: cleanName || file.name,
      src: URL.createObjectURL(file),
      isObjectUrl: true,
    });
  }

  fileInput.value = "";
  if (currentIndex === -1) {
    void selectTrack(firstNewIndex, false);
  } else {
    render();
  }
});

clearBtn.addEventListener("click", () => {
  for (const track of tracks) {
    if (track.isObjectUrl) {
      URL.revokeObjectURL(track.src);
    }
  }
  tracks = [];
  saveTracks();
  void selectTrack(-1, false);
});

audio.volume = Number(volumeBar.value);
render();
