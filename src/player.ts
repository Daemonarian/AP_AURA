import { EventBus, ObservableModel } from "./common";
import type { AudioTrack, Unsubscribe } from "./common";

export type { AudioTrack, Unsubscribe };

// ---------------------------------------------------------------------------
// Domain Types & Model
// ---------------------------------------------------------------------------

export interface MusicPlayerState {
  readonly currentTrack: AudioTrack | null;
  readonly isPlaying: boolean;
  readonly loop: boolean;
  readonly currentTime: number;
  readonly duration: number;
  readonly volume: number;
  readonly canPlay: boolean;
  readonly canPrev: boolean;
  readonly canNext: boolean;
}

export interface NavigationState {
  readonly canPlay?: boolean;
  readonly canPrev?: boolean;
  readonly canNext?: boolean;
}

export interface PlayTrackOptions {
  readonly autoplay?: boolean;
  readonly loop?: boolean;
}

export interface PlaybackChangeEvent {
  readonly currentTrack: AudioTrack | null;
  readonly isPlaying: boolean;
  readonly loop: boolean;
}

export type PlaybackChangeListener = (event: PlaybackChangeEvent) => void;

type MusicPlayerEvents = {
  playbackChange: PlaybackChangeEvent;
  prevRequest: undefined;
  nextRequest: undefined;
  playRequest: undefined;
  trackEnded: undefined;
};

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export class MusicPlayerModel extends ObservableModel<MusicPlayerState> {
  public constructor(initialVolume = 0.8) {
    super({
      currentTrack: null,
      isPlaying: false,
      loop: false,
      currentTime: 0,
      duration: 0,
      volume: initialVolume,
      canPlay: false,
      canPrev: false,
      canNext: false,
    });
  }

  public setTrack(track: AudioTrack | null, loop: boolean): void {
    const isSameSource =
      track !== null &&
      this.state.currentTrack !== null &&
      track.id === this.state.currentTrack.id &&
      track.src === this.state.currentTrack.src;

    if (isSameSource) {
      this.setState({
        currentTrack: Object.freeze({ ...track }),
        loop,
      });
      return;
    }

    this.setState({
      currentTrack: track ? Object.freeze({ ...track }) : null,
      isPlaying: false,
      loop,
      currentTime: 0,
      duration: 0,
    });
  }

  public updateTrackMetadata(track: AudioTrack): void {
    if (this.state.currentTrack?.id !== track.id) return;
    this.setState({ currentTrack: Object.freeze({ ...track }) });
  }

  public setPlaying(isPlaying: boolean): void {
    this.setState({ isPlaying });
  }

  public setLoop(loop: boolean): void {
    this.setState({ loop });
  }

  public setCurrentTime(currentTime: number): void {
    this.setState({
      currentTime: Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0,
    });
  }

  public setDuration(duration: number): void {
    this.setState({
      duration: Number.isFinite(duration) ? Math.max(0, duration) : 0,
    });
  }

  public setVolume(volume: number): void {
    const clamped = Number.isFinite(volume)
      ? Math.min(1, Math.max(0, volume))
      : 0.8;
    this.setState({ volume: clamped });
  }

  public setNavigation(nav: NavigationState): void {
    this.setState({
      ...(nav.canPlay !== undefined ? { canPlay: nav.canPlay } : {}),
      ...(nav.canPrev !== undefined ? { canPrev: nav.canPrev } : {}),
      ...(nav.canNext !== undefined ? { canNext: nav.canNext } : {}),
    });
  }
}

// ---------------------------------------------------------------------------
// View (Observes MusicPlayerModel and updates HTML panel)
// ---------------------------------------------------------------------------

interface MusicPlayerViewHandlers {
  onPlayToggle: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (timeSeconds: number) => void;
  onVolumeChange: (volume: number) => void;
}

export class MusicPlayerView {
  readonly #nowPlayingTitle: HTMLElement;
  readonly #playBtn: HTMLButtonElement;
  readonly #prevBtn: HTMLButtonElement;
  readonly #nextBtn: HTMLButtonElement;
  readonly #seekBar: HTMLInputElement;
  readonly #currentTimeEl: HTMLElement;
  readonly #durationTimeEl: HTMLElement;
  readonly #volumeBar: HTMLInputElement;
  readonly #unsubscribeModel: Unsubscribe;

  #isSeeking = false;

  public constructor(
    model: MusicPlayerModel,
    handlers: MusicPlayerViewHandlers,
  ) {
    this.#nowPlayingTitle =
      document.querySelector<HTMLElement>("#now-playing-title")!;
    this.#playBtn = document.querySelector<HTMLButtonElement>("#play-btn")!;
    this.#prevBtn = document.querySelector<HTMLButtonElement>("#prev-btn")!;
    this.#nextBtn = document.querySelector<HTMLButtonElement>("#next-btn")!;
    this.#seekBar = document.querySelector<HTMLInputElement>("#seek-bar")!;
    this.#currentTimeEl =
      document.querySelector<HTMLElement>("#current-time")!;
    this.#durationTimeEl =
      document.querySelector<HTMLElement>("#duration-time")!;
    this.#volumeBar = document.querySelector<HTMLInputElement>("#volume-bar")!;

    this.#playBtn.addEventListener("click", () => handlers.onPlayToggle());
    this.#prevBtn.addEventListener("click", () => handlers.onPrev());
    this.#nextBtn.addEventListener("click", () => handlers.onNext());

    this.#seekBar.addEventListener("input", () => {
      this.#isSeeking = true;
      this.#currentTimeEl.textContent = formatTime(Number(this.#seekBar.value));
    });

    this.#seekBar.addEventListener("change", () => {
      handlers.onSeek(Number(this.#seekBar.value));
      this.#isSeeking = false;
    });

    this.#volumeBar.addEventListener("input", () => {
      handlers.onVolumeChange(Number(this.#volumeBar.value));
    });

    this.#unsubscribeModel = model.subscribe((state) => {
      this.render(state);
    });

    this.render(model.state);
  }

  public get initialVolume(): number {
    return Number(this.#volumeBar.value);
  }

  public render(state: Readonly<MusicPlayerState>): void {
    this.#nowPlayingTitle.textContent = state.currentTrack
      ? state.currentTrack.title
      : "No track selected";
    this.#playBtn.textContent =
      state.isPlaying && state.currentTrack ? "Pause" : "Play";
    this.#playBtn.disabled = !state.canPlay && state.currentTrack === null;
    this.#prevBtn.disabled = !state.canPrev;
    this.#nextBtn.disabled = !state.canNext;

    this.#durationTimeEl.textContent = formatTime(state.duration);
    this.#seekBar.max = state.duration > 0 ? String(state.duration) : "100";

    if (!this.#isSeeking) {
      this.#currentTimeEl.textContent = formatTime(state.currentTime);
      this.#seekBar.value = String(state.currentTime);
    }

    if (Number(this.#volumeBar.value) !== state.volume) {
      this.#volumeBar.value = String(state.volume);
    }
  }

  public dispose(): void {
    this.#unsubscribeModel();
  }
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

export interface MusicPlayerController {
  playTrack: (
    track: AudioTrack | null,
    options?: PlayTrackOptions,
  ) => Promise<void>;
  playTrackOnLoop: (track: AudioTrack) => Promise<void>;
  getCurrentTrack: () => AudioTrack | null;
  getPlayingTrack: () => AudioTrack | null;
  isPlaying: () => boolean;
  getState: () => Readonly<MusicPlayerState>;
  togglePlayPause: () => Promise<void>;
  pause: () => void;
  stop: () => void;
  updateTrackMetadata: (track: AudioTrack) => void;
  setNavigationState: (nav: NavigationState) => void;
  onPlaybackChange: (listener: PlaybackChangeListener) => Unsubscribe;
  onPrev: (listener: () => void) => Unsubscribe;
  onNext: (listener: () => void) => Unsubscribe;
  onTrackEnded: (listener: () => void) => Unsubscribe;
  onPlayRequest: (listener: () => void) => Unsubscribe;
}

export function initMusicPlayerPanel(): MusicPlayerController {
  const audio = new Audio();
  audio.preload = "metadata";

  const volumeBarEl = document.querySelector<HTMLInputElement>("#volume-bar");
  const initialVolume = volumeBarEl ? Number(volumeBarEl.value) : 0.8;

  const model = new MusicPlayerModel(initialVolume);
  const events = new EventBus<MusicPlayerEvents>();

  audio.volume = model.state.volume;

  model.subscribe((next, prev) => {
    if (
      next.currentTrack !== prev.currentTrack ||
      next.isPlaying !== prev.isPlaying ||
      next.loop !== prev.loop
    ) {
      events.emit("playbackChange", {
        currentTrack: next.currentTrack,
        isPlaying: next.isPlaying,
        loop: next.loop,
      });
    }
  });

  async function tryPlay(): Promise<void> {
    try {
      await audio.play();
    } catch {
      // Autoplay or unsupported/unreachable source can reject; UI stays synced
    }
    model.setPlaying(!audio.paused && model.state.currentTrack !== null);
  }

  function stop(): void {
    audio.pause();
    audio.loop = false;
    audio.removeAttribute("src");
    audio.load();
    model.setTrack(null, false);
  }

  async function playTrack(
    track: AudioTrack | null,
    options: PlayTrackOptions = {},
  ): Promise<void> {
    const autoplay = options.autoplay ?? true;
    const loop = options.loop ?? false;

    if (!track) {
      stop();
      return;
    }

    const current = model.state.currentTrack;
    const isSameTrack =
      current !== null && current.id === track.id && current.src === track.src;

    audio.loop = loop;
    model.setTrack(track, loop);

    if (!isSameTrack) {
      audio.src = track.src;
      audio.load();
    }

    if (autoplay) {
      if (!isSameTrack || audio.paused) {
        await tryPlay();
      }
    } else if (!audio.paused) {
      audio.pause();
      model.setPlaying(false);
    }
  }

  async function playTrackOnLoop(track: AudioTrack): Promise<void> {
    await playTrack(track, { autoplay: true, loop: true });
  }

  function pause(): void {
    audio.pause();
    model.setPlaying(false);
  }

  async function togglePlayPause(): Promise<void> {
    if (!model.state.currentTrack) {
      events.emit("playRequest", undefined);
      return;
    }
    if (audio.paused) {
      await tryPlay();
    } else {
      pause();
    }
  }

  audio.addEventListener("loadedmetadata", () => {
    model.setDuration(audio.duration);
  });

  audio.addEventListener("timeupdate", () => {
    model.setCurrentTime(audio.currentTime);
  });

  audio.addEventListener("play", () => {
    model.setPlaying(true);
  });

  audio.addEventListener("pause", () => {
    model.setPlaying(false);
  });

  audio.addEventListener("ended", () => {
    if (!audio.loop) {
      model.setPlaying(false);
      events.emit("trackEnded", undefined);
    }
  });

  new MusicPlayerView(model, {
    onPlayToggle: () => {
      void togglePlayPause();
    },
    onPrev: () => {
      events.emit("prevRequest", undefined);
    },
    onNext: () => {
      events.emit("nextRequest", undefined);
    },
    onSeek: (timeSeconds) => {
      audio.currentTime = timeSeconds;
      model.setCurrentTime(timeSeconds);
    },
    onVolumeChange: (volume) => {
      audio.volume = volume;
      model.setVolume(volume);
    },
  });

  return {
    playTrack,
    playTrackOnLoop,
    getCurrentTrack: () => model.state.currentTrack,
    getPlayingTrack: () =>
      model.state.isPlaying ? model.state.currentTrack : null,
    isPlaying: () => model.state.isPlaying,
    getState: () => model.state,
    togglePlayPause,
    pause,
    stop,
    updateTrackMetadata: (track: AudioTrack) =>
      model.updateTrackMetadata(track),
    setNavigationState: (nav: NavigationState) => model.setNavigation(nav),
    onPlaybackChange: (listener: PlaybackChangeListener) =>
      events.on("playbackChange", listener),
    onPrev: (listener: () => void) => events.on("prevRequest", listener),
    onNext: (listener: () => void) => events.on("nextRequest", listener),
    onTrackEnded: (listener: () => void) => events.on("trackEnded", listener),
    onPlayRequest: (listener: () => void) => events.on("playRequest", listener),
  };
}
