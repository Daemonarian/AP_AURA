// ---------------------------------------------------------------------------
// Shared Types & Observer / Event Primitives
// ---------------------------------------------------------------------------

export interface AudioTrack {
  readonly id: string;
  readonly title: string;
  readonly src: string;
  readonly isObjectUrl?: boolean;
}

export type Unsubscribe = () => void;

export type StateObserver<TState> = (
  state: Readonly<TState>,
  prevState: Readonly<TState>,
) => void;

export class EventBus<TEvents extends Record<string, unknown>> {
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

export class ObservableModel<TState extends object> {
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
