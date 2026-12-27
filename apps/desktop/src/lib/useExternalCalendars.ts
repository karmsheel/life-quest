import { useCallback, useEffect, useState } from "react";
import type {
  CalendarAddInput,
  CalendarUpdateInput,
  ExternalCalendarState,
} from "@lifequest/vault-core/pure";
import { api } from "@/lib/ipc";
import { useLiveData } from "@/state/LiveDataProvider";
import { useVault } from "@/state/VaultProvider";

const EMPTY_STATE: ExternalCalendarState = { calendars: [], events: [] };

export function useExternalCalendars() {
  const { reloadGeneration } = useVault();
  const liveRevision = useLiveData();
  const [state, setState] = useState<ExternalCalendarState>(EMPTY_STATE);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const bridge = api();
      if (typeof bridge.calendarList !== "function") {
        setState(EMPTY_STATE);
        setLoading(false);
        return;
      }
      const res = await bridge.calendarList();
      if (res.ok) {
        setState(res.value);
        setError(null);
      } else {
        setError(res.error);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load calendars");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, reloadGeneration, liveRevision]);

  const addCalendar = useCallback(async (input: CalendarAddInput) => {
    setSyncing(true);
    setError(null);
    try {
      const res = await api().calendarAdd(input);
      if (res.ok) {
        setState(res.value);
        return { ok: true as const };
      }
      setError(res.error);
      return { ok: false as const, error: res.error };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to connect calendar";
      setError(msg);
      return { ok: false as const, error: msg };
    } finally {
      setSyncing(false);
    }
  }, []);

  const updateCalendar = useCallback(
    async (id: string, patch: CalendarUpdateInput) => {
      setError(null);
      try {
        const res = await api().calendarUpdate(id, patch);
        if (res.ok) {
          setState(res.value);
          return { ok: true as const };
        }
        setError(res.error);
        return { ok: false as const, error: res.error };
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Failed to update calendar";
        setError(msg);
        return { ok: false as const, error: msg };
      }
    },
    [],
  );

  const removeCalendar = useCallback(async (id: string) => {
    setError(null);
    try {
      const res = await api().calendarRemove(id);
      if (res.ok) {
        setState(res.value);
        return { ok: true as const };
      }
      setError(res.error);
      return { ok: false as const, error: res.error };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to remove calendar";
      setError(msg);
      return { ok: false as const, error: msg };
    }
  }, []);

  const syncCalendars = useCallback(async (id?: string) => {
    setSyncing(true);
    setError(null);
    try {
      const res = await api().calendarSync(id);
      if (res.ok) {
        setState(res.value);
        return { ok: true as const };
      }
      setError(res.error);
      return { ok: false as const, error: res.error };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to sync calendars";
      setError(msg);
      return { ok: false as const, error: msg };
    } finally {
      setSyncing(false);
    }
  }, []);

  return {
    calendars: state.calendars,
    events: state.events,
    loading,
    syncing,
    error,
    reload: load,
    addCalendar,
    updateCalendar,
    removeCalendar,
    syncCalendars,
  };
}
