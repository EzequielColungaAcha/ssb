import { useCallback, useEffect, useRef, useState } from 'react';
import { AppSettings, db, patchAppSettings } from '../lib/indexeddb';
import {
  eventModeFromSettings,
  notifyEventModeChanged,
  openEventModeChannel,
  subscribeEventModeSync,
  type EventModeChannel,
} from '../lib/eventMode';
import { useBusiness } from '../contexts/BusinessContext';

async function readEventModeFromDb(): Promise<boolean> {
  await db.init();
  const settings = await db.get<AppSettings>('app_settings', 'default');
  return eventModeFromSettings(settings);
}

export function useEventMode() {
  const { business } = useBusiness();
  const [eventMode, setEventMode] = useState(false);
  const loadedRef = useRef(false);
  const channelRef = useRef<EventModeChannel | null>(null);

  const refresh = useCallback(async () => {
    try {
      const enabled = await readEventModeFromDb();
      loadedRef.current = true;
      setEventMode(enabled);
    } catch (error) {
      console.error('Error loading event mode:', error);
      if (!loadedRef.current) {
        setEventMode(false);
      }
    }
  }, []);

  useEffect(() => {
    loadedRef.current = false;
    void refresh();

    const channel = openEventModeChannel();
    channelRef.current = channel;
    const unsubscribe = subscribeEventModeSync({
      refresh,
      channel,
    });

    return () => {
      unsubscribe();
      channelRef.current = null;
    };
  }, [business.id, refresh]);

  const writeEventMode = useCallback(
    async (enabled: boolean) => {
      await patchAppSettings({ event_mode: enabled });
      const confirmed = await readEventModeFromDb();
      loadedRef.current = true;
      setEventMode(confirmed);
      notifyEventModeChanged({ channel: channelRef.current });
    },
    []
  );

  const toggleEventMode = useCallback(async () => {
    const current = await readEventModeFromDb();
    await writeEventMode(!current);
    return !current;
  }, [writeEventMode]);

  return { eventMode, refresh, writeEventMode, toggleEventMode };
}
