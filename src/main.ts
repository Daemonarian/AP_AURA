import "./style.css";
import { initArchipelagoPanel } from "./archipelago";
import { initMusicPlayerPanel } from "./player";
import { initPlaylistEditorPanel } from "./playlist";

const player = initMusicPlayerPanel();
const playlist = initPlaylistEditorPanel();
const archipelago = initArchipelagoPanel();

function syncUI(): void {
  const tracks = playlist.tracks;
  const current = player.getCurrentTrack();

  archipelago.setTrackCount(tracks.length);
  playlist.setActiveTrackId(current?.id ?? null);
  player.setCanPlay(tracks.length > 0);
}

function syncArchipelagoTrack(): void {
  const apState = archipelago.getState();
  if (apState.status !== "connected") return;

  const index = apState.selectedTrackIndex;
  const tracks = playlist.tracks;

  if (index === null || index < 0 || index >= tracks.length) {
    player.stop();
    return;
  }

  const targetTrack = tracks[index];
  const playingTrack = player.getPlayingTrack();

  if (
    playingTrack !== null &&
    playingTrack.id === targetTrack.id &&
    playingTrack.src === targetTrack.src
  ) {
    if (playingTrack.title !== targetTrack.title) {
      player.updateTrackMetadata(targetTrack);
    }
    return;
  }

  void player.playTrack(targetTrack, { autoplay: true });
}

archipelago.onConnectionChange(({ connected }) => {
  if (connected) {
    syncArchipelagoTrack();
  }
  syncUI();
});

archipelago.onTrackChange(() => {
  syncArchipelagoTrack();
});

playlist.onPlaylistChanged(({ tracks, previousTracks }) => {
  archipelago.setTrackCount(tracks.length);

  if (archipelago.getState().status === "connected") {
    syncArchipelagoTrack();
    syncUI();
    return;
  }

  const current = player.getCurrentTrack();

  if (tracks.length === 0) {
    player.stop();
    syncUI();
    return;
  }

  if (!current) {
    void player.playTrack(tracks[0], { autoplay: false });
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
    void player.playTrack(tracks[nextIndex], { autoplay: player.isPlaying() });
  }

  syncUI();
});

playlist.onTrackSelect(({ track }) => {
  if (player.getCurrentTrack()?.id === track.id) {
    void player.togglePlayPause();
  } else {
    void player.playTrack(track, { autoplay: true });
  }
});

player.onPlayRequest(() => {
  if (archipelago.getState().status === "connected") {
    syncArchipelagoTrack();
  } else if (playlist.tracks.length > 0) {
    void player.playTrack(playlist.tracks[0], { autoplay: true });
  }
});

player.onPlaybackChange(() => {
  syncUI();
});

syncUI();
