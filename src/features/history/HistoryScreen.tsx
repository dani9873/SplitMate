import { FlashList } from '@shopify/flash-list';
import { CloudOff, Compass, History, TriangleAlert } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useDatabase } from '@/db/DatabaseProvider';
import type { Repositories } from '@/db/repositories';
import type { HistoryEntry } from '@/db/sync';
import { useLiveQuery } from '@/db/use-live-query';
import { useFormatters } from '@/i18n';
import { relativeDay, today, type CalendarDate } from '@/lib/calendar-date';
import { Banner, Button, cn, EmptyState, ErrorState, LoadingState, Text } from '@/ui';

import { HelpTopic } from '../help';
import { ScreenHeader, useRouteId } from '../navigation';
import { describeEntry } from './describe-entry';
import { HistoryError } from './history-service';
import { toRows } from './history-rows';
import { useHistoryService } from './HistoryProvider';
import { useGuardedRouter } from '@/features/navigation/use-guarded-router';

interface HistoryData {
  readonly entries: readonly HistoryEntry[];
  /** Todos los miembros, con su nombre actual. */
  readonly members: ReadonlyMap<string, string>;
}

function readHistory(repos: Repositories, groupId: string): HistoryData | null {
  if (!repos.groups.get(groupId)) {
    return null;
  }
  return {
    entries: repos.history.list(groupId),
    members: new Map(repos.members.listAll(groupId).map((m) => [m.id, m.displayName])),
  };
}

type Status = 'updating' | 'ready' | 'offline' | 'failed';

/** Baja lo nuevo al abrir la pantalla; lo guardado se ve mientras tanto y sin conexión. */
function useHistoryDownload(groupId: string) {
  const service = useHistoryService();
  const { repos } = useDatabase();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ status: Status; hasMore: boolean }>({
    status: 'updating',
    hasMore: false,
  });

  useEffect(() => {
    let active = true;
    const run = async () => {
      try {
        const page = await service.fetchNew(groupId, repos.history.lastId(groupId));
        // La pantalla se cerró: la base puede estar cerrándose con la sesión.
        if (!active) {
          return;
        }
        repos.history.save(groupId, page.entries);
        setState({ status: 'ready', hasMore: page.hasMore });
      } catch (error) {
        if (active) {
          const offline = error instanceof HistoryError && error.code === 'OFFLINE';
          setState((current) => ({ ...current, status: offline ? 'offline' : 'failed' }));
        }
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [service, repos, groupId, attempt]);

  const fetchAgain = () => {
    setState((current) => ({ ...current, status: 'updating' }));
    setAttempt((value) => value + 1);
  };
  return { ...state, fetchAgain };
}

/** El historial de un grupo: quién hizo qué, de lo más nuevo a lo más viejo. */
export function HistoryScreen() {
  const { t } = useTranslation();
  const router = useGuardedRouter();
  const insets = useSafeAreaInsets();
  const groupId = useRouteId('groupId');
  const query = useLiveQuery(
    (repos) => (groupId ? readHistory(repos, groupId) : null),
    { tables: ['history_entries', 'group_members', 'groups'], groupId: groupId ?? undefined },
    [groupId],
  );

  return (
    <View
      className="flex-1 bg-background px-5"
      style={{ paddingTop: insets.top }}
      testID="history-screen"
    >
      <ScreenHeader title={t('history.title')} actions={<HelpTopic topic="history" />} />
      {query.status === 'loading' ? (
        <LoadingState rows={4} />
      ) : query.status === 'error' ? (
        <ErrorState onRetry={query.retry} />
      ) : query.data === null || !groupId ? (
        <EmptyState
          icon={Compass}
          title={t('common.notFound.title')}
          description={t('common.notFound.description')}
          action={{ label: t('common.notFound.action'), onPress: () => router.replace('/') }}
        />
      ) : (
        <HistoryList groupId={groupId} data={query.data} />
      )}
    </View>
  );
}

function HistoryList({ groupId, data }: { groupId: string; data: HistoryData }) {
  const { t } = useTranslation();
  const router = useGuardedRouter();
  const insets = useSafeAreaInsets();
  const { day, money, time } = useFormatters();
  const { status, hasMore, fetchAgain } = useHistoryDownload(groupId);
  const rows = useMemo(() => toRows(data.entries), [data.entries]);
  const now = today();

  const dayLabel = (date: CalendarDate) => {
    const relative = relativeDay(date, now);
    return relative === 'today'
      ? t('activity.today')
      : relative === 'yesterday'
        ? t('activity.yesterday')
        : day(date, 'weekday');
  };

  const open = (entry: HistoryEntry) => {
    if (entry.entity === 'expense' || entry.entity === 'transfer') {
      return () => router.push(`/groups/${groupId}/entries/${entry.entityId}`);
    }
    return undefined;
  };

  return (
    <View className="flex-1">
      {status === 'offline' ? (
        <Banner icon={CloudOff} message={t('history.offline')} announce className="mb-3" />
      ) : status === 'failed' ? (
        <Banner
          icon={TriangleAlert}
          tone="warning"
          message={t('history.failed')}
          announce
          className="mb-3"
          actions={
            <Button label={t('history.retry')} size="sm" variant="secondary" onPress={fetchAgain} />
          }
        />
      ) : status === 'updating' ? (
        <Text variant="caption" tone="muted" accessibilityLiveRegion="polite" className="pb-2">
          {t('history.updating')}
        </Text>
      ) : null}

      {rows.length === 0 ? (
        status === 'updating' ? null : (
          <EmptyState
            icon={History}
            title={t('history.emptyTitle')}
            description={t('history.emptyDescription')}
          />
        )
      ) : (
        <FlashList
          data={rows}
          keyExtractor={(row) => row.key}
          getItemType={(row) => row.type}
          showsVerticalScrollIndicator={false}
          maintainVisibleContentPosition={{ disabled: true }}
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
          // Los nombres cambian sin que cambien las filas.
          extraData={data.members}
          renderItem={({ item: row }) => {
            if (row.type === 'day') {
              return (
                <View className="pb-1 pt-3">
                  <Text
                    variant="caption"
                    tone="muted"
                    accessibilityRole="header"
                    className="uppercase"
                  >
                    {dayLabel(row.date)}
                  </Text>
                </View>
              );
            }
            const onPress = open(row.entry);
            return (
              <Pressable
                accessible
                accessibilityRole={onPress ? 'button' : undefined}
                onPress={onPress}
                disabled={!onPress}
                className={cn(
                  'min-h-[56px] justify-center gap-0.5 border-b border-line py-3',
                  onPress && 'active:bg-surface-muted',
                )}
              >
                <Text>{describeEntry(row.entry, data.members, t, money)}</Text>
                <Text variant="caption" tone="muted">
                  {time(row.entry.changedAt)}
                </Text>
              </Pressable>
            );
          }}
          ListFooterComponent={
            hasMore && status !== 'updating' ? (
              <View className="items-center gap-2 py-4">
                <Text variant="caption" tone="muted">
                  {t('history.moreHint')}
                </Text>
                <Button label={t('history.more')} variant="secondary" onPress={fetchAgain} />
              </View>
            ) : null
          }
        />
      )}
    </View>
  );
}
