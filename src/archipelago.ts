import { Client, LoginError, itemsHandlingFlags } from "archipelago.js";
import { hash, formatHash } from "./hash";

const AP_STORAGE_KEY = "aura_ap_connection_v1";

// ---------------------------------------------------------------------------
// Observer / Event Primitives
// ---------------------------------------------------------------------------

export type Unsubscribe = () => void;

export type StateObserver<TState> = (
  state: Readonly<TState>,
  prevState: Readonly<TState>,
) => void;

class EventBus<TEvents extends Record<string, unknown>> {
  readonly #listeners = new Map<
    keyof TEvents,
    Set<(payload: never) => void>
  >();

  public on<K extends keyof TEvents>(
    event: K,
    listener: (payload: TEvents[K]) => void,
  ): Unsubscribe {
    let set = this.#listeners.get(event);
    if (!set) {
      set = new Set();
      this.#listeners.set(event, set);
    }
    set.add(listener as (payload: never) => void);
    return () => {
      set.delete(listener as (payload: never) => void);
    };
  }

  public emit<K extends keyof TEvents>(event: K, payload: TEvents[K]): void {
    const set = this.#listeners.get(event);
    if (!set || set.size === 0) return;
    for (const listener of Array.from(set)) {
      (listener as (payload: TEvents[K]) => void)(payload);
    }
  }
}

class ObservableModel<TState extends object> {
  #state: Readonly<TState>;
  readonly #observers = new Set<StateObserver<TState>>();

  public constructor(initialState: TState) {
    this.#state = Object.freeze({ ...initialState });
  }

  public get state(): Readonly<TState> {
    return this.#state;
  }

  public subscribe(observer: StateObserver<TState>): Unsubscribe {
    this.#observers.add(observer);
    return () => {
      this.#observers.delete(observer);
    };
  }

  protected setState(patch: Partial<TState>): Readonly<TState> {
    const prev = this.#state;
    let changed = false;

    for (const key of Object.keys(patch) as Array<keyof TState>) {
      if (!Object.is(prev[key], patch[key])) {
        changed = true;
        break;
      }
    }

    if (!changed) {
      return prev;
    }

    const next = Object.freeze({ ...prev, ...patch });
    this.#state = next;

    for (const observer of Array.from(this.#observers)) {
      observer(next, prev);
    }

    return next;
  }
}

// ---------------------------------------------------------------------------
// Domain Types & Model
// ---------------------------------------------------------------------------

export type ConnectionStatus = "disconnected" | "connecting" | "connected";

export interface ArchipelagoState {
  readonly status: ConnectionStatus;
  readonly error: string | null;
  readonly server: string;
  readonly slot: string;
  readonly alias: string;
  readonly game: string;
  readonly team: number | null;
  readonly slotNumber: number | null;
  readonly seed: string;
  readonly auraSeed: bigint | null;
  readonly auraSeedDisplay: string;
  readonly checkedLocations: number;
  readonly totalLocations: number;
  readonly itemsReceived: number;
  readonly map: string | null;
  readonly trackCount: number;
  readonly selectedTrackIndex: number | null;
}

export interface ConnectedSessionSnapshot {
  readonly server: string;
  readonly slot: string;
  readonly alias: string;
  readonly game: string;
  readonly team: number;
  readonly slotNumber: number;
  readonly seed: string;
  readonly checkedLocations: number;
  readonly totalLocations: number;
  readonly itemsReceived: number;
}

export interface ConnectionChangeEvent {
  readonly connected: boolean;
  readonly state: Readonly<ArchipelagoState>;
}

export interface TrackChangeEvent {
  readonly trackIndex: number;
  readonly previousTrackIndex: number | null;
  readonly state: Readonly<ArchipelagoState>;
}

export type ConnectionChangeListener = (event: ConnectionChangeEvent) => void;
export type TrackChangeListener = (event: TrackChangeEvent) => void;

type ArchipelagoModelEvents = {
  connectionChange: ConnectionChangeEvent;
  trackChange: TrackChangeEvent;
};

const EMPTY_SESSION_STATE: Omit<
  ArchipelagoState,
  "status" | "error" | "trackCount"
> = {
  server: "",
  slot: "",
  alias: "",
  game: "",
  team: null,
  slotNumber: null,
  seed: "",
  auraSeed: null,
  auraSeedDisplay: "",
  checkedLocations: 0,
  totalLocations: 0,
  itemsReceived: 0,
  map: null,
  selectedTrackIndex: null,
};

function createInitialState(): ArchipelagoState {
  return {
    status: "disconnected",
    error: null,
    ...EMPTY_SESSION_STATE,
    trackCount: 0,
  };
}

function computeAuraSeed(
  seed: string,
  team: number,
  slotNumber: number,
  slotName: string,
  game: string,
): { auraSeed: bigint; auraSeedDisplay: string } {
  const source = `AURA:${seed}:${team}:${slotNumber}:${slotName}:${game}`;
  const auraSeed = hash(source);
  return {
    auraSeed,
    auraSeedDisplay: formatHash(auraSeed),
  };
}

function computeSelectedTrackIndex(state: ArchipelagoState): number | null {
  if (
    state.status !== "connected" ||
    state.trackCount <= 0 ||
    state.auraSeed === null
  ) {
    return null;
  }

  const contextKey =
    state.map !== null
      ? `map:${state.map}`
      : `progress:${state.checkedLocations}:${state.itemsReceived}`;

  const trackHash = hash(`${state.auraSeedDisplay}:${contextKey}`);
  return Number(trackHash % BigInt(state.trackCount));
}

export class ArchipelagoModel extends ObservableModel<ArchipelagoState> {
  readonly #events = new EventBus<ArchipelagoModelEvents>();

  public constructor() {
    super(createInitialState());
  }

  public onConnectionChange(listener: ConnectionChangeListener): Unsubscribe {
    return this.#events.on("connectionChange", listener);
  }

  public onTrackChange(listener: TrackChangeListener): Unsubscribe {
    return this.#events.on("trackChange", listener);
  }

  public setError(error: string | null): void {
    this.setState({ error });
  }

  public setConnecting(): void {
    const wasConnected = this.state.status === "connected";
    const next = this.setState({
      ...EMPTY_SESSION_STATE,
      status: "connecting",
      error: null,
    });

    if (wasConnected) {
      this.#events.emit("connectionChange", { connected: false, state: next });
    }
  }

  public setConnected(snapshot: ConnectedSessionSnapshot): void {
    const wasConnected = this.state.status === "connected";
    const prevTrackIndex = this.state.selectedTrackIndex;
    const { auraSeed, auraSeedDisplay } = computeAuraSeed(
      snapshot.seed,
      snapshot.team,
      snapshot.slotNumber,
      snapshot.slot,
      snapshot.game,
    );

    const patch: Partial<ArchipelagoState> = {
      status: "connected",
      error: null,
      server: snapshot.server,
      slot: snapshot.slot,
      alias: snapshot.alias,
      game: snapshot.game,
      team: snapshot.team,
      slotNumber: snapshot.slotNumber,
      seed: snapshot.seed,
      auraSeed,
      auraSeedDisplay,
      checkedLocations: snapshot.checkedLocations,
      totalLocations: snapshot.totalLocations,
      itemsReceived: snapshot.itemsReceived,
      map: null,
    };

    const selectedTrackIndex = computeSelectedTrackIndex({
      ...this.state,
      ...patch,
    });
    const next = this.setState({ ...patch, selectedTrackIndex });

    if (!wasConnected) {
      this.#events.emit("connectionChange", { connected: true, state: next });
    }

    if (
      selectedTrackIndex !== null &&
      selectedTrackIndex !== prevTrackIndex
    ) {
      this.#events.emit("trackChange", {
        trackIndex: selectedTrackIndex,
        previousTrackIndex: prevTrackIndex,
        state: next,
      });
    }
  }

  public setDisconnected(error: string | null = null): void {
    const wasConnected = this.state.status === "connected";
    const next = this.setState({
      ...EMPTY_SESSION_STATE,
      status: "disconnected",
      error,
    });

    if (wasConnected) {
      this.#events.emit("connectionChange", { connected: false, state: next });
    }
  }

  public updateChecks(checkedLocations: number, totalLocations: number): void {
    this.#updateWithTrackSelection({ checkedLocations, totalLocations });
  }

  public updateItemsReceived(itemsReceived: number): void {
    this.#updateWithTrackSelection({ itemsReceived });
  }

  public updateAlias(alias: string): void {
    this.setState({ alias });
  }

  public updateMap(map: string | null): void {
    this.#updateWithTrackSelection({ map });
  }

  public setTrackCount(count: number): void {
    const normalized = Number.isFinite(count)
      ? Math.max(0, Math.floor(count))
      : 0;
    this.#updateWithTrackSelection({ trackCount: normalized });
  }

  #updateWithTrackSelection(
    patch: Partial<ArchipelagoState>,
  ): Readonly<ArchipelagoState> {
    const prevTrackIndex = this.state.selectedTrackIndex;
    const candidateState: ArchipelagoState = { ...this.state, ...patch };
    const selectedTrackIndex = computeSelectedTrackIndex(candidateState);
    const next = this.setState({ ...patch, selectedTrackIndex });

    if (
      selectedTrackIndex !== null &&
      selectedTrackIndex !== prevTrackIndex
    ) {
      this.#events.emit("trackChange", {
        trackIndex: selectedTrackIndex,
        previousTrackIndex: prevTrackIndex,
        state: next,
      });
    }

    return next;
  }
}

// ---------------------------------------------------------------------------
// View (Observes ArchipelagoModel and updates HTML panel)
// ---------------------------------------------------------------------------

interface SavedConnectionPrefs {
  host: string;
  slot: string;
}

export interface LoginCredentials {
  readonly host: string;
  readonly slot: string;
  readonly password: string;
}

function loadSavedPrefs(): SavedConnectionPrefs {
  try {
    const raw = localStorage.getItem(AP_STORAGE_KEY);
    if (!raw) return { host: "", slot: "" };
    const parsed = JSON.parse(raw) as Partial<SavedConnectionPrefs>;
    return {
      host: typeof parsed.host === "string" ? parsed.host : "",
      slot: typeof parsed.slot === "string" ? parsed.slot : "",
    };
  } catch {
    return { host: "", slot: "" };
  }
}

function savePrefs(prefs: SavedConnectionPrefs): void {
  localStorage.setItem(AP_STORAGE_KEY, JSON.stringify(prefs));
}

export class ArchipelagoPanelView {
  readonly #subtitleEl: HTMLElement;
  readonly #statusBadge: HTMLElement;
  readonly #errorEl: HTMLElement;
  readonly #loginForm: HTMLFormElement;
  readonly #hostInput: HTMLInputElement;
  readonly #slotInput: HTMLInputElement;
  readonly #passwordInput: HTMLInputElement;
  readonly #connectBtn: HTMLButtonElement;
  readonly #detailsPanel: HTMLElement;
  readonly #detailServer: HTMLElement;
  readonly #detailSlot: HTMLElement;
  readonly #detailGame: HTMLElement;
  readonly #detailTeamSlot: HTMLElement;
  readonly #detailChecks: HTMLElement;
  readonly #detailItems: HTMLElement;
  readonly #detailSeed: HTMLElement;
  readonly #detailAuraSeed: HTMLElement;
  readonly #detailMap: HTMLElement;
  readonly #detailTracks: HTMLElement;
  readonly #disconnectBtn: HTMLButtonElement;

  readonly #unsubscribeModel: Unsubscribe;

  public constructor(model: ArchipelagoModel) {
    this.#subtitleEl = document.querySelector<HTMLElement>("#ap-subtitle")!;
    this.#statusBadge =
      document.querySelector<HTMLElement>("#ap-status-badge")!;
    this.#errorEl = document.querySelector<HTMLElement>("#ap-error")!;
    this.#loginForm =
      document.querySelector<HTMLFormElement>("#ap-login-form")!;
    this.#hostInput =
      document.querySelector<HTMLInputElement>("#ap-host-input")!;
    this.#slotInput =
      document.querySelector<HTMLInputElement>("#ap-slot-input")!;
    this.#passwordInput =
      document.querySelector<HTMLInputElement>("#ap-password-input")!;
    this.#connectBtn =
      document.querySelector<HTMLButtonElement>("#ap-connect-btn")!;
    this.#detailsPanel = document.querySelector<HTMLElement>(
      "#ap-connection-details",
    )!;
    this.#detailServer =
      document.querySelector<HTMLElement>("#ap-detail-server")!;
    this.#detailSlot = document.querySelector<HTMLElement>("#ap-detail-slot")!;
    this.#detailGame = document.querySelector<HTMLElement>("#ap-detail-game")!;
    this.#detailTeamSlot = document.querySelector<HTMLElement>(
      "#ap-detail-team-slot",
    )!;
    this.#detailChecks =
      document.querySelector<HTMLElement>("#ap-detail-checks")!;
    this.#detailItems =
      document.querySelector<HTMLElement>("#ap-detail-items")!;
    this.#detailSeed = document.querySelector<HTMLElement>("#ap-detail-seed")!;
    this.#detailAuraSeed = document.querySelector<HTMLElement>(
      "#ap-detail-aura-seed",
    )!;
    this.#detailMap = document.querySelector<HTMLElement>("#ap-detail-map")!;
    this.#detailTracks =
      document.querySelector<HTMLElement>("#ap-detail-tracks")!;
    this.#disconnectBtn =
      document.querySelector<HTMLButtonElement>("#ap-disconnect-btn")!;

    const saved = loadSavedPrefs();
    if (saved.host) this.#hostInput.value = saved.host;
    if (saved.slot) this.#slotInput.value = saved.slot;

    this.#unsubscribeModel = model.subscribe((state) => {
      this.render(state);
    });

    this.render(model.state);
  }

  public onConnectSubmit(
    handler: (credentials: LoginCredentials) => void,
  ): void {
    this.#loginForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const host = this.#hostInput.value.trim();
      const slot = this.#slotInput.value.trim();
      const password = this.#passwordInput.value;
      if (host && slot) {
        savePrefs({ host, slot });
      }
      handler({ host, slot, password });
    });
  }

  public onDisconnectClick(handler: () => void): void {
    this.#disconnectBtn.addEventListener("click", () => {
      handler();
    });
  }

  public render(state: Readonly<ArchipelagoState>): void {
    // Status badge & subtitle
    this.#statusBadge.className = `status-badge status-${state.status}`;
    if (state.status === "connected") {
      this.#statusBadge.textContent = "Connected";
      this.#subtitleEl.textContent = "Tracking slot in real time";
    } else if (state.status === "connecting") {
      this.#statusBadge.textContent = "Connecting...";
      this.#subtitleEl.textContent = "Establishing server connection";
    } else {
      this.#statusBadge.textContent = "Disconnected";
      this.#subtitleEl.textContent = "Connect to track your slot";
    }

    // Error alert
    if (state.error) {
      this.#errorEl.textContent = state.error;
      this.#errorEl.hidden = false;
    } else {
      this.#errorEl.textContent = "";
      this.#errorEl.hidden = true;
    }

    // Form & details visibility
    const isConnecting = state.status === "connecting";
    this.#hostInput.disabled = isConnecting;
    this.#slotInput.disabled = isConnecting;
    this.#passwordInput.disabled = isConnecting;
    this.#connectBtn.disabled = isConnecting;
    this.#connectBtn.textContent = isConnecting ? "Connecting..." : "Connect";

    const isConnected = state.status === "connected";
    this.#loginForm.hidden = isConnected;
    this.#detailsPanel.hidden = !isConnected;

    // Details fields
    const slotDisplay =
      state.alias && state.alias !== state.slot
        ? `${state.alias} (${state.slot})`
        : state.slot;

    const checksText =
      state.totalLocations > 0
        ? `${state.checkedLocations} / ${state.totalLocations} (${Math.round((state.checkedLocations / state.totalLocations) * 100)}%)`
        : `${state.checkedLocations}`;

    const teamSlotText =
      state.team !== null && state.slotNumber !== null
        ? `Team ${state.team + 1}, Slot ${state.slotNumber}`
        : "—";

    this.#detailServer.textContent = state.server || "—";
    this.#detailSlot.textContent = slotDisplay || "—";
    this.#detailGame.textContent = state.game || "—";
    this.#detailTeamSlot.textContent = teamSlotText;
    this.#detailSeed.textContent = state.seed || "—";
    this.#detailAuraSeed.textContent = state.auraSeedDisplay || "—";
    this.#detailChecks.textContent = checksText;
    this.#detailItems.textContent = String(state.itemsReceived);
    this.#detailMap.textContent = state.map ?? "—";
    this.#detailTracks.textContent = String(state.trackCount);
  }

  public dispose(): void {
    this.#unsubscribeModel();
  }
}

// ---------------------------------------------------------------------------
// Controller (Wires Archipelago Client <-> Model <-> View)
// ---------------------------------------------------------------------------

const LOGIN_ERROR_MESSAGES: Record<string, string> = {
  InvalidSlot: "Slot name was not found on this server.",
  InvalidGame: "Game mismatch for the requested slot.",
  IncompatibleVersion:
    "Client protocol version is incompatible with this server.",
  InvalidPassword: "Incorrect room password.",
  InvalidItemsHandling: "Invalid items handling configuration.",
  SlotAlreadyTaken: "This slot is already taken.",
};

function formatError(err: unknown): string {
  if (err instanceof LoginError && err.errors.length > 0) {
    return err.errors
      .map((code) => LOGIN_ERROR_MESSAGES[code] ?? code)
      .join(" ");
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return "Unable to connect to the Archipelago server.";
}

function formatServerAddress(url: string, fallback: string): string {
  if (!url) return fallback;
  return url.replace(/\/+$/, "");
}

export interface ArchipelagoController {
  getClient: () => Client | null;
  getState: () => Readonly<ArchipelagoState>;
  disconnect: () => void;
  setTrackCount: (count: number) => void;
  onTrackChange: (listener: TrackChangeListener) => Unsubscribe;
  onConnectionChange: (listener: ConnectionChangeListener) => Unsubscribe;
}

export function initArchipelagoPanel(): ArchipelagoController {
  const model = new ArchipelagoModel();
  const view = new ArchipelagoPanelView(model);

  let activeClient: Client | null = null;

  function disconnect(): void {
    const client = activeClient;
    activeClient = null;
    if (client) {
      client.socket.disconnect();
    }
    model.setDisconnected(null);
  }

  async function connect({
    host,
    slot,
    password,
  }: LoginCredentials): Promise<void> {
    if (model.state.status === "connecting") return;

    if (!host || !slot) {
      model.setError("Please enter both a server address and a slot name.");
      return;
    }

    if (activeClient) {
      const prevClient = activeClient;
      activeClient = null;
      prevClient.socket.disconnect();
    }

    model.setConnecting();

    const client = new Client();

    try {
      await client.login(host, slot, "", {
        password,
        tags: ["Tracker"],
        items: itemsHandlingFlags.all,
        slotData: true,
      });

      activeClient = client;

      const self = client.players.self;

      client.room.on("locationsChecked", () => {
        if (activeClient === client) {
          model.updateChecks(
            client.room.checkedLocations.length,
            client.room.allLocations.length,
          );
        }
      });

      client.items.on("itemsReceived", () => {
        if (activeClient === client) {
          model.updateItemsReceived(client.items.count);
        }
      });

      client.players.on("aliasUpdated", () => {
        if (activeClient === client) {
          model.updateAlias(client.players.self.alias);
        }
      });

      client.socket.on("bounced", (packet) => {
        if (activeClient !== client) return;
        if (packet.data && packet.slots?.includes(client.players.self.slot)) {
          const mapGroup = packet.data["mapGroup_0"];
          const mapNumber = packet.data["mapNumber_0"];
          if (
            mapGroup !== undefined &&
            mapGroup !== null &&
            mapNumber !== undefined &&
            mapNumber !== null
          ) {
            model.updateMap(`${String(mapGroup)}:${String(mapNumber)}`);
          }
        }
      });

      client.socket.on("disconnected", () => {
        if (activeClient === client) {
          activeClient = null;
          model.setDisconnected("Disconnected from the Archipelago server.");
        }
      });

      model.setConnected({
        server: formatServerAddress(client.socket.url, host),
        slot: self.name || client.name,
        alias: self.alias,
        game: client.game || self.game || "Unknown",
        team: self.team,
        slotNumber: self.slot,
        seed: client.room.seedName,
        checkedLocations: client.room.checkedLocations.length,
        totalLocations: client.room.allLocations.length,
        itemsReceived: client.items.count,
      });
    } catch (err) {
      client.socket.disconnect();
      if (activeClient === client) {
        activeClient = null;
      }
      model.setDisconnected(formatError(err));
    }
  }

  view.onConnectSubmit((credentials) => {
    void connect(credentials);
  });

  view.onDisconnectClick(() => {
    disconnect();
  });

  return {
    getClient: () => activeClient,
    getState: () => model.state,
    disconnect,
    setTrackCount: (count: number) => model.setTrackCount(count),
    onTrackChange: (listener: TrackChangeListener) =>
      model.onTrackChange(listener),
    onConnectionChange: (listener: ConnectionChangeListener) =>
      model.onConnectionChange(listener),
  };
}
