import "./style.css";
import { initArchipelagoPanel } from "./archipelago";
import { initMusicPlayerPanel } from "./player";
import { initPlaylistEditorPanel } from "./playlist";

const player = initMusicPlayerPanel();
const playlist = initPlaylistEditorPanel();
const archipelago = initArchipelagoPanel();

function getCurrentTrackIndex(): number {
  const current = player.getCurrentTrack();
  if (!current) return -1;
  return playlist.tracks.findIndex((track) => track.id === current.id);
}

function syncUI(): void {
  const tracks = playlist.tracks;
  const current = player.getCurrentTrack();
  const currentIndex = getCurrentTrackIndex();

  archipelago.setTrackCount(tracks.length);
  playlist.setActiveTrackId(current?.id ?? null);
  player.setNavigationState({
    canPlay: tracks.length > 0,
    canPrev: currentIndex > 0,
    canNext: currentIndex >= 0 && currentIndex < tracks.length - 1,
  });
}

playlist.onPlaylistChanged(({ tracks, previousTracks }) => {
  const current = player.getCurrentTrack();

  if (tracks.length === 0) {
    player.stop();
    syncUI();
    return;
  }

  if (!current) {
    void player.playTrack(tracks[0], { autoplay: false, loop: false });
    syncUI();
    return;
  }

  const updatedCurrent = tracks.find((track) => track.id === current.id);
  if (updatedCurrent) {
    player.updateTrackMetadata(updatedCurrent);
  } else {
    const prevIndex = previousTracks.findIndex(
      (track) => track.id === current.id,
    );
    const nextIndex = Math.min(Math.max(prevIndex, 0), tracks.length - 1);
    void player.playTrack(tracks[nextIndex], {
      autoplay: player.isPlaying(),
      loop: player.getState().loop,
    });
  }

  syncUI();
});

playlist.onTrackSelect(({ track }) => {
  if (player.getCurrentTrack()?.id === track.id) {
    void player.togglePlayPause();
  } else {
    void player.playTrack(track, { autoplay: true, loop: false });
  }
});

player.onPlayRequest(() => {
  if (playlist.tracks.length > 0) {
    void player.playTrack(playlist.tracks[0], { autoplay: true, loop: false });
  }
});

player.onPrev(() => {
  const index = getCurrentTrackIndex();
  if (index > 0) {
    void player.playTrack(playlist.tracks[index - 1], {
      autoplay: player.isPlaying(),
      loop: false,
    });
  }
});

player.onNext(() => {
  const index = getCurrentTrackIndex();
  if (index >= 0 && index < playlist.tracks.length - 1) {
    void player.playTrack(playlist.tracks[index + 1], {
      autoplay: player.isPlaying(),
      loop: false,
    });
  }
});

player.onTrackEnded(() => {
  const index = getCurrentTrackIndex();
  if (index >= 0 && index < playlist.tracks.length - 1) {
    void player.playTrack(playlist.tracks[index + 1], {
      autoplay: true,
      loop: false,
    });
  }
});

player.onPlaybackChange(() => {
  syncUI();
});

syncUI();
