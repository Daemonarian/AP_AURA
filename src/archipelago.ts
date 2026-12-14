import { Client, LoginError, itemsHandlingFlags } from "archipelago.js";
import { hash, formatHash } from "./hash";

const AP_STORAGE_KEY = "aura_ap_connection_v1";

type ConnectionStatus = "disconnected" | "connecting" | "connected";

interface SavedConnectionPrefs {
  host: string;
  slot: string;
}

const LOGIN_ERROR_MESSAGES: Record<string, string> = {
  InvalidSlot: "Slot name was not found on this server.",
  InvalidGame: "Game mismatch for the requested slot.",
  IncompatibleVersion:
    "Client protocol version is incompatible with this server.",
  InvalidPassword: "Incorrect room password.",
  InvalidItemsHandling: "Invalid items handling configuration.",
  SlotAlreadyTaken: "This slot is already taken.",
};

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
  disconnect: () => void;
}

export function initArchipelagoPanel(): ArchipelagoController {
  const subtitleEl = document.querySelector<HTMLElement>("#ap-subtitle")!;
  const statusBadge = document.querySelector<HTMLElement>("#ap-status-badge")!;
  const errorEl = document.querySelector<HTMLElement>("#ap-error")!;
  const loginForm = document.querySelector<HTMLFormElement>("#ap-login-form")!;
  const hostInput = document.querySelector<HTMLInputElement>("#ap-host-input")!;
  const slotInput = document.querySelector<HTMLInputElement>("#ap-slot-input")!;
  const passwordInput =
    document.querySelector<HTMLInputElement>("#ap-password-input")!;
  const connectBtn =
    document.querySelector<HTMLButtonElement>("#ap-connect-btn")!;

  const detailsPanel = document.querySelector<HTMLElement>(
    "#ap-connection-details",
  )!;
  const detailServer =
    document.querySelector<HTMLElement>("#ap-detail-server")!;
  const detailSlot = document.querySelector<HTMLElement>("#ap-detail-slot")!;
  const detailGame = document.querySelector<HTMLElement>("#ap-detail-game")!;
  const detailTeamSlot = document.querySelector<HTMLElement>(
    "#ap-detail-team-slot",
  )!;
  const detailChecks =
    document.querySelector<HTMLElement>("#ap-detail-checks")!;
  const detailItems = document.querySelector<HTMLElement>("#ap-detail-items")!;
  const detailSeed = document.querySelector<HTMLElement>("#ap-detail-seed")!;
  const detailAuraSeed = document.querySelector<HTMLElement>(
    "#ap-detail-aura-seed",
  )!;
  const detailMap = document.querySelector<HTMLElement>("#ap-detail-map")!;
  const disconnectBtn =
    document.querySelector<HTMLButtonElement>("#ap-disconnect-btn")!;

  let activeClient: Client | null = null;
  let connectedHostFallback = "";
  let status: ConnectionStatus = "disconnected";

  const saved = loadSavedPrefs();
  if (saved.host) hostInput.value = saved.host;
  if (saved.slot) slotInput.value = saved.slot;

  function setError(message: string | null): void {
    if (message) {
      errorEl.textContent = message;
      errorEl.hidden = false;
    } else {
      errorEl.textContent = "";
      errorEl.hidden = true;
    }
  }

  function setStatus(nextStatus: ConnectionStatus): void {
    status = nextStatus;
    statusBadge.className = `status-badge status-${nextStatus}`;

    if (nextStatus === "connected") {
      statusBadge.textContent = "Connected";
      subtitleEl.textContent = "Tracking slot in real time";
    } else if (nextStatus === "connecting") {
      statusBadge.textContent = "Connecting...";
      subtitleEl.textContent = "Establishing server connection";
    } else {
      statusBadge.textContent = "Disconnected";
      subtitleEl.textContent = "Connect to track your slot";
    }

    const isConnecting = nextStatus === "connecting";
    hostInput.disabled = isConnecting;
    slotInput.disabled = isConnecting;
    passwordInput.disabled = isConnecting;
    connectBtn.disabled = isConnecting;
    connectBtn.textContent = isConnecting ? "Connecting..." : "Connect";

    const isConnected = nextStatus === "connected";
    loginForm.hidden = isConnected;
    detailsPanel.hidden = !isConnected;
  }

  function renderDetails(client: Client): void {
    const self = client.players.self;
    const slotDisplay =
      self.alias && self.alias !== self.name
        ? `${self.alias} (${self.name})`
        : self.name || client.name;

    const checkedCount = client.room.checkedLocations.length;
    const totalCount = client.room.allLocations.length;
    const checksText =
      totalCount > 0
        ? `${checkedCount} / ${totalCount} (${Math.round((checkedCount / totalCount) * 100)}%)`
        : `${checkedCount}`;

    const auraSeedSource = `AURA:${client.room.seedName}:${self.team}:${self.slot}:${self.name}:${self.game}`;
    const auraSeed = hash(auraSeedSource);
    const auraSeedDisplay = formatHash(auraSeed);

    detailServer.textContent = formatServerAddress(
      client.socket.url,
      connectedHostFallback,
    );
    detailSlot.textContent = slotDisplay || "—";
    detailGame.textContent = client.game || self.game || "Unknown";
    detailTeamSlot.textContent = `Team ${self.team + 1}, Slot ${self.slot}`;
    detailChecks.textContent = checksText;
    detailItems.textContent = String(client.items.count);
    detailSeed.textContent = client.room.seedName || "—";
    detailAuraSeed.textContent = auraSeedDisplay;
  }

  function disconnect(): void {
    const client = activeClient;
    activeClient = null;
    connectedHostFallback = "";
    if (client) {
      client.socket.disconnect();
    }
    setError(null);
    setStatus("disconnected");
  }

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (status === "connecting") return;

    const host = hostInput.value.trim();
    const slot = slotInput.value.trim();
    const password = passwordInput.value;

    if (!host || !slot) {
      setError("Please enter both a server address and a slot name.");
      return;
    }

    savePrefs({ host, slot });
    setError(null);
    setStatus("connecting");

    const client = new Client();

    try {
      await client.login(host, slot, "", {
        password,
        tags: ["Tracker"],
        items: itemsHandlingFlags.all,
        slotData: true,
      });

      activeClient = client;
      connectedHostFallback = host;

      const refreshIfActive = () => {
        if (activeClient === client) {
          renderDetails(client);
        }
      };

      client.room.on("locationsChecked", refreshIfActive);
      client.items.on("itemsReceived", refreshIfActive);
      client.players.on("aliasUpdated", refreshIfActive);
      client.socket.on("disconnected", () => {
        if (activeClient === client) {
          activeClient = null;
          connectedHostFallback = "";
          setStatus("disconnected");
          setError("Disconnected from the Archipelago server.");
        }
      });

      client.socket.on("bounced", (packet) => {
        if (packet.data && packet.slots?.includes(client.players.self.slot)) {
          const mapGroup = packet.data["mapGroup_0"];
          const mapNumber = packet.data["mapNumber_0"];
          if (mapGroup && mapNumber) {
            detailMap.textContent = `${mapGroup}:${mapNumber}`;
          }
        }
      });

      renderDetails(client);
      setStatus("connected");
    } catch (err) {
      client.socket.disconnect();
      if (activeClient === client) {
        activeClient = null;
      }
      setStatus("disconnected");
      setError(formatError(err));
    }
  });

  disconnectBtn.addEventListener("click", () => {
    disconnect();
  });

  setStatus("disconnected");

  return {
    getClient: () => activeClient,
    disconnect,
  };
}
