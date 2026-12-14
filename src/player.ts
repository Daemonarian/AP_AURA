import { EventBus, ObservableModel } from "./common";
import type { AudioTrack, Unsubscribe } from "./common";

export type { AudioTrack, Unsubscribe };

const DEFAULT_FADE_DURATION_MS = 500;
const FADE_TICK_MS = 20;

// ---------------------------------------------------------------------------
// Domain Types & Model
// ---------------------------------------------------------------------------

export interface MusicPlayerState {
  readonly currentTrack: AudioTrack | null;
  readonly isPlaying: boolean;
  readonly loop: boolean;
  readonly volume: number;
  readonly canPlay: boolean;
}

export interface MusicPlayerOptions {
  readonly fadeDurationMs?: number;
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
  playRequest: undefined;
  trackEnded: undefined;
};

export class MusicPlayerModel extends ObservableModel<MusicPlayerState> {
  public constructor(initialVolume = 0.8, initialLoop = true) {
    super({
      currentTrack: null,
      isPlaying: false,
      loop: initialLoop,
      volume: initialVolume,
      canPlay: false,
    });
  }

  public setTrack(track: AudioTrack | null, loop?: boolean): void {
    const nextLoop = loop ?? this.state.loop;
    const isSameSource =
      track !== null &&
      this.state.currentTrack !== null &&
      track.id === this.state.currentTrack.id &&
      track.src === this.state.currentTrack.src;

    if (isSameSource) {
      this.setState({
        currentTrack: Object.freeze({ ...track }),
        loop: nextLoop,
      });
      return;
    }

    this.setState({
      currentTrack: track ? Object.freeze({ ...track }) : null,
      isPlaying: false,
      loop: nextLoop,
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

  public setVolume(volume: number): void {
    const clamped = Number.isFinite(volume)
      ? Math.min(1, Math.max(0, volume))
      : 0.8;
    this.setState({ volume: clamped });
  }

  public setCanPlay(canPlay: boolean): void {
    this.setState({ canPlay });
  }
}

// ---------------------------------------------------------------------------
// View (Observes MusicPlayerModel and updates HTML panel)
// ---------------------------------------------------------------------------

interface MusicPlayerViewHandlers {
  onPlayToggle: () => void;
  onLoopChange: (loop: boolean) => void;
  onVolumeChange: (volume: number) => void;
}

export class MusicPlayerView {
  readonly #nowPlayingTitle: HTMLElement;
  readonly #playBtn: HTMLButtonElement;
  readonly #loopCheckbox: HTMLInputElement;
  readonly #volumeBar: HTMLInputElement;
  readonly #unsubscribeModel: Unsubscribe;

  public constructor(
    model: MusicPlayerModel,
    handlers: MusicPlayerViewHandlers,
  ) {
    this.#nowPlayingTitle =
      document.querySelector<HTMLElement>("#now-playing-title")!;
    this.#playBtn = document.querySelector<HTMLButtonElement>("#play-btn")!;
    this.#loopCheckbox =
      document.querySelector<HTMLInputElement>("#loop-checkbox")!;
    this.#volumeBar = document.querySelector<HTMLInputElement>("#volume-bar")!;

    this.#playBtn.addEventListener("click", () => handlers.onPlayToggle());

    this.#loopCheckbox.addEventListener("change", () => {
      handlers.onLoopChange(this.#loopCheckbox.checked);
    });

    this.#volumeBar.addEventListener("input", () => {
      handlers.onVolumeChange(Number(this.#volumeBar.value));
    });

    this.#unsubscribeModel = model.subscribe((state) => {
      this.render(state);
    });

    this.render(model.state);
  }

  public render(state: Readonly<MusicPlayerState>): void {
    this.#nowPlayingTitle.textContent = state.currentTrack
      ? state.currentTrack.title
      : "No track selected";
    this.#playBtn.textContent =
      state.isPlaying && state.currentTrack ? "Pause" : "Play";
    this.#playBtn.disabled = !state.canPlay && state.currentTrack === null;

    if (this.#loopCheckbox.checked !== state.loop) {
      this.#loopCheckbox.checked = state.loop;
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
  setLoop: (loop: boolean) => void;
  setCanPlay: (canPlay: boolean) => void;
  updateTrackMetadata: (track: AudioTrack) => void;
  onPlaybackChange: (listener: PlaybackChangeListener) => Unsubscribe;
  onTrackEnded: (listener: () => void) => Unsubscribe;
  onPlayRequest: (listener: () => void) => Unsubscribe;
}

export function initMusicPlayerPanel(
  options: MusicPlayerOptions = {},
): MusicPlayerController {
  const fadeDurationMs = Math.max(
    0,
    options.fadeDurationMs ?? DEFAULT_FADE_DURATION_MS,
  );

  const audio = new Audio();
  audio.preload = "metadata";

  const volumeBarEl = document.querySelector<HTMLInputElement>("#volume-bar");
  const loopCheckboxEl =
    document.querySelector<HTMLInputElement>("#loop-checkbox");
  const initialVolume = volumeBarEl ? Number(volumeBarEl.value) : 0.8;
  const initialLoop = loopCheckboxEl ? loopCheckboxEl.checked : true;

  const model = new MusicPlayerModel(initialVolume, initialLoop);
  const events = new EventBus<MusicPlayerEvents>();

  let fadeGain = 1;
  let transitionId = 0;
  let isSwitchingTrack = false;
  let pendingAutoplayTrackId: string | null = null;
  let activeFadeTimer: ReturnType<typeof setInterval> | null = null;
  let resolvePendingFade: ((completed: boolean) => void) | null = null;

  audio.loop = model.state.loop;
  audio.volume = model.state.volume;

  function applyEffectiveVolume(): void {
    const effective = model.state.volume * fadeGain;
    audio.volume = Math.min(
      1,
      Math.max(0, Number.isFinite(effective) ? effective : 0),
    );
  }

  function cancelActiveFade(): void {
    if (activeFadeTimer !== null) {
      clearInterval(activeFadeTimer);
      activeFadeTimer = null;
    }
    if (resolvePendingFade !== null) {
      const resolve = resolvePendingFade;
      resolvePendingFade = null;
      resolve(false);
    }
  }

  function fadeTo(
    targetGain: number,
    durationMs: number,
    expectedTransitionId: number,
  ): Promise<boolean> {
    cancelActiveFade();

    if (transitionId !== expectedTransitionId) {
      return Promise.resolve(false);
    }

    if (durationMs <= 0 || Math.abs(fadeGain - targetGain) < 0.001) {
      fadeGain = targetGain;
      applyEffectiveVolume();
      return Promise.resolve(true);
    }

    const startGain = fadeGain;
    const startTime = performance.now();

    return new Promise<boolean>((resolve) => {
      resolvePendingFade = resolve;
      activeFadeTimer = setInterval(() => {
        if (transitionId !== expectedTransitionId) {
          cancelActiveFade();
          return;
        }

        const elapsed = performance.now() - startTime;
        const progress = Math.min(1, elapsed / durationMs);
        fadeGain = startGain + (targetGain - startGain) * progress;
        applyEffectiveVolume();

        if (progress >= 1) {
          if (activeFadeTimer !== null) {
            clearInterval(activeFadeTimer);
            activeFadeTimer = null;
          }
          resolvePendingFade = null;
          fadeGain = targetGain;
          applyEffectiveVolume();
          resolve(true);
        }
      }, FADE_TICK_MS);
    });
  }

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

  async function tryPlay(): Promise<boolean> {
    try {
      await audio.play();
      return !audio.paused;
    } catch {
      // Autoplay or unsupported/unreachable source can reject; UI stays synced
      return false;
    }
  }

  function stop(): void {
    transitionId += 1;
    cancelActiveFade();
    isSwitchingTrack = false;
    pendingAutoplayTrackId = null;

    audio.pause();
    audio.removeAttribute("src");
    audio.load();

    fadeGain = 1;
    applyEffectiveVolume();
    model.setTrack(null);
  }

  function pause(): void {
    transitionId += 1;
    cancelActiveFade();
    isSwitchingTrack = false;
    pendingAutoplayTrackId = null;

    audio.pause();
    fadeGain = 1;
    applyEffectiveVolume();
    model.setPlaying(false);
  }

  function setLoop(loop: boolean): void {
    audio.loop = loop;
    model.setLoop(loop);
  }

  async function playTrack(
    track: AudioTrack | null,
    options: PlayTrackOptions = {},
  ): Promise<void> {
    const autoplay = options.autoplay ?? true;
    const loop = options.loop ?? model.state.loop;

    if (!track) {
      stop();
      return;
    }

    const current = model.state.currentTrack;
    const isSameTrack =
      current !== null && current.id === track.id && current.src === track.src;

    audio.loop = loop;

    if (isSameTrack) {
      model.setTrack(track, loop);
      if (autoplay) {
        if (
          pendingAutoplayTrackId === track.id ||
          (!audio.paused && !isSwitchingTrack)
        ) {
          return;
        }
        const myTransition = ++transitionId;
        cancelActiveFade();
        pendingAutoplayTrackId = track.id;
        model.setPlaying(true);

        fadeGain = 0;
        applyEffectiveVolume();
        const started = await tryPlay();
        if (transitionId !== myTransition) return;

        pendingAutoplayTrackId = null;
        if (started) {
          await fadeTo(1, fadeDurationMs, myTransition);
        } else {
          fadeGain = 1;
          applyEffectiveVolume();
          model.setPlaying(false);
        }
      } else {
        pause();
      }
      return;
    }

    const myTransition = ++transitionId;
    cancelActiveFade();

    const shouldFadeOut = !audio.paused && current !== null && fadeGain > 0;

    model.setTrack(track, loop);
    if (autoplay) {
      model.setPlaying(true);
      pendingAutoplayTrackId = track.id;
    }

    isSwitchingTrack = true;

    try {
      if (shouldFadeOut) {
        const fadeOutMs = fadeDurationMs * fadeGain;
        const completed = await fadeTo(0, fadeOutMs, myTransition);
        if (!completed || transitionId !== myTransition) return;
      }

      if (transitionId !== myTransition) return;

      audio.pause();
      audio.src = track.src;
      audio.loop = loop;
      audio.load();

      if (!autoplay) {
        fadeGain = 1;
        applyEffectiveVolume();
        isSwitchingTrack = false;
        model.setPlaying(false);
        return;
      }

      fadeGain = 0;
      applyEffectiveVolume();

      const started = await tryPlay();
      if (transitionId !== myTransition) return;

      isSwitchingTrack = false;
      pendingAutoplayTrackId = null;

      if (started) {
        await fadeTo(1, fadeDurationMs, myTransition);
      } else {
        fadeGain = 1;
        applyEffectiveVolume();
        model.setPlaying(false);
      }
    } finally {
      if (transitionId === myTransition) {
        isSwitchingTrack = false;
        pendingAutoplayTrackId = null;
      }
    }
  }

  async function playTrackOnLoop(track: AudioTrack): Promise<void> {
    await playTrack(track, { autoplay: true, loop: true });
  }

  async function togglePlayPause(): Promise<void> {
    if (!model.state.currentTrack) {
      events.emit("playRequest", undefined);
      return;
    }

    if (audio.paused && pendingAutoplayTrackId === null) {
      transitionId += 1;
      cancelActiveFade();
      fadeGain = 1;
      applyEffectiveVolume();
      const started = await tryPlay();
      model.setPlaying(started);
    } else {
      pause();
    }
  }

  audio.addEventListener("play", () => {
    if (!isSwitchingTrack) {
      model.setPlaying(true);
    }
  });

  audio.addEventListener("pause", () => {
    if (!isSwitchingTrack) {
      model.setPlaying(false);
    }
  });

  audio.addEventListener("ended", () => {
    if (!audio.loop && !isSwitchingTrack) {
      model.setPlaying(false);
      events.emit("trackEnded", undefined);
    }
  });

  new MusicPlayerView(model, {
    onPlayToggle: () => {
      void togglePlayPause();
    },
    onLoopChange: (loop) => {
      setLoop(loop);
    },
    onVolumeChange: (volume) => {
      model.setVolume(volume);
      applyEffectiveVolume();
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
    setLoop,
    setCanPlay: (canPlay: boolean) => model.setCanPlay(canPlay),
    updateTrackMetadata: (track: AudioTrack) =>
      model.updateTrackMetadata(track),
    onPlaybackChange: (listener: PlaybackChangeListener) =>
      events.on("playbackChange", listener),
    onTrackEnded: (listener: () => void) => events.on("trackEnded", listener),
    onPlayRequest: (listener: () => void) => events.on("playRequest", listener),
  };
}
